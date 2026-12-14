"""FastAPI metadata, CORS-safe artwork, synced lyrics, history sync, device pairing, and stream proxy."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import httpx
from fastapi import APIRouter, Body, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from cache_store import get_cache_store
from lyrics_service import pick_best_lyric_match, resolve_lyrics_multi
from search_service import (
    _ytm_album_sync,
    fetch_itunes_json,
    get_artist_profile,
    get_recommendations,
    get_strict_artist_tracks,
    get_track_radio,
    unified_search,
)
from stream_resolver import StreamResolverService

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup"
LRCLIB_GET_URL = "https://lrclib.net/api/get"
LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"

CACHE_TTL_SECONDS = 900.0
PARTIAL_CACHE_TTL_SECONDS = 30.0
ARTWORK_CACHE_MAX_ENTRIES = 512
USER_AGENT = "Appmus/1.0 (+https://github.com/ignasiusar/apple-music-replica)"
STATIC_CATEGORY_ART_PATH = Path(__file__).resolve().parent / "static_category_art.json"

SESSION_COOKIE_NAME = "appmus_session"
SESSION_TTL_SECONDS = 30.0 * 86400.0
_egress_state: dict[str, Any] = {"day": time.strftime("%Y-%m-%d"), "bytes": 0}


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


class CachedStatic(StaticFiles):
    """Serve Vite hashed build assets with immutable 1-year cache headers (P1-7)."""

    async def get_response(self, path: str, scope: Any) -> Response:
        resp = await super().get_response(path, scope)
        if resp.status_code == 200:
            resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return resp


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


class HistoryItemPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    trackId: str = Field(..., min_length=1, max_length=128)
    videoId: str | None = Field(None, max_length=32)
    title: str = Field(..., min_length=1, max_length=300)
    artist: str = Field(..., min_length=1, max_length=300)
    album: str | None = Field("Single", max_length=300)
    genre: str | None = Field(None, max_length=120)
    artworkUrl: str | None = Field("", max_length=1000)
    proxiedArtworkUrl: str | None = Field("", max_length=1000)
    durationMs: int = Field(200000, ge=0, le=3600000)
    startedAt: int = Field(..., ge=0)
    listenedMs: int = Field(0, ge=0)
    completed: bool = False
    skippedEarly: bool = False
    source: str | None = Field("queue", max_length=40)
    device: str | None = Field("web", max_length=40)


class PairStartRequest(BaseModel):
    deviceName: str = Field("Android TV", max_length=80)


class PairApproveRequest(BaseModel):
    userCode: str = Field(..., min_length=4, max_length=16)
    deviceName: str | None = Field(None, max_length=80)


class LoginRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=256)


def _daily_egress_limit() -> int:
    try:
        return max(0, int(os.getenv("DAILY_EGRESS_LIMIT_BYTES", str(1 * 1024**3))))
    except ValueError:
        return 1 * 1024**3


def egress_allowed() -> bool:
    today = time.strftime("%Y-%m-%d")
    if _egress_state["day"] != today:
        _egress_state.update(day=today, bytes=0)
    limit = _daily_egress_limit()
    return limit == 0 or int(_egress_state["bytes"]) < limit


def _get_app_password() -> str:
    return os.getenv("APP_PASSWORD", "").strip()


def _sign_session_cookie(password: str) -> str:
    secret = get_cache_store().get_or_create_hmac_secret()
    exp = int(time.time() + SESSION_TTL_SECONDS)
    pwd_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()[:16]
    body = f"{exp}.{pwd_hash}"
    sig = hmac.new(secret, body.encode("ascii"), hashlib.sha256).hexdigest()[:24]
    return f"{body}.{sig}"


def _verify_session_cookie(cookie_val: str, expected_password: str) -> bool:
    parts = cookie_val.split(".")
    if len(parts) != 3:
        return False
    exp_s, pwd_hash, sig = parts
    try:
        if time.time() > float(exp_s):
            return False
    except ValueError:
        return False
    expected_pwd_hash = hashlib.sha256(expected_password.encode("utf-8")).hexdigest()[:16]
    if not hmac.compare_digest(pwd_hash, expected_pwd_hash):
        return False
    secret = get_cache_store().get_or_create_hmac_secret()
    body = f"{exp_s}.{pwd_hash}"
    expected_sig = hmac.new(secret, body.encode("ascii"), hashlib.sha256).hexdigest()[:24]
    return hmac.compare_digest(sig, expected_sig)


def _is_request_authenticated(request: Request) -> bool:
    app_pwd = _get_app_password()
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        token = auth[7:].strip()
        if get_cache_store().verify_device_token(token):
            return True
        if not app_pwd:
            return False

    if not app_pwd:
        return True

    session_cookie = request.cookies.get(SESSION_COOKIE_NAME, "")
    if session_cookie and _verify_session_cookie(session_cookie, app_pwd):
        return True

    if auth.startswith("Basic "):
        try:
            raw_creds = base64.b64decode(auth[6:]).decode("utf-8", errors="ignore")
            user_part, sep, pwd_part = raw_creds.partition(":")
            candidate = pwd_part if sep else user_part
            if secrets.compare_digest(candidate, app_pwd):
                return True
        except Exception:
            pass
    return False


def upscale_artwork(url: str | None, size: int = 600) -> str:
    """Replace iTunes 100x100bb suffix with a higher square resolution."""
    if not url:
        return ""
    for suffix in ("100x100bb", "100x100", "60x60bb", "30x30bb"):
        if suffix in url:
            return url.replace(suffix, f"{size}x{size}bb")
    return url


def build_itunes_artwork_template(url: str | None) -> str:
    if not url:
        return ""
    for suffix in ("100x100bb", "100x100", "60x60bb", "30x30bb"):
        if suffix in url:
            return url.replace(suffix, "{w}x{h}bb")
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
    """Allow only HTTPS preview streams from iTunes audio CDN."""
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
    art_tpl = build_itunes_artwork_template(raw_art)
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
            "artworkTemplate": art_tpl,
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
        "artworkTemplate": art_tpl,
        "proxiedArtworkUrl": proxied,
        "previewUrl": proxied_preview or raw_preview,
        "rawPreviewUrl": raw_preview,
        "durationMs": int(item.get("trackTimeMillis") or 30000),
        "genre": item.get("primaryGenreName"),
        "releaseDate": item.get("releaseDate"),
        "trackNumber": item.get("trackNumber"),
        "explicit": item.get("trackExplicitness") == "explicit",
    }


def _compact_track(track: dict[str, Any]) -> dict[str, Any]:
    return {
        k: v
        for k, v in track.items()
        if k not in ("rawPreviewUrl", "artworkUrlHiRes", "description")
    }


def _compact_response(data: dict[str, Any]) -> dict[str, Any]:
    out = dict(data)
    if isinstance(out.get("tracks"), list):
        out["tracks"] = [_compact_track(t) for t in out["tracks"]]
    if isinstance(out.get("songs"), list):
        out["songs"] = [_compact_track(t) for t in out["songs"]]
    return out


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


app = FastAPI(title="Appmus Streaming API", version="1.0.0", lifespan=lifespan)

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
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


_PUBLIC_EXEMPT_PATHS = {
    "/api/health",
    "/api/v1/health",
    "/api/auth/login",
    "/api/v1/auth/login",
    "/api/auth/status",
    "/api/v1/auth/status",
    "/api/pair/start",
    "/api/v1/pair/start",
    "/api/pair/poll",
    "/api/v1/pair/poll",
    "/manifest.webmanifest",
    "/icon.svg",
}


@app.middleware("http")
async def auth_gate_middleware(request: Request, call_next: Any) -> Response:
    """Enforce APP_PASSWORD (cookie/Basic) or Android TV Bearer device token when enabled (P0-6 + Fase E)."""
    if request.method == "OPTIONS":
        return await call_next(request)
    app_pwd = _get_app_password()
    path = request.url.path
    if app_pwd and path not in _PUBLIC_EXEMPT_PATHS and not path.startswith("/assets/"):
        if not _is_request_authenticated(request):
            if path.startswith("/api/"):
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Authentication required"},
                    headers={"WWW-Authenticate": 'Basic realm="appmus"'},
                )
            return Response(
                status_code=401,
                headers={"WWW-Authenticate": 'Basic realm="appmus"'},
            )
    return await call_next(request)


FRONTEND_DIST_DIR = Path(__file__).resolve().parents[1] / "frontend" / "dist"


@app.get("/")
@app.get("/pair")
async def root_entry() -> Response:
    """Serve built SPA in production, or redirect to Vite dev server if dist is absent."""
    index_file = FRONTEND_DIST_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return RedirectResponse(url="http://localhost:5173/")


if (FRONTEND_DIST_DIR / "assets").is_dir():
    app.mount("/assets", CachedStatic(directory=FRONTEND_DIST_DIR / "assets"), name="assets")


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


api = APIRouter()


@api.get("/health")
async def health() -> dict[str, str]:
    """Minimal public health check (P2-9: avoids exposing internal secret flags)."""
    return {"status": "ok"}


@api.get("/auth/status")
async def auth_status(request: Request) -> dict[str, Any]:
    app_pwd = _get_app_password()
    return {
        "passwordRequired": bool(app_pwd),
        "authenticated": _is_request_authenticated(request),
    }


@api.post("/auth/login")
async def auth_login(payload: LoginRequest, response: Response) -> dict[str, bool]:
    app_pwd = _get_app_password()
    if app_pwd and not secrets.compare_digest(payload.password, app_pwd):
        raise HTTPException(status_code=401, detail="Invalid password")
    if app_pwd:
        cookie_val = _sign_session_cookie(app_pwd)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=cookie_val,
            max_age=int(SESSION_TTL_SECONDS),
            httponly=True,
            samesite="lax",
        )
    return {"authenticated": True}


@api.post("/pair/start")
async def pair_start(payload: PairStartRequest = Body(default=PairStartRequest())) -> dict[str, Any]:
    return get_cache_store().create_pair_code(payload.deviceName)


@api.get("/pair/poll")
async def pair_poll(device_code: str = Query(..., min_length=8, max_length=128)) -> dict[str, Any]:
    return get_cache_store().poll_pair_code(device_code)


@api.post("/pair/approve")
async def pair_approve(request: Request, payload: PairApproveRequest) -> dict[str, Any]:
    if not _is_request_authenticated(request):
        raise HTTPException(status_code=401, detail="Authentication required to approve device")
    res = get_cache_store().approve_pair_code(payload.userCode, payload.deviceName)
    if not res:
        raise HTTPException(status_code=404, detail="Pair code invalid or expired")
    return res


@api.get("/devices")
async def list_paired_devices(request: Request) -> dict[str, Any]:
    if not _is_request_authenticated(request):
        raise HTTPException(status_code=401, detail="Authentication required")
    return {"devices": get_cache_store().list_devices()}


@api.delete("/devices/{device_id}")
async def revoke_paired_device(request: Request, device_id: str) -> dict[str, bool]:
    if not _is_request_authenticated(request):
        raise HTTPException(status_code=401, detail="Authentication required")
    removed = get_cache_store().revoke_device(device_id)
    if not removed:
        raise HTTPException(status_code=404, detail="Device not found")
    return {"revoked": True}


@api.post("/history")
async def post_history(items: list[HistoryItemPayload]) -> dict[str, int]:
    if len(items) > 100:
        raise HTTPException(status_code=400, detail="Batch limited to 100 records")
    stored = get_cache_store().upsert_history_batch([it.model_dump() for it in items])
    return {"saved": stored}


@api.get("/history")
async def get_history(
    limit: int = Query(50, ge=1, le=200),
    before: int | None = Query(None, ge=0),
) -> dict[str, Any]:
    items = get_cache_store().get_history(limit=limit, before=before)
    return {"items": items, "count": len(items)}


@api.delete("/history")
async def delete_history(id: str | None = Query(None, min_length=1, max_length=128)) -> dict[str, int]:
    deleted = get_cache_store().delete_history(item_id=id)
    return {"deleted": deleted}


@api.get("/itunes/search")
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


@api.get("/itunes/lookup")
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


@api.get("/category-art")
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


@api.get("/search")
async def search_all(
    term: str = Query(..., min_length=1, max_length=200),
    country: str = Query("US", min_length=2, max_length=2),
    compact: int = Query(0, ge=0, le=1),
) -> dict[str, Any]:
    """Unified search combining iTunes + YouTube Music for rich Artists, Albums, and Songs."""
    cache_key = f"unified_search:{country.upper()}:{term.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is None:
        cached = await unified_search(
            http=app.state.http,
            term=term,
            normalize_itunes_fn=normalize_itunes_item,
            country=country,
        )
        app.state.json_cache.set(
            cache_key,
            cached,
            ttl=PARTIAL_CACHE_TTL_SECONDS if cached.get("partial") else None,
        )
    return _compact_response(cached) if compact == 1 else cached


@api.get("/ytmusic/album")
async def ytmusic_album(browse_id: str = Query(..., min_length=4, max_length=64)) -> dict[str, Any]:
    """Fetch full tracklist for a YouTube Music album browseId."""
    cache_key = f"ytm_album:{browse_id}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached
    data = await asyncio.to_thread(_ytm_album_sync, browse_id)
    app.state.json_cache.set(cache_key, data)
    return data


@api.get("/artist/tracks")
async def artist_tracks(
    artist_id: str = Query(..., min_length=1, max_length=64),
    artist_name: str = Query(..., min_length=1, max_length=200),
) -> dict[str, Any]:
    """Fetch official tracks strictly belonging to the given artist."""
    cache_key = f"artist_tracks:{artist_id}:{artist_name.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is not None:
        return cached
    tracks, partial = await get_strict_artist_tracks(
        http=app.state.http,
        artist_id=artist_id,
        artist_name=artist_name,
        normalize_itunes_fn=normalize_itunes_item,
        include_partial=True,
    )
    data = {"resultCount": len(tracks), "tracks": tracks, "partial": partial}
    app.state.json_cache.set(cache_key, data, ttl=PARTIAL_CACHE_TTL_SECONDS if partial else None)
    return data


@api.get("/artist/profile")
async def artist_profile(
    artist_id: str = Query(..., min_length=1, max_length=64),
    artist_name: str = Query(..., min_length=1, max_length=200),
    avatar_url: str | None = Query(None, max_length=500),
    compact: int = Query(0, ge=0, le=1),
) -> dict[str, Any]:
    """Fetch rich artist profile (banner, bio, latest release, albums, top songs)."""
    cache_key = f"artist_profile:{artist_id}:{artist_name.strip().lower()}"
    cached = app.state.json_cache.get(cache_key)
    if cached is None:
        cached = await get_artist_profile(
            http=app.state.http,
            artist_id=artist_id,
            artist_name=artist_name,
            normalize_itunes_fn=normalize_itunes_item,
            avatar_hint=avatar_url,
        )
        app.state.json_cache.set(
            cache_key,
            cached,
            ttl=PARTIAL_CACHE_TTL_SECONDS if cached.get("partial") else None,
        )
    return _compact_response(cached) if compact == 1 else cached


@api.get("/radio")
async def track_radio(
    video_id: str = Query(..., min_length=4, max_length=32),
    recent_artists: str = Query("", max_length=400),
    genre_family: str = Query("", max_length=40),
    exclude: str = Query("", max_length=4000),
    limit: int = Query(20, ge=1, le=40),
    compact: int = Query(0, ge=0, le=1),
) -> dict[str, Any]:
    """Session-consistent autoplay radio continuation from a seed track's videoId (Fase B-1)."""
    recent_list = [a.strip() for a in recent_artists.split(",") if a.strip()][:8]
    exclude_set = {x.strip() for x in exclude.split(",") if x.strip()}
    data = await get_track_radio(
        video_id=video_id,
        recent_artists=recent_list,
        genre_family=genre_family or None,
        exclude_ids=exclude_set,
        limit=limit,
    )
    return _compact_response(data) if compact == 1 else data


@api.get("/recommendations")
async def recommendations(
    artists: str = Query("", max_length=400),
    artist_id: str | None = Query(None, max_length=64),
    genres: str = Query("", max_length=200),
    exclude: str = Query("", max_length=4000),
    compact: int = Query(0, ge=0, le=1),
) -> dict[str, Any]:
    """Return personalized track mixes & similar artists weighted by long-term taste signals."""
    artist_list = [a.strip() for a in artists.split(",") if a.strip()][:5]
    genre_list = [g.strip() for g in genres.split(",") if g.strip()][:3]
    exclude_set = {x.strip() for x in exclude.split(",") if x.strip()}
    cache_key = (
        f"recs:{','.join(a.lower() for a in artist_list)}:{artist_id or ''}:"
        f"{','.join(g.lower() for g in genre_list)}:{len(exclude_set)}"
    )
    cached = app.state.json_cache.get(cache_key)
    if cached is None:
        cached = await get_recommendations(
            http=app.state.http,
            artists=artist_list,
            artist_id=artist_id,
            genres=genre_list,
            normalize_itunes_fn=normalize_itunes_item,
            exclude_ids=exclude_set,
        )
        app.state.json_cache.set(
            cache_key,
            cached,
            ttl=PARTIAL_CACHE_TTL_SECONDS if cached.get("partial") else None,
        )
    return _compact_response(cached) if compact == 1 else cached


@api.get("/artwork")
async def proxy_artwork(url: str = Query(..., min_length=10)) -> Response:
    if not is_allowed_artwork_url(url):
        raise HTTPException(status_code=400, detail="Artwork URL must use HTTPS on allowed CDN")

    cached = app.state.art_cache.get(url)
    if cached is not None:
        body, content_type = cached
        return Response(
            content=body,
            media_type=content_type,
            headers={"Cache-Control": "public, max-age=604800"},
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
        headers={"Cache-Control": "public, max-age=604800"},
    )


async def _stream_upstream_audio(
    request: Request,
    target_url: str,
    default_mime: str,
    cache_control: str,
    track_egress: bool = False,
) -> StreamingResponse:
    """Range-capable streaming proxy with guaranteed upstream close on disconnect (P2-9)."""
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
        "Accept-Ranges": upstream.headers.get("accept-ranges", "bytes"),
        "Cache-Control": cache_control,
    }
    if content_range := upstream.headers.get("content-range"):
        resp_headers["Content-Range"] = content_range
    if content_length := upstream.headers.get("content-length"):
        resp_headers["Content-Length"] = content_length

    closed = False

    async def close_once() -> None:
        nonlocal closed
        if not closed:
            closed = True
            await stream_ctx.__aexit__(None, None, None)

    async def body_iter():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=65536):
                if track_egress:
                    _egress_state["bytes"] = int(_egress_state["bytes"]) + len(chunk)
                yield chunk
        finally:
            await close_once()

    return StreamingResponse(
        body_iter(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", default_mime),
        headers=resp_headers,
        background=BackgroundTask(close_once),
    )


@api.get("/preview")
async def proxy_preview(request: Request, url: str = Query(..., min_length=10)) -> StreamingResponse:
    """Streaming Range proxy for iTunes audio previews (avoids loading entire body in RAM)."""
    if not is_allowed_preview_url(url):
        raise HTTPException(status_code=400, detail="Preview URL must use HTTPS on itunes.apple.com")
    return await _stream_upstream_audio(
        request,
        target_url=url,
        default_mime="audio/mp4",
        cache_control="public, max-age=3600",
        track_egress=False,
    )


@api.get("/stream/resolve")
async def resolve_stream(
    response: Response,
    title: str = Query(..., min_length=1, max_length=200),
    artist: str = Query(..., min_length=1, max_length=200),
    duration: float | None = Query(None, ge=1.0, le=3600.0),
    quality: str = Query("high", pattern="^(high|medium|saver)$"),
    video_id: str | None = Query(None, max_length=32),
    fresh: int = Query(0, ge=0, le=1),
    prefetch: int = Query(0, ge=0, le=1),
) -> dict[str, Any]:
    """Resolve full-length audio stream with 3 tiers, fresh=1 bypass, and prefetch lane priority."""
    data = await app.state.stream_resolver.resolve(
        title=title,
        artist=artist,
        duration=duration,
        quality=quality,
        video_id=video_id,
        fresh=fresh == 1,
        prefetch=prefetch == 1,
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


@api.get("/stream/audio")
async def stream_audio(request: Request, token: str = Query(..., min_length=8)) -> StreamingResponse:
    """Range-capable streaming proxy for resolved full-length audio with daily egress cap (P0-6b)."""
    if not egress_allowed():
        raise HTTPException(status_code=503, detail="Daily egress quota reached; try again tomorrow")

    target = app.state.stream_resolver.get_token_target(token)
    if target is None:
        raise HTTPException(status_code=404, detail="Stream token expired or invalid")

    target_url, mime_type = target
    return await _stream_upstream_audio(
        request,
        target_url=target_url,
        default_mime=mime_type,
        cache_control="no-store",
        track_egress=True,
    )


@api.get("/lyrics")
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


app.include_router(api, prefix="/api")
app.include_router(api, prefix="/api/v1")
