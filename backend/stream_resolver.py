"""YouTube full-length audio stream resolver with Topic/Official Audio matching and 3-tier adaptive quality."""

from __future__ import annotations

import asyncio
import base64
import binascii
import os
import secrets
import shutil
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yt_dlp

STREAM_CACHE_TTL_SECONDS = 7200.0
_CACHED_COOKIEFILE: str | None = None
_COOKIEFILE_INITIALIZED = False


def get_ytdlp_cookiefile() -> str | None:
    """Resolve optional yt-dlp cookiefile from YTDLP_COOKIES_FILE or YTDLP_COOKIES_B64 env var."""
    global _CACHED_COOKIEFILE, _COOKIEFILE_INITIALIZED
    if _COOKIEFILE_INITIALIZED:
        if _CACHED_COOKIEFILE and Path(_CACHED_COOKIEFILE).is_file():
            return _CACHED_COOKIEFILE
        return None

    _COOKIEFILE_INITIALIZED = True
    explicit_path = os.getenv("YTDLP_COOKIES_FILE", "").strip()
    if explicit_path and Path(explicit_path).is_file():
        _CACHED_COOKIEFILE = explicit_path
        return _CACHED_COOKIEFILE

    b64_payload = os.getenv("YTDLP_COOKIES_B64", "").strip()
    if b64_payload:
        try:
            decoded = base64.b64decode(b64_payload, validate=False).decode("utf-8", errors="ignore")
            if decoded.strip():
                dest = Path(tempfile.gettempdir()) / "appmus_yt_cookies.txt"
                dest.write_text(decoded, encoding="utf-8")
                try:
                    os.chmod(dest, 0o600)
                except OSError:
                    pass
                _CACHED_COOKIEFILE = str(dest)
                return _CACHED_COOKIEFILE
        except (binascii.Error, ValueError, OSError):
            pass

    return None


def find_node_runtime() -> str | None:
    """Locate Node.js binary for yt-dlp EJS JS-challenge support."""
    if found := shutil.which("node"):
        return found
    local_app = os.getenv("LOCALAPPDATA", "")
    if local_app:
        candidate = Path(local_app) / "Programs" / "nodejs" / "node.exe"
        if candidate.is_file():
            return str(candidate)
    return None


def build_ytdlp_base_opts() -> dict[str, Any]:
    """Build baseline yt-dlp options with optional cookies, Node.js runtime, and EJS solver."""
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "remote_components": ["ejs:github"],
    }
    if node_bin := find_node_runtime():
        opts["js_runtimes"] = {"node": {"path": node_bin}}
    if cookie_path := get_ytdlp_cookiefile():
        opts["cookiefile"] = cookie_path
    return opts

PENALTY_KEYWORDS = (
    "music video",
    "official video",
    "official mv",
    "lyrics video",
    "lyric video",
    "live",
    "concert",
    "cover",
    "remix",
    "slowed",
    "reverb",
    "sped up",
    "nightcore",
    "reaction",
    "karaoke",
    "instrumental",
    "8d audio",
)


@dataclass
class FormatTier:
    tier: str
    itag: str
    codec: str
    abr_kbps: int
    mime_type: str
    url: str
    token: str


def score_candidate(
    entry: dict[str, Any],
    track_title: str,
    artist_name: str,
    target_duration: float | None,
) -> float:
    """Higher score = better clean studio master match."""
    score = 0.0
    title_l = (entry.get("title") or "").lower()
    channel_l = (entry.get("channel") or entry.get("uploader") or "").lower()
    req_title_l = track_title.lower()
    req_artist_l = artist_name.lower()

    if " - topic" in channel_l or channel_l.endswith("topic"):
        score += 55.0
    if "official audio" in title_l:
        score += 40.0
    elif "audio" in title_l:
        score += 14.0

    if req_artist_l and (req_artist_l in channel_l or req_artist_l in title_l):
        score += 18.0
    if req_title_l and req_title_l in title_l:
        score += 20.0

    for kw in PENALTY_KEYWORDS:
        if kw in title_l and kw not in req_title_l:
            score -= 35.0

    entry_dur = entry.get("duration")
    if target_duration and entry_dur:
        diff = abs(float(entry_dur) - float(target_duration))
        # Strongly favor exact studio length matches
        if diff <= 3:
            score += 35.0
        elif diff <= 8:
            score += 15.0
        else:
            score -= min(60.0, diff * 1.1)

    return score


def pick_best_entry(
    entries: list[dict[str, Any]],
    track_title: str,
    artist_name: str,
    target_duration: float | None,
) -> dict[str, Any] | None:
    valid = [e for e in entries if e and e.get("id")]
    if not valid:
        return None
    return max(
        valid,
        key=lambda e: score_candidate(e, track_title, artist_name, target_duration),
    )


def _format_to_mime(fmt: dict[str, Any]) -> str:
    ext = (fmt.get("ext") or "").lower()
    acodec = (fmt.get("acodec") or "").lower()
    if ext == "webm" or "opus" in acodec:
        return "audio/webm"
    if ext in ("m4a", "mp4") or "mp4a" in acodec or "aac" in acodec:
        return "audio/mp4"
    return "audio/mpeg"


def extract_audio_tiers(formats: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Select high, medium, and saver audio-only formats from yt-dlp format list."""
    audio_only = [
        f
        for f in formats
        if f.get("url")
        and f.get("acodec") not in (None, "none")
        and f.get("vcodec") in (None, "none")
    ]
    if not audio_only:
        return {}

    def abr_of(f: dict[str, Any]) -> float:
        return float(f.get("abr") or f.get("tbr") or 128.0)

    def is_opus(f: dict[str, Any]) -> bool:
        return "opus" in (f.get("acodec") or "").lower() or (f.get("ext") or "").lower() == "webm"

    def is_aac(f: dict[str, Any]) -> bool:
        ac = (f.get("acodec") or "").lower()
        return "mp4a" in ac or "aac" in ac or (f.get("ext") or "").lower() == "m4a"

    # High: prefer Opus itag 251 / highest bitrate opus or AAC itag 141
    by_itag = {str(f.get("format_id", "")): f for f in audio_only}
    high_fmt = (
        by_itag.get("251")
        or by_itag.get("141")
        or max(audio_only, key=lambda f: (1 if is_opus(f) else 0, abr_of(f)))
    )

    # Medium: prefer AAC 128k (itag 140) or ~110-140kbps audio
    med_candidates = [f for f in audio_only if abr_of(f) <= 145]
    medium_fmt = (
        by_itag.get("140")
        or by_itag.get("250")
        or (
            min(med_candidates, key=lambda f: abs(abr_of(f) - 128.0))
            if med_candidates
            else high_fmt
        )
    )

    # Saver: prefer itag 249 (low-bitrate Opus ~50kbps) or lowest bitrate audio
    saver_fmt = by_itag.get("249") or min(audio_only, key=abr_of)

    tiers: dict[str, dict[str, Any]] = {}
    for name, fmt in (("high", high_fmt), ("medium", medium_fmt), ("saver", saver_fmt)):
        codec = "Opus" if is_opus(fmt) else ("AAC" if is_aac(fmt) else (fmt.get("acodec") or "Audio"))
        tiers[name] = {
            "tier": name,
            "itag": str(fmt.get("format_id", "")),
            "codec": codec,
            "abrKbps": int(round(abr_of(fmt))),
            "mimeType": _format_to_mime(fmt),
            "url": fmt["url"],
        }
    return tiers


class StreamResolverService:
    """Resolves full-length YouTube audio streams with TTL caching and opaque stream tokens."""

    def __init__(self) -> None:
        self._track_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._token_store: dict[str, tuple[float, str, str]] = {}
        self._inflight: dict[str, asyncio.Task[dict[str, Any]]] = {}

    def get_token_target(self, token: str) -> tuple[str, str] | None:
        entry = self._token_store.get(token)
        if entry is None:
            return None
        expires_at, url, mime_type = entry
        if time.monotonic() > expires_at:
            self._token_store.pop(token, None)
            return None
        return (url, mime_type)

    def _register_token(self, url: str, mime_type: str) -> str:
        if len(self._token_store) > 512:
            now = time.monotonic()
            expired = [k for k, v in self._token_store.items() if now > v[0]]
            for k in expired:
                self._token_store.pop(k, None)
        token = secrets.token_urlsafe(20)
        self._token_store[token] = (time.monotonic() + STREAM_CACHE_TTL_SECONDS, url, mime_type)
        return token

    def _resolve_sync(
        self,
        title: str,
        artist: str,
        duration: float | None,
        video_id_hint: str | None = None,
    ) -> dict[str, Any]:
        video_id = video_id_hint
        best: dict[str, Any] | None = None

        if not video_id:
            # Step 1: fast search for clean Topic / Official Audio candidates
            query = f"{artist} - {title} Topic"
            search_opts = {
                **build_ytdlp_base_opts(),
                "extract_flat": "in_playlist",
                "default_search": "ytsearch4",
            }
            with yt_dlp.YoutubeDL(search_opts) as ydl:
                try:
                    info = ydl.extract_info(f"ytsearch4:{query}", download=False)
                except Exception as exc:
                    print(f"[stream_resolver] ytsearch4 failed: {exc}", flush=True)
                    info = None

            entries = (info or {}).get("entries") or []
            best = pick_best_entry(entries, title, artist, duration)
            if not best:
                with yt_dlp.YoutubeDL(search_opts) as ydl:
                    try:
                        info2 = ydl.extract_info(f"ytsearch3:{artist} {title} Official Audio", download=False)
                    except Exception as exc:
                        print(f"[stream_resolver] ytsearch3 failed: {exc}", flush=True)
                        info2 = None
                best = pick_best_entry((info2 or {}).get("entries") or [], title, artist, duration)

            if not best or not best.get("id"):
                return {"found": False, "error": "No matching YouTube audio found"}
            video_id = best["id"]

        video_url = f"https://www.youtube.com/watch?v={video_id}"

        # Step 2: extract direct audio format URLs for the chosen video
        base_opts = build_ytdlp_base_opts()
        attempt_opts: list[dict[str, Any]] = [
            {**base_opts, "format": "bestaudio/best"},
            {
                **base_opts,
                "format": "bestaudio/best",
                "extractor_args": {"youtube": {"player_client": ["tv", "tv_samsung", "web_safari"]}},
            },
        ]
        full_info: dict[str, Any] | None = None
        last_err = ""
        for idx, fmt_opts in enumerate(attempt_opts):
            try:
                with yt_dlp.YoutubeDL(fmt_opts) as ydl:
                    candidate = ydl.extract_info(video_url, download=False)
                if candidate and extract_audio_tiers(candidate.get("formats") or []):
                    full_info = candidate
                    break
                last_err = "No audio-only formats returned"
            except Exception as exc:
                last_err = str(exc)
                print(f"[stream_resolver] extract_info attempt {idx + 1} failed for {video_id}: {last_err}", flush=True)
                if "Sign in to confirm" in last_err or "cookies" in last_err.lower():
                    break

        if not full_info:
            return {"found": False, "videoId": video_id, "error": last_err or "Empty extractor response"}

        raw_tiers = extract_audio_tiers(full_info.get("formats") or [])
        if not raw_tiers:
            return {"found": False, "videoId": video_id, "error": "No audio tiers extracted"}

        public_tiers: dict[str, Any] = {}
        for tier_name, tdata in raw_tiers.items():
            tok = self._register_token(tdata["url"], tdata["mimeType"])
            public_tiers[tier_name] = {
                "tier": tier_name,
                "itag": tdata["itag"],
                "codec": tdata["codec"],
                "abrKbps": tdata["abrKbps"],
                "mimeType": tdata["mimeType"],
                "streamUrl": f"/api/stream/audio?token={tok}",
            }

        return {
            "found": True,
            "videoId": video_id,
            "matchedTitle": full_info.get("title") or (best.get("title") if best else title),
            "channel": full_info.get("channel") or full_info.get("uploader"),
            "duration": full_info.get("duration") or (best.get("duration") if best else duration),
            "tiers": public_tiers,
        }

    async def resolve(
        self,
        title: str,
        artist: str,
        duration: float | None,
        quality: str = "high",
        video_id: str | None = None,
    ) -> dict[str, Any]:
        key = (
            f"vid::{video_id}"
            if video_id
            else f"{artist.strip().lower()}::{title.strip().lower()}::{round(duration or 0)}"
        )
        cached = self._track_cache.get(key)
        if cached is not None:
            expires_at, payload = cached
            if time.monotonic() <= expires_at:
                return self._format_response(payload, quality)
            self._track_cache.pop(key, None)

        task = self._inflight.get(key)
        if task is None:
            task = asyncio.create_task(
                asyncio.to_thread(self._resolve_sync, title, artist, duration, video_id)
            )
            self._inflight[key] = task

        try:
            payload = await task
        finally:
            self._inflight.pop(key, None)

        if payload.get("found"):
            self._track_cache[key] = (time.monotonic() + STREAM_CACHE_TTL_SECONDS, payload)
        return self._format_response(payload, quality)

    @staticmethod
    def _format_response(payload: dict[str, Any], quality: str) -> dict[str, Any]:
        if not payload.get("found"):
            out = {"found": False}
            if payload.get("error"):
                out["error"] = payload["error"]
            return out
        tiers = payload["tiers"]
        selected = (
            tiers.get(quality)
            or tiers.get("high")
            or tiers.get("medium")
            or tiers.get("saver")
        )
        return {
            **payload,
            "selectedTier": selected,
        }
