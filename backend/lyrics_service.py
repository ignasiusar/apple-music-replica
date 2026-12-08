"""Multi-source lyrics resolver: LRCLIB (with title/artist cleanup) + YouTube Music (ytmusicapi)."""

from __future__ import annotations

import asyncio
import re
from typing import Any

import httpx
from ytmusicapi import YTMusic

LRCLIB_GET_URL = "https://lrclib.net/api/get"
LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"

_BRACKET_NOISE_RE = re.compile(
    r"\s*[\(\[]"
    r"(?:feat\.?|ft\.?|with|deluxe|expanded|remaster(?:ed)?(?:\s*\d{4})?|"
    r"explicit|clean|version|edition|bonus\s*track|radio\s*edit|single\s*version|"
    r"from\s+[\"'].*?[\"']|official\s+audio)"
    r"[^\)\]]*[\)\]]",
    re.IGNORECASE,
)
_DASH_SUFFIX_RE = re.compile(
    r"\s+-\s+(?:remaster(?:ed)?(?:\s*\d{4})?|single\s*version|radio\s*edit|deluxe.*|feat\..*)$",
    re.IGNORECASE,
)
_ARTIST_SPLIT_RE = re.compile(r"\s*(?:,|&|feat\.?|ft\.?|x\s+|with\s+)\s*", re.IGNORECASE)

_ytmusic_singleton: YTMusic | None = None


def get_ytmusic() -> YTMusic:
    global _ytmusic_singleton
    if _ytmusic_singleton is None:
        _ytmusic_singleton = YTMusic()
    return _ytmusic_singleton


def clean_track_title(title: str) -> str:
    """Strip iTunes edition/feature tags so LRCLIB matches studio track titles reliably."""
    cleaned = _BRACKET_NOISE_RE.sub("", title)
    cleaned = _DASH_SUFFIX_RE.sub("", cleaned)
    return re.sub(r"\s{2,}", " ", cleaned).strip(" -")


def clean_artist_name(artist: str) -> str:
    """Extract primary artist from multi-artist strings like 'The Weeknd & ROSALÍA'."""
    parts = [p.strip() for p in _ARTIST_SPLIT_RE.split(artist) if p.strip()]
    return parts[0] if parts else artist.strip()


def pick_best_lyric_match(
    candidates: list[dict[str, Any]],
    duration: float | None,
) -> dict[str, Any] | None:
    """Prefer candidates with syncedLyrics and closest duration match."""
    if not candidates:
        return None

    def score(entry: dict[str, Any]) -> tuple[int, float]:
        has_synced = 1 if entry.get("syncedLyrics") else 0
        has_plain = 1 if entry.get("plainLyrics") else 0
        entry_dur = entry.get("duration")
        dur_diff = abs(float(entry_dur) - duration) if (duration and entry_dur) else 999.0
        return (-(has_synced * 2 + has_plain), dur_diff)

    return min(candidates, key=score)


def ytmusic_lines_to_lrc(lines: list[Any]) -> str:
    """Convert ytmusicapi timestamped LyricLine entries (start_time in ms) into LRC text."""
    out: list[str] = []
    for item in lines:
        if isinstance(item, dict):
            text = str(item.get("text") or "").strip()
            start_ms = item.get("start_time")
        else:
            text = str(getattr(item, "text", "") or "").strip()
            start_ms = getattr(item, "start_time", None)

        if not text or start_ms is None:
            continue
        total_sec = max(0.0, float(start_ms) / 1000.0)
        mins = int(total_sec // 60)
        secs = total_sec % 60
        out.append(f"[{mins:02d}:{secs:05.2f}] {text}")
    return "\n".join(out)


def _fetch_ytmusic_lyrics_sync(
    track_name: str,
    artist_name: str,
    video_id: str | None,
) -> dict[str, Any] | None:
    yt = get_ytmusic()
    vid = video_id
    if not vid:
        clean_t = clean_track_title(track_name)
        clean_a = clean_artist_name(artist_name)
        hits = yt.search(f"{clean_a} {clean_t}", filter="songs", limit=2)
        if hits:
            vid = hits[0].get("videoId")
    if not vid:
        return None

    wp = yt.get_watch_playlist(vid)
    browse_id = wp.get("lyrics") if isinstance(wp, dict) else None
    if not browse_id:
        return None

    payload = yt.get_lyrics(browse_id)
    if not isinstance(payload, dict):
        return None

    raw_lyrics = payload.get("lyrics")
    has_ts = bool(payload.get("hasTimestamps"))

    if has_ts and isinstance(raw_lyrics, list):
        lrc = ytmusic_lines_to_lrc(raw_lyrics)
        if lrc:
            return {
                "syncedLyrics": lrc,
                "plainLyrics": "\n".join(
                    str(x.get("text") if isinstance(x, dict) else getattr(x, "text", ""))
                    for x in raw_lyrics
                ).strip(),
                "source": "YouTube Music (Synced)",
            }
    elif isinstance(raw_lyrics, str) and raw_lyrics.strip():
        return {
            "syncedLyrics": None,
            "plainLyrics": raw_lyrics.strip(),
            "source": "YouTube Music",
        }
    return None


async def _query_lrclib(
    http: httpx.AsyncClient,
    track_name: str,
    artist_name: str,
    album_name: str | None,
    duration: float | None,
) -> dict[str, Any] | None:
    clean_t = clean_track_title(track_name)
    clean_a = clean_artist_name(artist_name)

    params: dict[str, Any] = {
        "track_name": track_name.strip(),
        "artist_name": artist_name.strip(),
    }
    if album_name:
        params["album_name"] = album_name.strip()
    if duration:
        params["duration"] = round(duration)

    result: dict[str, Any] | None = None
    try:
        get_resp = await http.get(LRCLIB_GET_URL, params=params)
        if get_resp.status_code == 200:
            candidate = get_resp.json()
            if (
                candidate.get("syncedLyrics")
                or candidate.get("plainLyrics")
                or candidate.get("instrumental")
            ):
                result = candidate
    except httpx.HTTPError:
        result = None

    if result is not None and result.get("syncedLyrics"):
        return result

    # Search with both raw and cleaned track/artist names
    search_coros = [
        http.get(
            LRCLIB_SEARCH_URL,
            params={"track_name": track_name.strip(), "artist_name": artist_name.strip()},
        ),
        http.get(
            LRCLIB_SEARCH_URL,
            params={"q": f"{clean_a} {clean_t}"},
        ),
    ]
    if clean_t.lower() != track_name.strip().lower() or clean_a.lower() != artist_name.strip().lower():
        search_coros.append(
            http.get(
                LRCLIB_SEARCH_URL,
                params={"track_name": clean_t, "artist_name": clean_a},
            )
        )

    try:
        responses = await asyncio.gather(*search_coros, return_exceptions=True)
        candidates: list[dict[str, Any]] = []
        for resp in responses:
            if isinstance(resp, httpx.Response) and resp.status_code == 200:
                payload = resp.json()
                if isinstance(payload, list):
                    candidates.extend(payload)
        best = pick_best_lyric_match(candidates, duration)
        if best is not None and (best.get("syncedLyrics") or result is None):
            return best
    except Exception:
        pass

    return result


async def resolve_lyrics_multi(
    http: httpx.AsyncClient,
    track_name: str,
    artist_name: str,
    album_name: str | None = None,
    duration: float | None = None,
    video_id: str | None = None,
) -> dict[str, Any]:
    """Resolve lyrics using YouTube Music (ytmusicapi) + LRCLIB in parallel."""
    lrclib_task = _query_lrclib(http, track_name, artist_name, album_name, duration)
    ytm_task = asyncio.to_thread(_fetch_ytmusic_lyrics_sync, track_name, artist_name, video_id)

    lrc_res, ytm_res = await asyncio.gather(lrclib_task, ytm_task, return_exceptions=True)
    if isinstance(lrc_res, Exception):
        lrc_res = None
    if isinstance(ytm_res, Exception):
        ytm_res = None

    # Priority 1: YouTube Music timestamped lyrics (naturally aligned to YT videoId)
    if isinstance(ytm_res, dict) and ytm_res.get("syncedLyrics"):
        return {
            "found": True,
            "trackName": track_name,
            "artistName": artist_name,
            "albumName": album_name,
            "duration": duration,
            "instrumental": False,
            "syncedLyrics": ytm_res["syncedLyrics"],
            "plainLyrics": ytm_res.get("plainLyrics"),
            "source": ytm_res.get("source", "YouTube Music"),
        }

    # Priority 2: LRCLIB synced lyrics
    if isinstance(lrc_res, dict) and (lrc_res.get("syncedLyrics") or lrc_res.get("instrumental")):
        return {
            "found": True,
            "id": lrc_res.get("id"),
            "trackName": lrc_res.get("trackName", track_name),
            "artistName": lrc_res.get("artistName", artist_name),
            "albumName": lrc_res.get("albumName", album_name),
            "duration": lrc_res.get("duration"),
            "instrumental": bool(lrc_res.get("instrumental", False)),
            "syncedLyrics": lrc_res.get("syncedLyrics"),
            "plainLyrics": lrc_res.get("plainLyrics"),
            "source": "LRCLIB",
        }

    # Priority 3: Plain lyrics fallback (YouTube Music first, then LRCLIB)
    if isinstance(ytm_res, dict) and ytm_res.get("plainLyrics"):
        return {
            "found": True,
            "trackName": track_name,
            "artistName": artist_name,
            "albumName": album_name,
            "duration": duration,
            "instrumental": False,
            "syncedLyrics": None,
            "plainLyrics": ytm_res["plainLyrics"],
            "source": ytm_res.get("source", "YouTube Music"),
        }

    if isinstance(lrc_res, dict) and lrc_res.get("plainLyrics"):
        return {
            "found": True,
            "id": lrc_res.get("id"),
            "trackName": lrc_res.get("trackName", track_name),
            "artistName": lrc_res.get("artistName", artist_name),
            "albumName": lrc_res.get("albumName", album_name),
            "duration": lrc_res.get("duration"),
            "instrumental": False,
            "syncedLyrics": None,
            "plainLyrics": lrc_res.get("plainLyrics"),
            "source": "LRCLIB",
        }

    return {
        "found": False,
        "trackName": track_name,
        "artistName": artist_name,
        "instrumental": False,
        "syncedLyrics": None,
        "plainLyrics": None,
        "source": None,
    }
