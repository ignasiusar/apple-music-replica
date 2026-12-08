"""FastAPI metadata, CORS-safe artwork, and LRCLIB synced-lyrics proxy."""

from __future__ import annotations

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from lyrics_service import pick_best_lyric_match, resolve_lyrics_multi
from search_service import (
    _ytm_album_sync,
    fetch_itunes_json,
    get_artist_profile,
    get_recommendations,
    get_strict_artist_tracks,
    unified_search,
)
from stream_resolver import StreamResolverService, get_ytdlp_cookiefile

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup"
LRCLIB_GET_URL = "https://lrclib.net/api/get"
LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"

CACHE_TTL_SECONDS = 900.0
PARTIAL_CACHE_TTL_SECONDS = 30.0
ARTWORK_CACHE_MAX_ENTRIES = 512
USER_AGENT = "AppleMusicReplica/1.0 (+https://github.com/ignasiusar/apple-music-replica)"
STATIC_CATEGORY_ART_PATH = Path(__file__).resolve().parent / "static_category_art.json"


class TTLCache:
    """Simple bounded in-memory TTL cache for JSON and binary payloads."""

    def __init__(self, ttl_seconds: float = CACHE_TTL_SECONDS, max_entries: int = 256) -> None:
        self._ttl = ttl_seconds
        self._max_entries = max_entries
        self._store: dict[str, tuple[float, Any]] = {}

    def get(self, key: str) -> Any | None:
        entry = self._store.get(key)
        if entry is None:
            return None
        expires_at, value = entry
        if time.monotonic() > expires_at:
            self._store.pop(key, None)
            return None
        return value

    def set(self, key: str, value: Any, ttl: float | None = None) -> None:
        if len(self._store) >= self._max_entries:
            oldest_key = min(self._store, key=lambda k: self._store[k][0])
            self._store.pop(oldest_key, None)
        effective_ttl = self._ttl if ttl is None else ttl
        self._store[key] = (time.monotonic() + effective_ttl, value)


class TrackItem(BaseModel):
    id: str
    title: str
    artist: str
    artistId: str | None = None
    album: str
    albumId: str | None = None
    artworkUrl: str
    artworkUrlHiRes: str
    proxiedArtworkUrl: str
    previewUrl: str | None = None
    durationMs: int
    genre: str | None = None
    releaseDate: str | None = None
    trackNumber: int | None = None
    explicit: bool = False


def upscale_artwork(url: str | None, size: int = 600) -> str:
    """Replace iTunes 100x100bb suffix with a higher square resolution."""
    if not url:
        return ""
    for suffix in ("100x100bb", "100x100", "60x60bb", "30x30bb"):
        if suffix in url:
            return url.replace(suffix, f"{size}x{size}bb")
    return url


ALLOWED_ARTWORK_HOSTS = (
    "mzstatic.com",
    "lh3.googleusercontent.com",
    "yt3.googleusercontent.com",
    "yt3.ggpht.com",
    "i.ytimg.com",
)


def is_allowed_artwork_url(raw_url: str) -> bool:
    """Allow only HTTPS requests to Apple mzstatic and YouTube Music image CDNs."""
    try:
        parsed = urlparse(raw_url)
    except ValueError:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host == d or host.endswith(f".{d}") for d in ALLOWED_ARTWORK_HOSTS)


def is_allowed_preview_url(raw_url: str) -> bool:
    """Allow only HTTPS preview streams from Apple's audio CDN."""
    try:
        parsed = urlparse(raw_url)
    except ValueError:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return host == "audio-ssl.itunes.apple.com" or host.endswith(".itunes.apple.com")


def normalize_itunes_item(item: dict[str, Any]) -> dict[str, Any]:
    """Normalize an iTunes song, album, or artist object for the frontend."""
    wrapper = item.get("wrapperType", "")
    kind = item.get("kind", "")
    raw_art = item.get("artworkUrl100") or item.get("artworkUrl60") or ""
    art_600 = upscale_artwork(raw_art, 600)
    art_1200 = upscale_artwork(raw_art, 1200)
    proxied = f"/api/artwork?url={quote(art_600, safe='')}" if art_600 else ""

    if wrapper == "collection" or item.get("collectionType") == "Album":
        return {
            "type": "album",
            "id": str(item.get("collectionId", "")),
            "title": item.get("collectionName", "Unknown Album"),
            "artist": item.get("artistName", "Unknown Artist"),
            "artistId": str(item.get("artistId", "")) or None,
            "artworkUrl": art_600,
            "artworkUrlHD": art_1200,
            "artworkUrlHiRes": art_1200,
            "proxiedArtworkUrl": proxied,
            "genre": item.get("primaryGenreName"),
            "releaseDate": item.get("releaseDate"),
            "trackCount": item.get("trackCount", 0),
        }

    if wrapper == "artist":
        return {
            "type": "artist",
            "id": str(item.get("artistId", "")),
            "name": item.get("artistName", "Unknown Artist"),
            "genre": item.get("primaryGenreName"),
            "artistLinkUrl": item.get("artistLinkUrl"),
        }

    track_id = item.get("trackId") or item.get("collectionId") or ""
    raw_preview = item.get("previewUrl")
    proxied_preview = f"/api/preview?url={quote(raw_preview, safe='')}" if raw_preview else None
    return {
        "type": "song" if kind == "song" or wrapper == "track" else (kind or "song"),
        "id": str(track_id),
        "title": item.get("trackName") or item.get("collectionName") or "Untitled",
        "artist": item.get("artistName", "Unknown Artist"),
        "artistId": str(item.get("artistId", "")) or None,
        "album": item.get("collectionName", "Single"),
        "albumId": str(item.get("collectionId", "")) or None,
        "artworkUrl": art_600,
        "artworkUrlHD": art_1200,
        "artworkUrlHiRes": art_1200,
        "proxiedArtworkUrl": proxied,
        "previewUrl": proxied_preview or raw_preview,
        "rawPreviewUrl": raw_preview,
        "durationMs": int(item.get("trackTimeMillis") or 30000),
        "genre": item.get("primaryGenreName"),
        "releaseDate": item.get("releaseDate"),
        "trackNumber": item.get("trackNumber"),
        "explicit": item.get("trackExplicitness") == "explicit",
    }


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


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.http = httpx.AsyncClient(
        timeout=httpx.Timeout(12.0, connect=5.0),
        headers={"User-Agent": USER_AGENT},
        follow_redirects=True,
    )
    app.state.json_cache = TTLCache(ttl_seconds=CACHE_TTL_SECONDS, max_entries=256)
    app.state.art_cache = TTLCache(ttl_seconds=3600.0, max_entries=ARTWORK_CACHE_MAX_ENTRIES)
    app.state.stream_resolver = StreamResolverService()
    yield
    await app.state.http.aclose()


app = FastAPI(title="Apple Music Replica API", version="0.2.0", lifespan=lifespan)

_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "ALLOWED_ORIGINS",
        "https://apple-music-replica.fly.dev,http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["*"],
)


FRONTEND_DIST_DIR = Path(__file__).resolve().parents[1] / "frontend" / "dist"


@app.get("/")
async def root_entry() -> Response:
    """Serve built SPA in production, or redirect to Vite dev server if dist is absent."""
    index_file = FRONTEND_DIST_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return RedirectResponse(url="http://localhost:5173/")


if (FRONTEND_DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST_DIR / "assets"), name="assets")


@app.get("/manifest.webmanifest")
async def serve_manifest() -> Response:
    mf = FRONTEND_DIST_DIR / "manifest.webmanifest"
    if mf.is_file():
        return FileResponse(mf, media_type="application/manifest+json")
    raise HTTPException(status_code=404, detail="Manifest not found")


@app.get("/icon.svg")
async def serve_icon() -> Response:
    ic = FRONTEND_DIST_DIR / "icon.svg"
    if ic.is_file():
        return FileResponse(ic, media_type="image/svg+xml")
    raise HTTPException(status_code=404, detail="Icon not found")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "ytdlpCookiesConfigured": bool(get_ytdlp_cookiefile()),
    }


@app.get("/api/itunes/search")
async def itunes_search(
    term: str = Query(..., min_length=1, max_length=200),
    entity: str = Query("song", pattern="^(song|album|musicArtist)$"),
    limit: int = Query(25, ge=1, le=50),
    country: str = Query("US", min_length=2, max_length=2),
) -> dict[str, Any]:
    cache_key = f"search:{country}:{entity}:{limit}:{term.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    params = {
        "term": term.strip(),
        "media": "music",
        "entity": entity,
        "limit": limit,
        "country": country.upper(),
    }
    raw_results, ok = await fetch_itunes_json(app.state.http, ITUNES_SEARCH_URL, params)
    if not ok:
        raise HTTPException(status_code=502, detail="iTunes upstream error or rate-limited")

    results = [normalize_itunes_item(item) for item in raw_results]
    data = {"resultCount": len(results), "results": results}
    app.state.json_cache.set(cache_key, data)
    return data



@app.get("/api/itunes/lookup")
async def itunes_lookup(
    id: str = Query(..., min_length=1, max_length=32),
    entity: str = Query("song", pattern="^(song|album)$"),
    limit: int = Query(50, ge=1, le=100),
) -> dict[str, Any]:
    cache_key = f"lookup:{id}:{entity}:{limit}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    params = {"id": id, "entity": entity, "limit": limit}
    raw_results, ok = await fetch_itunes_json(app.state.http, ITUNES_LOOKUP_URL, params)
    if not ok:
        raise HTTPException(status_code=502, detail="iTunes lookup error or rate-limited")

    results = [normalize_itunes_item(item) for item in raw_results]
    data = {"resultCount": len(results), "results": results}
    app.state.json_cache.set(cache_key, data)
    return data



CATEGORY_SEED_QUERIES: dict[str, str] = {
    "holiday": "Mariah Carey All I Want for Christmas",
    "hits": "Sabrina Carpenter Espresso",
    "pop": "Dua Lipa Future Nostalgia",
    "hiphop": "Kendrick Lamar GNX",
    "country": "Morgan Wallen One Thing At A Time",
    "dance": "Disclosure Latch",
    "rock": "Arctic Monkeys AM",
    "rnb": "SZA SOS",
    "indie": "Tame Impala Currents",
    "chill": "Khruangbin Texas Moon",
    "kpop": "NewJeans Super Shy",
    "jazz": "Laufey Bewitched",
    "classical": "Max Richter Sleep",
    "electronic": "Daft Punk Random Access Memories",
    "indonesian": "Bernadya Sialnya Hidup",
    "top-week": "Billie Eilish Birds of a Feather",
    "top-month": "The Weeknd After Hours",
    "midnight-euphoria": "Frank Ocean Blonde",
    "electronic-horizons": "Fred again actual life",
}


def _load_static_category_art() -> dict[str, str]:
    if not STATIC_CATEGORY_ART_PATH.is_file():
        return {}
    try:
        data = json.loads(STATIC_CATEGORY_ART_PATH.read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in data.items()} if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


@app.get("/api/category-art")
async def get_category_artwork() -> dict[str, str]:
    """Return static + incrementally cached artwork URLs for Browse Categories (zero iTunes calls at runtime)."""
    cache_key = "category_art_map_v2"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    result = _load_static_category_art()
    missing = [k for k in CATEGORY_SEED_QUERIES if not result.get(k)]
    if not missing:
        app.state.json_cache.set(cache_key, result, ttl=3600.0)
        return result

    for k in missing:
        items, ok = await fetch_itunes_json(
            app.state.http,
            ITUNES_SEARCH_URL,
            {"term": CATEGORY_SEED_QUERIES[k], "media": "music", "entity": "song", "limit": 1, "country": "US"},
        )
        if ok and items:
            norm = normalize_itunes_item(items[0])
            art = norm.get("proxiedArtworkUrl") or norm.get("artworkUrl") or ""
            if art:
                result[k] = art

    still_missing = any(not result.get(k) for k in CATEGORY_SEED_QUERIES)
    app.state.json_cache.set(cache_key, result, ttl=PARTIAL_CACHE_TTL_SECONDS if still_missing else 3600.0)
    return result


@app.get("/api/search")
async def search_all(
    term: str = Query(..., min_length=1, max_length=200),
    country: str = Query("US", min_length=2, max_length=2),
) -> dict[str, Any]:
    """Unified search combining iTunes + YouTube Music for rich Artists, Albums, and Songs."""
    cache_key = f"unified_search:{country.upper()}:{term.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    data = await unified_search(
        http=app.state.http,
        term=term,
        normalize_itunes_fn=normalize_itunes_item,
        country=country,
    )
    app.state.json_cache.set(
        cache_key,
        data,
        ttl=PARTIAL_CACHE_TTL_SECONDS if data.get("partial") else None,
    )
    return data



@app.get("/api/ytmusic/album")
async def ytmusic_album(browse_id: str = Query(..., min_length=4, max_length=64)) -> dict[str, Any]:
    """Fetch full tracklist for a YouTube Music album browseId."""
    cache_key = f"ytm_album:{browse_id}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached
    data = await asyncio.to_thread(_ytm_album_sync, browse_id)
    app.state.json_cache.set(cache_key, data)
    return data



@app.get("/api/artist/tracks")
async def artist_tracks(
    artist_id: str = Query(..., min_length=1, max_length=64),
    artist_name: str = Query(..., min_length=1, max_length=200),
) -> dict[str, Any]:
    """Fetch official tracks strictly belonging to the given artist."""
    cache_key = f"artist_tracks:{artist_id}:{artist_name.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached
    tracks = await get_strict_artist_tracks(
        http=app.state.http,
        artist_id=artist_id,
        artist_name=artist_name,
        normalize_itunes_fn=normalize_itunes_item,
    )
    data = {"resultCount": len(tracks), "tracks": tracks}
    app.state.json_cache.set(cache_key, data)
    return data



@app.get("/api/artist/profile")
async def artist_profile(
    artist_id: str = Query(..., min_length=1, max_length=64),
    artist_name: str = Query(..., min_length=1, max_length=200),
    avatar_url: str | None = Query(None, max_length=500),
) -> dict[str, Any]:
    """Fetch rich Apple Music-style artist profile (banner, bio, latest release, albums, top songs)."""
    cache_key = f"artist_profile:{artist_id}:{artist_name.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached
    data = await get_artist_profile(
        http=app.state.http,
        artist_id=artist_id,
        artist_name=artist_name,
        normalize_itunes_fn=normalize_itunes_item,
        avatar_hint=avatar_url,
    )
    app.state.json_cache.set(
        cache_key,
        data,
        ttl=PARTIAL_CACHE_TTL_SECONDS if data.get("partial") else None,
    )
    return data



@app.get("/api/recommendations")
async def recommendations(
    artists: str = Query("", max_length=400),
    artist_id: str | None = Query(None, max_length=64),
    genres: str = Query("", max_length=200),
) -> dict[str, Any]:
    """Return personalized track mixes & similar artists based on user's local taste profile."""
    artist_list = [a.strip() for a in artists.split(",") if a.strip()][:5]
    genre_list = [g.strip() for g in genres.split(",") if g.strip()][:3]
    cache_key = f"recs:{','.join(a.lower() for a in artist_list)}:{artist_id or ''}:{','.join(g.lower() for g in genre_list)}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    data = await get_recommendations(
        http=app.state.http,
        artists=artist_list,
        artist_id=artist_id,
        genres=genre_list,
        normalize_itunes_fn=normalize_itunes_item,
    )
    app.state.json_cache.set(
        cache_key,
        data,
        ttl=PARTIAL_CACHE_TTL_SECONDS if data.get("partial") else None,
    )
    return data


@app.get("/api/artwork")
async def proxy_artwork(url: str = Query(..., min_length=10)) -> Response:
    if not is_allowed_artwork_url(url):
        raise HTTPException(status_code=400, detail="Artwork URL must use HTTPS on mzstatic.com")

    cached = app.state.art_cache.get(url)
    if cached is not None:
        body, content_type = cached
        return Response(
            content=body,
            media_type=content_type,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "public, max-age=604800",
            },
        )

    try:
        resp = await app.state.http.get(url)
        resp.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Artwork fetch failed: {exc}") from exc

    content_type = resp.headers.get("content-type", "image/jpeg")
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Upstream resource is not an image")

    app.state.art_cache.set(url, (resp.content, content_type))
    return Response(
        content=resp.content,
        media_type=content_type,
        headers={
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=604800",
        },
    )


@app.get("/api/preview")
async def proxy_preview(request: Request, url: str = Query(..., min_length=10)) -> Response:
    """Proxy Apple audio previews with CORS + Range support for Web Audio AnalyserNode."""
    if not is_allowed_preview_url(url):
        raise HTTPException(status_code=400, detail="Preview URL must use HTTPS on itunes.apple.com")

    fwd_headers: dict[str, str] = {}
    if range_hdr := request.headers.get("range"):
        fwd_headers["Range"] = range_hdr

    try:
        resp = await app.state.http.get(url, headers=fwd_headers)
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Preview upstream status {resp.status_code}")
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Preview fetch failed: {exc}") from exc

    resp_headers = {
        "Access-Control-Allow-Origin": "*",
        "Accept-Ranges": resp.headers.get("accept-ranges", "bytes"),
        "Cache-Control": "public, max-age=3600",
    }
    if content_range := resp.headers.get("content-range"):
        resp_headers["Content-Range"] = content_range
    if content_length := resp.headers.get("content-length"):
        resp_headers["Content-Length"] = content_length

    return Response(
        content=resp.content,
        status_code=resp.status_code,
        media_type=resp.headers.get("content-type", "audio/mp4"),
        headers=resp_headers,
    )


@app.get("/api/stream/resolve")
async def resolve_stream(
    response: Response,
    title: str = Query(..., min_length=1, max_length=200),
    artist: str = Query(..., min_length=1, max_length=200),
    duration: float | None = Query(None, ge=1.0, le=3600.0),
    quality: str = Query("high", pattern="^(high|medium|saver)$"),
    video_id: str | None = Query(None, max_length=32),
) -> dict[str, Any]:
    """Resolve full-length YouTube Topic/Official Audio stream with 3 adaptive quality tiers."""
    data = await app.state.stream_resolver.resolve(
        title=title,
        artist=artist,
        duration=duration,
        quality=quality,
        video_id=video_id,
    )
    timing = data.pop("_timing", None)
    if isinstance(timing, dict):
        parts = [
            f"search;dur={timing.get('searchMs', 0)}",
            f"extract;dur={timing.get('extractMs', 0)}",
            f"cache;desc=\"{timing.get('cache', 'miss')}\"",
            f"vidmap;desc=\"{timing.get('vidCache', 'miss')}\"",
        ]
        response.headers["Server-Timing"] = ", ".join(parts)
    return data


@app.get("/api/stream/audio")
async def stream_audio(request: Request, token: str = Query(..., min_length=8)) -> StreamingResponse:
    """Range-capable streaming proxy for resolved full-length audio with safe upstream cleanup."""
    target = app.state.stream_resolver.get_token_target(token)
    if target is None:
        raise HTTPException(status_code=404, detail="Stream token expired or invalid")

    target_url, mime_type = target
    fwd_headers: dict[str, str] = {}
    if range_hdr := request.headers.get("range"):
        fwd_headers["Range"] = range_hdr

    stream_ctx = app.state.http.stream("GET", target_url, headers=fwd_headers)
    try:
        upstream = await stream_ctx.__aenter__()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Stream connection failed: {exc}") from exc

    if upstream.status_code >= 400:
        await stream_ctx.__aexit__(None, None, None)
        raise HTTPException(status_code=502, detail=f"Stream upstream error {upstream.status_code}")

    resp_headers = {
        "Access-Control-Allow-Origin": "*",
        "Accept-Ranges": upstream.headers.get("accept-ranges", "bytes"),
        "Cache-Control": "no-store",
    }
    if content_range := upstream.headers.get("content-range"):
        resp_headers["Content-Range"] = content_range
    if content_length := upstream.headers.get("content-length"):
        resp_headers["Content-Length"] = content_length

    async def body_iter():
        async for chunk in upstream.aiter_bytes(chunk_size=65536):
            yield chunk

    return StreamingResponse(
        body_iter(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", mime_type),
        headers=resp_headers,
        background=BackgroundTask(stream_ctx.__aexit__, None, None, None),
    )


@app.get("/api/lyrics")
async def get_lyrics(
    track_name: str = Query(..., min_length=1, max_length=200),
    artist_name: str = Query(..., min_length=1, max_length=200),
    album_name: str | None = Query(None, max_length=200),
    duration: float | None = Query(None, ge=1.0, le=3600.0),
    video_id: str | None = Query(None, max_length=32),
) -> dict[str, Any]:
    cache_key = (
        f"lyrics:{track_name.strip().lower()}:{artist_name.strip().lower()}:"
        f"{(album_name or '').strip().lower()}:{round(duration or 0)}:{video_id or ''}"
    )
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached

    data = await resolve_lyrics_multi(
        http=app.state.http,
        track_name=track_name,
        artist_name=artist_name,
        album_name=album_name,
        duration=duration,
        video_id=video_id,
    )
    app.state.json_cache.set(cache_key, data)
    return data

