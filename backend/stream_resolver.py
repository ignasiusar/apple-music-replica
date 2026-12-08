"""YouTube full-length audio stream resolver with Topic/Official Audio matching and 3-tier adaptive quality."""

from __future__ import annotations

import asyncio
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
import hmac
import importlib.util
import json
import logging
import os
import secrets
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

import yt_dlp

from cache_store import get_cache_store, normalize_track_cache_key
from lyrics_service import get_ytmusic

logger = logging.getLogger("appmus.stream")

STREAM_CACHE_TTL_SECONDS = 7200.0
_CACHED_COOKIEFILE: str | None = None
_COOKIEFILE_INITIALIZED = False
_YTDLP_EXECUTOR = ThreadPoolExecutor(max_workers=3, thread_name_prefix="appmus-ytdlp")


def sign_stream_token(
    url: str,
    mime_type: str,
    ttl_seconds: float = STREAM_CACHE_TTL_SECONDS,
) -> str:
    """Create a stateless HMAC-SHA256 signed stream token that survives server restarts."""
    secret = get_cache_store().get_or_create_hmac_secret()
    payload = {
        "u": url,
        "m": mime_type,
        "e": int(time.time() + ttl_seconds),
    }
    body = base64.urlsafe_b64encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    sig = hmac.new(secret, body.encode("ascii"), hashlib.sha256).hexdigest()[:32]
    return f"{body}.{sig}"


def verify_stream_token(token: str) -> tuple[str, str] | None:
    """Verify HMAC signature and expiry, returning (upstream_url, mime_type) if valid."""
    body, sep, sig = token.rpartition(".")
    if not sep or not body or not sig:
        return None
    secret = get_cache_store().get_or_create_hmac_secret()
    expected = hmac.new(secret, body.encode("ascii"), hashlib.sha256).hexdigest()[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        decoded = base64.urlsafe_b64decode(body.encode("ascii") + b"===")
        data = json.loads(decoded.decode("utf-8"))
    except (binascii.Error, ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    url = data.get("u")
    mime_type = data.get("m")
    exp = data.get("e")
    if not isinstance(url, str) or not isinstance(mime_type, str) or not isinstance(exp, (int, float)):
        return None
    if time.time() > float(exp):
        return None
    return (url, mime_type)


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
    """Build baseline yt-dlp options with optional cookies, Node.js runtime, and EJS solver fallback."""
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
    }
    # Use bundled yt-dlp-ejs when installed (e.g. Docker via yt-dlp[default]); only fetch from GitHub if missing
    if importlib.util.find_spec("yt_dlp_ejs") is None:
        opts["remote_components"] = ["ejs:github"]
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
        if verified := verify_stream_token(token):
            return verified
        entry = self._token_store.get(token)
        if entry is None:
            return None
        expires_at, url, mime_type = entry
        if time.monotonic() > expires_at:
            self._token_store.pop(token, None)
            return None
        return (url, mime_type)

    def _register_token(self, url: str, mime_type: str) -> str:
        return sign_stream_token(url, mime_type, STREAM_CACHE_TTL_SECONDS)

    @staticmethod
    def _ytmusic_match(title: str, artist: str, duration: float | None) -> dict[str, Any] | None:
        """Fast structured song search via ytmusicapi (Topic/Official Audio directly)."""
        try:
            yt = get_ytmusic()
            results = yt.search(f"{artist} {title}", filter="songs", limit=5) or []
        except Exception as exc:
            logger.warning("ytmusicapi search fallback error: %s", exc)
            return None

        adapted: list[dict[str, Any]] = []
        for item in results:
            vid = item.get("videoId")
            if not vid:
                continue
            artists_list = item.get("artists") or []
            artist_names = ", ".join(
                a.get("name", "") for a in artists_list if isinstance(a, dict) and a.get("name")
            )
            adapted.append(
                {
                    "id": vid,
                    "title": item.get("title") or "",
                    "channel": f"{artist_names} - Topic" if artist_names else "Topic",
                    "duration": item.get("duration_seconds"),
                }
            )
        return pick_best_entry(adapted, title, artist, duration)

    def _resolve_sync(
        self,
        title: str,
        artist: str,
        duration: float | None,
        video_id_hint: str | None = None,
    ) -> dict[str, Any]:
        store = get_cache_store()
        norm_key = normalize_track_cache_key(artist, title, duration)
        video_id = video_id_hint
        best: dict[str, Any] | None = None
        vid_cache_status = "skip" if video_id else "miss"

        t_search_start = time.perf_counter()
        if not video_id:
            if cached_vid := store.get_video_id(norm_key):
                video_id = cached_vid["videoId"]
                vid_cache_status = "hit"
                best = {
                    "id": video_id,
                    "title": cached_vid.get("matchedTitle") or title,
                    "duration": cached_vid.get("duration") or duration,
                }
            else:
                # Step 1a: structured Topic match via ytmusicapi (much faster than yt-dlp scraping)
                best = self._ytmusic_match(title, artist, duration)
                if not best or not best.get("id"):
                    # Step 1b: fallback to ytsearch4 only if ytmusicapi returned no match
                    search_opts = {
                        **build_ytdlp_base_opts(),
                        "extract_flat": "in_playlist",
                        "default_search": "ytsearch4",
                    }
                    with yt_dlp.YoutubeDL(search_opts) as ydl:
                        try:
                            info = ydl.extract_info(f"ytsearch4:{artist} - {title} Topic", download=False)
                        except Exception as exc:
                            logger.warning("ytsearch4 failed: %s", exc)
                            info = None
                    best = pick_best_entry((info or {}).get("entries") or [], title, artist, duration)

                if not best or not best.get("id"):
                    return {
                        "found": False,
                        "error": "No matching YouTube audio found",
                        "_timing": {
                            "searchMs": round((time.perf_counter() - t_search_start) * 1000, 1),
                            "extractMs": 0.0,
                            "attempts": 0,
                            "vidCache": vid_cache_status,
                        },
                    }
                video_id = best["id"]

        search_ms = round((time.perf_counter() - t_search_start) * 1000, 1)
        video_url = f"https://www.youtube.com/watch?v={video_id}"

        # Step 2: extract direct audio format URLs for the chosen video
        t_extract_start = time.perf_counter()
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
        attempts = 0
        for idx, fmt_opts in enumerate(attempt_opts):
            attempts = idx + 1
            try:
                with yt_dlp.YoutubeDL(fmt_opts) as ydl:
                    candidate = ydl.extract_info(video_url, download=False)
                if candidate and extract_audio_tiers(candidate.get("formats") or []):
                    full_info = candidate
                    break
                last_err = "No audio-only formats returned"
            except Exception as exc:
                last_err = str(exc)
                logger.warning("extract_info attempt %d failed for %s: %s", attempts, video_id, last_err)
                if "Sign in to confirm" in last_err or "cookies" in last_err.lower():
                    break

        extract_ms = round((time.perf_counter() - t_extract_start) * 1000, 1)
        timing = {
            "searchMs": search_ms,
            "extractMs": extract_ms,
            "attempts": attempts,
            "vidCache": vid_cache_status,
        }

        if not full_info:
            return {"found": False, "videoId": video_id, "error": last_err or "Empty extractor response", "_timing": timing}

        raw_tiers = extract_audio_tiers(full_info.get("formats") or [])
        if not raw_tiers:
            return {"found": False, "videoId": video_id, "error": "No audio tiers extracted", "_timing": timing}

        resolved_dur = full_info.get("duration") or (best.get("duration") if best else duration)
        resolved_title = full_info.get("title") or (best.get("title") if best else title)
        resolved_channel = full_info.get("channel") or full_info.get("uploader")
        store.put_video_id(norm_key, video_id, resolved_dur, resolved_title, resolved_channel)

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
            "matchedTitle": resolved_title,
            "channel": resolved_channel,
            "duration": resolved_dur,
            "tiers": public_tiers,
            "_timing": timing,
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
            else normalize_track_cache_key(artist, title, duration)
        )
        cached = self._track_cache.get(key)
        if cached is not None:
            expires_at, payload = cached
            if time.monotonic() <= expires_at:
                return self._format_response(payload, quality, cache_hit=True)
            self._track_cache.pop(key, None)

        task = self._inflight.get(key)
        if task is None:
            loop = asyncio.get_running_loop()
            task = asyncio.ensure_future(
                loop.run_in_executor(_YTDLP_EXECUTOR, self._resolve_sync, title, artist, duration, video_id)
            )
            self._inflight[key] = task

        try:
            payload = await task
        finally:
            self._inflight.pop(key, None)

        if payload.get("found"):
            self._track_cache[key] = (time.monotonic() + STREAM_CACHE_TTL_SECONDS, payload)
        return self._format_response(payload, quality, cache_hit=False)

    @staticmethod
    def _format_response(payload: dict[str, Any], quality: str, cache_hit: bool = False) -> dict[str, Any]:
        timing = dict(payload.get("_timing") or {})
        timing["cache"] = "hit" if cache_hit else "miss"
        if not payload.get("found"):
            out: dict[str, Any] = {"found": False, "_timing": timing}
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
        out = {k: v for k, v in payload.items() if k != "_timing"}
        out["selectedTier"] = selected
        out["_timing"] = timing
        return out
