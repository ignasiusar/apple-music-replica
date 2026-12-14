"""Unified multi-source music search & strict artist/album catalog resolution."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import asyncio
import logging
import re
import time
from typing import Any
from urllib.parse import quote

import httpx

from cache_store import get_cache_store
from lyrics_service import clean_artist_name, clean_track_title, get_ytmusic

logger = logging.getLogger("appmus.search")

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup"

_YT_THUMB_SIZE_RE = re.compile(r"=w\d+-h\d+[^=]*$")
_YT_SQUARE_S_RE = re.compile(r"=s\d+[^=]*$")
_SEARCH_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="appmus-ytm")


class ItunesRateLimiter:
    """Global token-bucket with burst capacity + 403 cooldown shared across all iTunes API callers."""

    def __init__(self, per_min: int = 15, burst: int = 4, cooldown_seconds: float = 60.0) -> None:
        self._rate = max(1, per_min) / 60.0
        self._capacity = float(max(1, burst))
        self._tokens = float(max(1, burst))
        self._updated = time.monotonic()
        self._cooldown_seconds = cooldown_seconds
        self._cooldown_until = 0.0
        self._lock = asyncio.Lock()

    async def acquire(self, max_wait: float = 1.8) -> bool:
        wait = 0.0
        async with self._lock:
            now = time.monotonic()
            if now < self._cooldown_until:
                return False
            self._tokens = min(self._capacity, self._tokens + (now - self._updated) * self._rate)
            self._updated = now
            if self._tokens >= 1.0:
                self._tokens -= 1.0
                return True
            wait = (1.0 - self._tokens) / self._rate
            if wait > max_wait:
                return False
            self._tokens -= 1.0  # reserve slot cleanly across concurrent callers
        if wait > 0:
            await asyncio.sleep(wait)
        return True

    def hit_rate_limit(self) -> None:
        self._cooldown_until = time.monotonic() + self._cooldown_seconds


itunes_limiter = ItunesRateLimiter()


GENRE_FAMILY: dict[str, str] = {
    "pop": "pop",
    "dance pop": "pop",
    "synthpop": "pop",
    "indo pop": "pop",
    "pop indonesia": "pop",
    "indonesian pop": "pop",
    "k-pop": "pop",
    "j-pop": "pop",
    "hip-hop/rap": "hiphop",
    "hip-hop": "hiphop",
    "rap": "hiphop",
    "trap": "hiphop",
    "r&b/soul": "rnb",
    "r&b": "rnb",
    "soul": "rnb",
    "neo-soul": "rnb",
    "alternative": "indie",
    "indie": "indie",
    "indie pop": "indie",
    "indie rock": "indie",
    "rock": "rock",
    "hard rock": "rock",
    "alt-rock": "rock",
    "punk": "rock",
    "metal": "metal",
    "heavy metal": "metal",
    "electronic": "electronic",
    "dance": "electronic",
    "house": "electronic",
    "techno": "electronic",
    "edm": "electronic",
    "jazz": "jazz",
    "blues": "jazz",
    "classical": "classical",
    "soundtrack": "classical",
    "country": "country",
    "folk": "country",
    "singer/songwriter": "indie",
    "latin": "latin",
    "reggae": "reggae",
    "dangdut": "dangdut",
}

ADJACENT_FAMILIES: dict[str, set[str]] = {
    "pop": {"pop", "indie", "rnb", "electronic"},
    "indie": {"indie", "pop", "rock", "rnb"},
    "rock": {"rock", "indie", "metal"},
    "metal": {"metal", "rock"},
    "hiphop": {"hiphop", "rnb", "electronic"},
    "rnb": {"rnb", "pop", "hiphop", "jazz", "indie"},
    "electronic": {"electronic", "pop", "hiphop"},
    "jazz": {"jazz", "rnb", "classical"},
    "classical": {"classical", "jazz"},
    "country": {"country", "indie", "rock"},
    "latin": {"latin", "pop", "rnb"},
    "reggae": {"reggae", "rnb", "hiphop"},
    "dangdut": {"dangdut", "pop"},
}


def family_of(genre: str | None) -> str | None:
    if not genre:
        return None
    clean = genre.strip().lower()
    if clean in GENRE_FAMILY:
        return GENRE_FAMILY[clean]
    for key, fam in GENRE_FAMILY.items():
        if key in clean:
            return fam
    return None


def build_yt_artwork_template(url: str | None) -> str | None:
    if not url:
        return None
    if "fcrop64=" in url:
        return url
    if _YT_THUMB_SIZE_RE.search(url):
        return _YT_THUMB_SIZE_RE.sub("=w{w}-h{h}-l90-rj", url)
    if _YT_SQUARE_S_RE.search(url):
        return _YT_SQUARE_S_RE.sub("=s{w}-c-k-c0x00ffffff-no-rj", url)
    return url


async def fetch_itunes_json(
    http: httpx.AsyncClient,
    url: str,
    params: dict[str, Any],
    limiter: ItunesRateLimiter | None = None,
    cache_ttl_seconds: float = 86400.0,
) -> tuple[list[dict[str, Any]], bool]:
    """Fetch iTunes API JSON with persistent SQLite cache, global rate-limiting, and explicit error status."""
    param_sig = "&".join(f"{k}={v}" for k, v in sorted(params.items()))
    kv_key = f"itunes:{url}:{param_sig}"
    store = get_cache_store()
    cached = store.get_kv(kv_key)
    if isinstance(cached, list):
        return (cached, True)

    active_limiter = limiter or itunes_limiter
    if not await active_limiter.acquire():
        logger.warning("iTunes request skipped due to rate limiter/cooldown: %s", param_sig)
        return ([], False)

    try:
        resp = await http.get(url, params=params)
    except httpx.HTTPError as exc:
        logger.warning("iTunes network error (%s): %s", param_sig, exc)
        return ([], False)

    if resp.status_code in (403, 429):
        active_limiter.hit_rate_limit()
        logger.warning("iTunes rate-limited HTTP %s for %s", resp.status_code, param_sig)
        return ([], False)

    if resp.status_code != 200:
        logger.warning("iTunes upstream HTTP %s for %s", resp.status_code, param_sig)
        return ([], False)

    try:
        results = resp.json().get("results") or []
    except ValueError:
        logger.warning("iTunes returned invalid JSON for %s", param_sig)
        return ([], False)

    if isinstance(results, list):
        store.set_kv(kv_key, results, ttl_seconds=cache_ttl_seconds)
        return (results, True)
    return ([], False)

_SPAM_KEYWORDS = (
    "karaoke",
    "ringtone",
    "originally performed by",
    "made famous by",
    "tribute to",
    "8d audio",
    "slowed + reverb",
    "slowed and reverb",
    "sped up",
    "nightcore",
    "instrumental tribute",
)


def upscale_yt_thumbnail(url: str | None, size: int = 600) -> str:
    """Upscale YouTube Music / GoogleUserContent thumbnail URLs while preserving signed fcrop params."""
    if not url:
        return ""
    if "fcrop64=" in url:
        return url
    if _YT_THUMB_SIZE_RE.search(url):
        return _YT_THUMB_SIZE_RE.sub(f"=w{size}-h{size}-l90-rj", url)
    if _YT_SQUARE_S_RE.search(url):
        return _YT_SQUARE_S_RE.sub(f"=s{size}-c-k-c0x00ffffff-no-rj", url)
    return url


def _pick_best_thumb(thumbnails: list[dict[str, Any]] | None) -> str:
    if not thumbnails:
        return ""
    best = max(thumbnails, key=lambda t: int(t.get("width") or 0))
    return str(best.get("url") or "")


def _proxy_art(url: str) -> str:
    return f"/api/artwork?url={quote(url, safe='')}" if url else ""


def _normalize_text(val: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]+", " ", val.lower())).strip()


def is_noisy_track(title: str, artist: str, query: str) -> bool:
    """Reject karaoke/tribute/ringtone spam unless user explicitly asked for it."""
    q_l = query.lower()
    combined = f"{title} {artist}".lower()
    for kw in _SPAM_KEYWORDS:
        if kw in combined and kw not in q_l:
            return True
    return False


def artist_matches(track_artist: str, target_artist: str) -> bool:
    """Strict credit check: ensure target_artist is actually one of the track's artists."""
    target_norm = _normalize_text(target_artist)
    if not target_norm:
        return True
    track_norm = _normalize_text(track_artist)
    if target_norm == track_norm:
        return True

    # Split multi-artist credits (comma, &, feat, x) and match exact artist segment
    segments = [
        _normalize_text(seg)
        for seg in re.split(r"\s*(?:,|&|feat\.?|ft\.?|with|x)\s*", track_artist, flags=re.I)
        if seg.strip()
    ]
    if target_norm in segments:
        return True

    # Allow containment only when target artist has >= 4 chars and matches whole word boundary
    if len(target_norm) >= 4:
        pattern = rf"(?:^|\b){re.escape(target_norm)}(?:\b|$)"
        return bool(re.search(pattern, track_norm))
    return False


def normalize_ytm_song(item: dict[str, Any]) -> dict[str, Any] | None:
    vid = item.get("videoId")
    title = item.get("title")
    if not vid or not title:
        return None

    artists_list = item.get("artists") or []
    artist_names = [a.get("name", "") for a in artists_list if isinstance(a, dict) and a.get("name")]
    artist = ", ".join(artist_names) if artist_names else "Unknown Artist"
    first_artist_id = (
        artists_list[0].get("id")
        if artists_list and isinstance(artists_list[0], dict)
        else None
    )

    album_obj = item.get("album")
    album_name = album_obj.get("name") if isinstance(album_obj, dict) else "Single"
    album_id = album_obj.get("id") if isinstance(album_obj, dict) else None

    raw_thumb = _pick_best_thumb(item.get("thumbnails"))
    art_600 = upscale_yt_thumbnail(raw_thumb, 600)
    art_1200 = upscale_yt_thumbnail(raw_thumb, 1200)
    dur_sec = item.get("duration_seconds")
    duration_ms = int(float(dur_sec) * 1000) if dur_sec else 200000

    return {
        "type": "song",
        "id": f"ytm-{vid}",
        "videoId": vid,
        "title": title,
        "artist": artist,
        "artistId": first_artist_id,
        "album": album_name or "Single",
        "albumId": album_id,
        "artworkUrl": art_600,
        "artworkUrlHD": art_1200,
        "artworkUrlHiRes": art_1200,
        "artworkTemplate": build_yt_artwork_template(raw_thumb),
        "proxiedArtworkUrl": _proxy_art(art_600),
        "previewUrl": None,
        "durationMs": duration_ms,
        "genre": None,
        "releaseDate": item.get("year"),
        "explicit": bool(item.get("isExplicit", False)),
        "source": "ytmusic",
    }


def normalize_ytm_artist(item: dict[str, Any]) -> dict[str, Any] | None:
    name = item.get("artist") or item.get("title")
    browse_id = item.get("browseId")
    if not name or not browse_id:
        return None
    raw_thumb = _pick_best_thumb(item.get("thumbnails"))
    art_600 = upscale_yt_thumbnail(raw_thumb, 600)
    return {
        "type": "artist",
        "id": browse_id,
        "name": name,
        "artworkUrl": art_600,
        "artworkTemplate": build_yt_artwork_template(raw_thumb),
        "proxiedArtworkUrl": _proxy_art(art_600),
        "source": "ytmusic",
    }


def normalize_ytm_album(item: dict[str, Any]) -> dict[str, Any] | None:
    title = item.get("title")
    browse_id = item.get("browseId")
    if not title or not browse_id:
        return None
    artists_list = item.get("artists") or []
    artist_names = [a.get("name", "") for a in artists_list if isinstance(a, dict) and a.get("name")]
    artist = ", ".join(artist_names) if artist_names else "Various Artists"
    raw_thumb = _pick_best_thumb(item.get("thumbnails"))
    art_600 = upscale_yt_thumbnail(raw_thumb, 600)
    art_1200 = upscale_yt_thumbnail(raw_thumb, 1200)
    return {
        "type": "album",
        "id": browse_id,
        "title": title,
        "artist": artist,
        "artworkUrl": art_600,
        "artworkUrlHD": art_1200,
        "artworkUrlHiRes": art_1200,
        "artworkTemplate": build_yt_artwork_template(raw_thumb),
        "proxiedArtworkUrl": _proxy_art(art_600),
        "releaseDate": item.get("year"),
        "source": "ytmusic",
    }


def _dedupe_key(title: str, artist: str) -> str:
    t = re.sub(r"[^a-z0-9]+", "", clean_track_title(title).lower())
    a = re.sub(r"[^a-z0-9]+", "", clean_artist_name(artist).lower())
    return f"{a}::{t}"


def _score_song_relevance(song: dict[str, Any], query: str, matched_artist_name: str | None) -> float:
    q_norm = _normalize_text(query)
    if not q_norm:
        return 0.0
    title_norm = _normalize_text(song.get("title", ""))
    artist_norm = _normalize_text(song.get("artist", ""))
    album_norm = _normalize_text(song.get("album", ""))
    combined = f"{artist_norm} {title_norm} {album_norm}"

    score = 0.0
    if q_norm == artist_norm or artist_norm.startswith(q_norm):
        score += 90.0
    elif q_norm in artist_norm:
        score += 65.0

    if q_norm == title_norm or title_norm.startswith(q_norm):
        score += 80.0
    elif q_norm in title_norm:
        score += 55.0

    if matched_artist_name and artist_matches(song.get("artist", ""), matched_artist_name):
        score += 60.0

    # Token coverage check
    tokens = [tok for tok in q_norm.split(" ") if len(tok) >= 2]
    if tokens:
        hits = sum(1 for tok in tokens if tok in combined)
        if hits == 0:
            return -100.0
        score += (hits / len(tokens)) * 35.0

    # Slightly prefer iTunes-backed tracks with Hi-Res artwork + previews when equally relevant
    if song.get("artworkUrlHiRes"):
        score += 4.0
    return score


def _ytm_search_bundle_sync(term: str) -> dict[str, list[dict[str, Any]]]:
    yt = get_ytmusic()
    songs = yt.search(term, filter="songs", limit=25) or []
    artists = yt.search(term, filter="artists", limit=8) or []
    albums = yt.search(term, filter="albums", limit=10) or []
    if len(artists) < 3:
        general = yt.search(term, limit=12) or []
        for g in general:
            if g.get("resultType") == "artist" and g not in artists:
                artists.append(g)
    return {"songs": songs, "artists": artists, "albums": albums}


def _ytm_album_sync(browse_id: str) -> dict[str, Any]:
    yt = get_ytmusic()
    data = yt.get_album(browse_id)
    album_title = data.get("title", "Album")
    artists_list = data.get("artists") or []
    album_artist = ", ".join(a.get("name", "") for a in artists_list if isinstance(a, dict)) or "Artist"
    raw_thumb = _pick_best_thumb(data.get("thumbnails"))
    art_600 = upscale_yt_thumbnail(raw_thumb, 600)
    art_1200 = upscale_yt_thumbnail(raw_thumb, 1200)

    tracks: list[dict[str, Any]] = []
    for idx, tr in enumerate(data.get("tracks") or []):
        vid = tr.get("videoId")
        title = tr.get("title")
        if not vid or not title:
            continue
        tr_artists = tr.get("artists") or artists_list
        tr_artist_str = ", ".join(a.get("name", "") for a in tr_artists if isinstance(a, dict)) or album_artist
        dur_sec = tr.get("duration_seconds")
        tracks.append(
            {
                "type": "song",
                "id": f"ytm-{vid}",
                "videoId": vid,
                "title": title,
                "artist": tr_artist_str,
                "album": album_title,
                "albumId": browse_id,
                "artworkUrl": art_600,
                "artworkUrlHD": art_1200,
                "artworkUrlHiRes": art_1200,
                "proxiedArtworkUrl": _proxy_art(art_600),
                "previewUrl": None,
                "durationMs": int(float(dur_sec) * 1000) if dur_sec else 200000,
                "trackNumber": idx + 1,
                "explicit": bool(tr.get("isExplicit", False)),
                "source": "ytmusic",
            }
        )
    return {"title": album_title, "artist": album_artist, "artworkUrl": art_1200, "tracks": tracks}


def _ytm_artist_tracks_sync(browse_id: str, artist_name: str) -> list[dict[str, Any]]:
    yt = get_ytmusic()
    target_id = browse_id
    if not target_id.startswith("UC"):
        hits = yt.search(artist_name, filter="artists", limit=3) or []
        exact = next(
            (h for h in hits if _normalize_text(h.get("artist", "")) == _normalize_text(artist_name)),
            hits[0] if hits else None,
        )
        if not exact or not exact.get("browseId"):
            return []
        target_id = exact["browseId"]

    art = yt.get_artist(target_id)
    songs_section = art.get("songs") or {}
    playlist_id = songs_section.get("browseId")

    raw_tracks: list[dict[str, Any]] = []
    if playlist_id:
        try:
            pl = yt.get_playlist(playlist_id, limit=50)
            raw_tracks = pl.get("tracks") or []
        except Exception:
            raw_tracks = songs_section.get("results") or []
    else:
        raw_tracks = songs_section.get("results") or []

    normalized = [s for s in (normalize_ytm_song(t) for t in raw_tracks) if s]
    # Strictly keep tracks where the requested artist is credited
    return [s for s in normalized if artist_matches(s["artist"], artist_name)]


def _ytm_artist_profile_sync(
    artist_id: str,
    artist_name: str,
    avatar_hint: str | None = None,
) -> dict[str, Any]:
    yt = get_ytmusic()
    target_id = artist_id
    search_avatar = avatar_hint or ""

    if not target_id.startswith("UC"):
        hits = yt.search(artist_name, filter="artists", limit=3) or []
        exact = next(
            (h for h in hits if _normalize_text(h.get("artist", "")) == _normalize_text(artist_name)),
            hits[0] if hits else None,
        )
        if exact:
            target_id = exact.get("browseId") or target_id
            if not search_avatar:
                search_avatar = upscale_yt_thumbnail(_pick_best_thumb(exact.get("thumbnails")), 600)

    if not target_id.startswith("UC"):
        return {
            "id": artist_id,
            "name": artist_name,
            "description": None,
            "subscribers": None,
            "monthlyListeners": None,
            "bannerUrl": None,
            "proxiedBannerUrl": None,
            "avatarUrl": search_avatar,
            "proxiedAvatarUrl": _proxy_art(search_avatar) if search_avatar else None,
            "latestRelease": None,
            "albums": [],
            "singles": [],
            "tracks": [],
        }

    art = yt.get_artist(target_id)
    resolved_name = art.get("name") or artist_name
    raw_banner = _pick_best_thumb(art.get("thumbnails"))
    banner_hd = (
        raw_banner
        if (raw_banner and "fcrop64=" in raw_banner)
        else (upscale_yt_thumbnail(raw_banner, 1280) if raw_banner else "")
    )

    if not search_avatar:
        hits = yt.search(resolved_name, filter="artists", limit=2) or []
        if hits:
            search_avatar = upscale_yt_thumbnail(_pick_best_thumb(hits[0].get("thumbnails")), 600)
    avatar_url = search_avatar or upscale_yt_thumbnail(raw_banner, 600)

    # Extract albums & singles cleanly
    def normalize_release_list(section: dict[str, Any] | None, kind_label: str) -> list[dict[str, Any]]:
        results = (section or {}).get("results") or []
        out: list[dict[str, Any]] = []
        for item in results:
            bid = item.get("browseId")
            title = item.get("title")
            if not bid or not title:
                continue
            thumb = upscale_yt_thumbnail(_pick_best_thumb(item.get("thumbnails")), 600)
            thumb_hd = upscale_yt_thumbnail(_pick_best_thumb(item.get("thumbnails")), 1200)
            out.append(
                {
                    "id": bid,
                    "title": title,
                    "artist": resolved_name,
                    "year": item.get("year"),
                    "releaseType": item.get("type") or kind_label,
                    "artworkUrl": thumb,
                    "artworkUrlHD": thumb_hd,
                    "proxiedArtworkUrl": _proxy_art(thumb),
                    "source": "ytmusic",
                }
            )
        return out

    albums = normalize_release_list(art.get("albums"), "Album")
    singles = normalize_release_list(art.get("singles"), "Single")

    all_releases = singles + albums
    latest_release = (
        max(all_releases, key=lambda r: int(str(r.get("year") or "0")[:4] or 0))
        if all_releases
        else None
    )

    tracks = _ytm_artist_tracks_sync(target_id, resolved_name)

    return {
        "id": target_id,
        "name": resolved_name,
        "description": art.get("description"),
        "subscribers": art.get("subscribers"),
        "monthlyListeners": art.get("monthlyListeners"),
        "bannerUrl": banner_hd or None,
        "proxiedBannerUrl": _proxy_art(banner_hd) if banner_hd else None,
        "avatarUrl": avatar_url or None,
        "proxiedAvatarUrl": _proxy_art(avatar_url) if avatar_url else None,
        "latestRelease": latest_release,
        "albums": albums[:12],
        "singles": singles[:12],
        "tracks": tracks,
    }


async def get_artist_profile(
    http: httpx.AsyncClient,
    artist_id: str,
    artist_name: str,
    normalize_itunes_fn: Any,
    avatar_hint: str | None = None,
) -> dict[str, Any]:
    """Fetch rich artist profile (header banner, bio, latest release, albums, singles, strict tracks)."""
    loop = asyncio.get_running_loop()
    profile, strict_result = await asyncio.gather(
        loop.run_in_executor(_SEARCH_EXECUTOR, _ytm_artist_profile_sync, artist_id, artist_name, avatar_hint),
        get_strict_artist_tracks(http, artist_id, artist_name, normalize_itunes_fn, include_partial=True),
        return_exceptions=True,
    )
    prof = profile if isinstance(profile, dict) else {"id": artist_id, "name": artist_name, "partial": True}
    if isinstance(strict_result, tuple):
        s_tracks, s_partial = strict_result
        if s_tracks:
            prof["tracks"] = s_tracks
        if s_partial:
            prof["partial"] = True
    elif isinstance(strict_result, list) and strict_result:
        prof["tracks"] = strict_result
    if not prof.get("proxiedAvatarUrl"):
        fallback_art = (
            (prof.get("latestRelease") or {}).get("proxiedArtworkUrl")
            or (prof["tracks"][0].get("proxiedArtworkUrl") if prof.get("tracks") else None)
        )
        if fallback_art:
            prof["proxiedAvatarUrl"] = fallback_art
    return prof


def _ytm_recommendations_sync(
    top_artist: str | None,
    artist_id: str | None,
) -> dict[str, Any]:
    yt = get_ytmusic()
    related_artists: list[dict[str, Any]] = []
    radio_tracks: list[dict[str, Any]] = []

    target_id = artist_id if (artist_id and artist_id.startswith("UC")) else None
    if not target_id and top_artist:
        hits = yt.search(top_artist, filter="artists", limit=2) or []
        if hits:
            target_id = hits[0].get("browseId")

    if target_id:
        try:
            art = yt.get_artist(target_id)
            rel_raw = (art.get("related") or {}).get("results") or []
            for r in rel_raw[:8]:
                norm = normalize_ytm_artist(
                    {
                        "artist": r.get("title"),
                        "browseId": r.get("browseId"),
                        "thumbnails": r.get("thumbnails"),
                    }
                )
                if norm:
                    related_artists.append(norm)

            radio_id = art.get("radioId")
            if radio_id:
                wp = yt.get_watch_playlist(playlistId=radio_id, limit=25)
                for tr in wp.get("tracks") or []:
                    norm_song = normalize_ytm_song(tr)
                    if norm_song:
                        radio_tracks.append(norm_song)
        except Exception:
            pass

    return {
        "relatedArtists": related_artists,
        "radioTracks": radio_tracks,
    }


def _candidate_similarity_score(
    cand: dict[str, Any],
    recent_artist_weights: dict[str, float],
    related_artist_keys: set[str],
    seed_family: str | None,
    base_rank_bonus: float = 0.0,
) -> float:
    """Score radio/recommendation candidates for session consistency without penalizing missing YTM genres."""
    s = base_rank_bonus
    artist_norm = _normalize_text(clean_artist_name(str(cand.get("artist") or "")))
    if artist_norm in recent_artist_weights:
        s += 3.0 * recent_artist_weights[artist_norm]
    if artist_norm in related_artist_keys:
        s += 2.0

    cand_fam = family_of(cand.get("genre"))
    if cand_fam and seed_family:
        if cand_fam == seed_family:
            s += 2.2
        elif cand_fam in ADJACENT_FAMILIES.get(seed_family, set()):
            s += 0.6
        else:
            s -= 6.0
    return s


def _apply_diversity_and_continuity(
    scored_items: list[tuple[float, dict[str, Any], str]],
    limit: int,
    seed_family: str | None = None,
) -> list[dict[str, Any]]:
    """Order candidates cleanly: max 2 consecutive from same artist and prefer smooth family continuity."""
    ordered = sorted(scored_items, key=lambda x: x[0], reverse=True)
    result: list[dict[str, Any]] = []
    deferred: list[tuple[float, dict[str, Any], str]] = []
    consecutive_artist = ""
    consecutive_count = 0

    for score, item, reason in ordered:
        if score < 0:
            continue
        art_key = _normalize_text(clean_artist_name(str(item.get("artist") or "")))
        if art_key and art_key == consecutive_artist and consecutive_count >= 2:
            deferred.append((score, item, reason))
            continue
        annotated = {**item, "reason": reason}
        if not annotated.get("genre") and seed_family:
            annotated["genreFamily"] = seed_family
        else:
            annotated["genreFamily"] = family_of(annotated.get("genre")) or seed_family
        result.append(annotated)
        if art_key == consecutive_artist:
            consecutive_count += 1
        else:
            consecutive_artist = art_key
            consecutive_count = 1
        if len(result) >= limit:
            return result

    for _score, item, reason in deferred:
        if len(result) >= limit:
            break
        result.append({**item, "reason": reason})
    return result[:limit]


def _ytm_track_radio_sync(video_id: str, limit: int = 25) -> dict[str, Any]:
    yt = get_ytmusic()
    tracks: list[dict[str, Any]] = []
    related_artists: list[str] = []
    try:
        wp = yt.get_watch_playlist(videoId=video_id, radio=True, limit=limit)
        for tr in wp.get("tracks") or []:
            norm = normalize_ytm_song(tr)
            if norm and norm.get("videoId") != video_id:
                tracks.append(norm)
    except Exception as exc:
        logger.warning("ytm track radio failed for %s: %s", video_id, exc)
    return {"tracks": tracks, "relatedArtists": related_artists}


def _ytm_multi_recommendations_sync(artists: list[str], artist_id: str | None) -> dict[str, Any]:
    yt = get_ytmusic()
    related_artists: list[dict[str, Any]] = []
    radio_tracks: list[dict[str, Any]] = []
    seen_rel: set[str] = set()
    seed_artists = artists[:3]

    # Neutral curated global chart fallback when taste profile is completely empty (no "Pop Electronic" jump!)
    if not seed_artists:
        try:
            hits = yt.search("Top Global Songs", filter="songs", limit=20) or []
            for h in hits:
                norm = normalize_ytm_song(h)
                if norm:
                    radio_tracks.append(norm)
        except Exception as exc:
            logger.warning("neutral chart lookup error: %s", exc)
        return {"relatedArtists": [], "radioTracks": radio_tracks}

    for idx, artist_name in enumerate(seed_artists):
        target_id = artist_id if (idx == 0 and artist_id and artist_id.startswith("UC")) else None
        if not target_id:
            try:
                hits = yt.search(artist_name, filter="artists", limit=2) or []
                if hits:
                    target_id = hits[0].get("browseId")
            except Exception:
                target_id = None
        if not target_id:
            continue
        try:
            art = yt.get_artist(target_id)
            rel_raw = (art.get("related") or {}).get("results") or []
            for r in rel_raw[:6]:
                norm = normalize_ytm_artist(
                    {
                        "artist": r.get("title"),
                        "browseId": r.get("browseId"),
                        "thumbnails": r.get("thumbnails"),
                    }
                )
                if norm and norm["id"] not in seen_rel:
                    seen_rel.add(norm["id"])
                    related_artists.append(norm)

            radio_id = art.get("radioId")
            if radio_id:
                wp = yt.get_watch_playlist(playlistId=radio_id, limit=14 if idx == 0 else 10)
                for tr in wp.get("tracks") or []:
                    norm_song = normalize_ytm_song(tr)
                    if norm_song:
                        norm_song["_seedWeight"] = 1.0 / (idx + 1)
                        radio_tracks.append(norm_song)
        except Exception as exc:
            logger.warning("ytm artist radio error (%s): %s", artist_name, exc)

    return {"relatedArtists": related_artists[:10], "radioTracks": radio_tracks}


async def get_track_radio(
    video_id: str,
    recent_artists: list[str] | None = None,
    genre_family: str | None = None,
    exclude_ids: set[str] | None = None,
    limit: int = 20,
) -> dict[str, Any]:
    """Build session-consistent Up Next radio from YTM watch playlist + similarity/diversity scoring."""
    loop = asyncio.get_running_loop()
    raw = await loop.run_in_executor(_SEARCH_EXECUTOR, _ytm_track_radio_sync, video_id, 30)
    candidates = raw.get("tracks") or []

    recent_weights: dict[str, float] = {}
    for pos, name in enumerate(recent_artists or []):
        k = _normalize_text(clean_artist_name(name))
        if k:
            recent_weights[k] = max(recent_weights.get(k, 0.0), max(0.35, 1.0 - pos * 0.12))

    seed_fam = family_of(genre_family) or genre_family or None
    excluded = exclude_ids or set()
    scored: list[tuple[float, dict[str, Any], str]] = []
    seen_keys: set[str] = set()

    for pos, tr in enumerate(candidates):
        tid = str(tr.get("id") or "")
        vid = str(tr.get("videoId") or "")
        if tid in excluded or vid in excluded:
            continue
        if is_noisy_track(tr.get("title", ""), tr.get("artist", ""), ""):
            continue
        dk = _dedupe_key(tr.get("title", ""), tr.get("artist", ""))
        if not dk or dk in seen_keys:
            continue
        seen_keys.add(dk)

        # Preserve YTM track-radio ordering slightly while boosting session artist continuity
        rank_bonus = max(0.2, 2.5 - pos * 0.08)
        sc = _candidate_similarity_score(tr, recent_weights, set(), seed_fam, base_rank_bonus=rank_bonus)
        reason = "Similar to current session"
        art_k = _normalize_text(clean_artist_name(tr.get("artist", "")))
        if art_k in recent_weights:
            reason = f"Matches recent artist · {clean_artist_name(tr.get('artist', ''))}"
        scored.append((sc, tr, reason))

    ordered = _apply_diversity_and_continuity(scored, limit=limit, seed_family=seed_fam)
    return {"tracks": ordered, "seedVideoId": video_id, "genreFamily": seed_fam}


async def get_recommendations(
    http: httpx.AsyncClient,
    artists: list[str],
    artist_id: str | None,
    genres: list[str],
    normalize_itunes_fn: Any,
    exclude_ids: set[str] | None = None,
) -> dict[str, Any]:
    """Generate personalized radio tracks & similar artists weighted by multiple taste signals."""
    _ = (http, normalize_itunes_fn)  # Avoid iTunes artist self-search clutter (Fase B 4.1)
    primary_artist = artists[0] if artists else None
    seed_family = family_of(genres[0]) if genres else None

    loop = asyncio.get_running_loop()
    ytm_data = await loop.run_in_executor(
        _SEARCH_EXECUTOR, _ytm_multi_recommendations_sync, artists, artist_id
    )
    related_artists = ytm_data.get("relatedArtists") or []
    related_keys = {_normalize_text(a.get("name", "")) for a in related_artists if a.get("name")}
    artist_weights = {
        _normalize_text(clean_artist_name(a)): max(0.3, 1.0 - idx * 0.22)
        for idx, a in enumerate(artists[:5])
        if a
    }
    excluded = exclude_ids or set()

    scored: list[tuple[float, dict[str, Any], str]] = []
    seen_keys: set[str] = set()
    for pos, tr in enumerate(ytm_data.get("radioTracks") or []):
        tid = str(tr.get("id") or "")
        vid = str(tr.get("videoId") or "")
        if tid in excluded or vid in excluded:
            continue
        if is_noisy_track(tr.get("title", ""), tr.get("artist", ""), ""):
            continue
        dk = _dedupe_key(tr.get("title", ""), tr.get("artist", ""))
        if not dk or dk in seen_keys:
            continue
        seen_keys.add(dk)

        seed_w = float(tr.pop("_seedWeight", 1.0))
        base_bonus = max(0.2, (2.2 - pos * 0.05) * seed_w)
        sc = _candidate_similarity_score(tr, artist_weights, related_keys, seed_family, base_rank_bonus=base_bonus)
        reason = f"Inspired by {primary_artist}" if primary_artist else "Trending globally"
        scored.append((sc, tr, reason))

    merged = _apply_diversity_and_continuity(scored, limit=24, seed_family=seed_family)
    return {
        "seedArtist": primary_artist,
        "genreFamily": seed_family,
        "relatedArtists": related_artists,
        "tracks": merged,
        "partial": False,
    }


async def get_strict_artist_tracks(
    http: httpx.AsyncClient,
    artist_id: str,
    artist_name: str,
    normalize_itunes_fn: Any,
    include_partial: bool = False,
) -> list[dict[str, Any]] | tuple[list[dict[str, Any]], bool]:
    """Fetch official tracks strictly belonging to the selected artist, tracking upstream partial state (P2-4)."""

    async def fetch_itunes_artist_songs() -> tuple[list[dict[str, Any]], bool]:
        if artist_id.isdigit():
            raw_items, ok = await fetch_itunes_json(
                http,
                ITUNES_LOOKUP_URL,
                {"id": artist_id, "entity": "song", "limit": 50},
            )
        else:
            raw_items, ok = await fetch_itunes_json(
                http,
                ITUNES_SEARCH_URL,
                {
                    "term": artist_name,
                    "media": "music",
                    "entity": "song",
                    "attribute": "artistTerm",
                    "limit": 40,
                },
            )
        items = [normalize_itunes_fn(x) for x in raw_items]
        filtered = [
            s
            for s in items
            if s.get("type") == "song"
            and artist_matches(s.get("artist", ""), artist_name)
            and not is_noisy_track(s.get("title", ""), s.get("artist", ""), artist_name)
        ]
        return (filtered, ok)

    loop = asyncio.get_running_loop()
    ytm_tracks, it_tracks = await asyncio.gather(
        loop.run_in_executor(_SEARCH_EXECUTOR, _ytm_artist_tracks_sync, artist_id, artist_name),
        fetch_itunes_artist_songs(),
        return_exceptions=True,
    )

    ytm_ok = isinstance(ytm_tracks, list)
    yt_list = ytm_tracks if ytm_ok else []
    if isinstance(it_tracks, tuple):
        it_list, it_ok = it_tracks
    else:
        it_list, it_ok = [], False
    partial = not (ytm_ok and it_ok)

    it_by_key = {_dedupe_key(s["title"], s["artist"]): s for s in it_list}
    merged: list[dict[str, Any]] = []
    seen: set[str] = set()

    # Keep YTM artist playlist order (artist's top & official catalog), enriched with iTunes Hi-Res art
    for s in yt_list:
        k = _dedupe_key(s["title"], s["artist"])
        if not k or k in seen:
            continue
        seen.add(k)
        if k in it_by_key:
            it_match = it_by_key[k]
            it_match["videoId"] = s.get("videoId")
            merged.append(it_match)
        else:
            merged.append(s)

    for s in it_list:
        k = _dedupe_key(s["title"], s["artist"])
        if not k or k in seen:
            continue
        seen.add(k)
        merged.append(s)

    if include_partial:
        return (merged, partial)
    return merged


async def unified_search(
    http: httpx.AsyncClient,
    term: str,
    normalize_itunes_fn: Any,
    country: str = "US",
) -> dict[str, Any]:
    """Search iTunes + YouTube Music with strict relevance filtering, rate limiting & artist artwork fallback."""
    clean_term = term.strip()

    async def fetch_itunes(entity: str, limit: int) -> tuple[list[dict[str, Any]], bool]:
        raw_items, ok = await fetch_itunes_json(
            http,
            ITUNES_SEARCH_URL,
            {
                "term": clean_term,
                "media": "music",
                "entity": entity,
                "limit": limit,
                "country": country.upper(),
            },
        )
        return ([normalize_itunes_fn(x) for x in raw_items], ok)

    # A-1: reduce per-search iTunes calls (song + album; artists come reliably from YTM with portraits)
    loop = asyncio.get_running_loop()
    it_songs, it_albums, ytm_bundle = await asyncio.gather(
        fetch_itunes("song", 28),
        fetch_itunes("album", 10),
        loop.run_in_executor(_SEARCH_EXECUTOR, _ytm_search_bundle_sync, clean_term),
        return_exceptions=True,
    )

    songs_it, ok_songs = it_songs if isinstance(it_songs, tuple) else ([], False)
    albums_it, ok_albums = it_albums if isinstance(it_albums, tuple) else ([], False)
    partial = not (ok_songs and ok_albums)
    ytm_raw = ytm_bundle if isinstance(ytm_bundle, dict) else {"songs": [], "artists": [], "albums": []}

    # Merge artists first so we know if query targets a specific artist
    ytm_artists = [a for a in (normalize_ytm_artist(x) for x in ytm_raw.get("artists", [])) if a]
    ytm_artist_by_norm = {_normalize_text(a["name"]): a for a in ytm_artists}

    # Pre-normalize YTM songs early so artist artwork can fall back to the artist's song/album cover
    ytm_songs = [s for s in (normalize_ytm_song(x) for x in ytm_raw.get("songs", [])) if s]

    merged_artists: list[dict[str, Any]] = []
    seen_artists: set[str] = set()
    q_norm = _normalize_text(clean_term)

    for a in ytm_artists:
        name = (a.get("name") or "").strip()
        k = name.lower()
        if not k or k in seen_artists:
            continue
        a_norm = _normalize_text(name)
        q_tokens = [tok for tok in q_norm.split(" ") if len(tok) >= 2]
        if q_tokens and not any(tok in a_norm for tok in q_tokens):
            continue
        seen_artists.add(k)
        if not a.get("proxiedArtworkUrl"):
            matched_ytm = ytm_artist_by_norm.get(a_norm)
            if matched_ytm and matched_ytm.get("proxiedArtworkUrl"):
                a["artworkUrl"] = matched_ytm.get("artworkUrl")
                a["proxiedArtworkUrl"] = matched_ytm.get("proxiedArtworkUrl")
            else:
                song_art = next(
                    (s for s in (ytm_songs + songs_it) if artist_matches(s.get("artist", ""), name) and s.get("proxiedArtworkUrl")),
                    None,
                )
                if song_art:
                    a["artworkUrl"] = song_art.get("artworkUrl")
                    a["proxiedArtworkUrl"] = song_art.get("proxiedArtworkUrl")
        merged_artists.append(a)

    merged_artists.sort(
        key=lambda a: (
            0 if _normalize_text(a["name"]) == q_norm else 1 if _normalize_text(a["name"]).startswith(q_norm) else 2
        )
    )

    strong_artist_name = (
        merged_artists[0]["name"]
        if merged_artists and (
            _normalize_text(merged_artists[0]["name"]) == q_norm
            or _normalize_text(merged_artists[0]["name"]).startswith(q_norm)
        )
        else None
    )

    # Merge, filter spam, and rank songs by strict relevance
    ytm_by_key: dict[str, dict[str, Any]] = {}
    for s in ytm_songs:
        ytm_by_key.setdefault(_dedupe_key(s["title"], s["artist"]), s)

    candidates: list[tuple[float, dict[str, Any]]] = []
    seen_keys: set[str] = set()

    for s in songs_it + ytm_songs:
        title = s.get("title", "")
        artist = s.get("artist", "")
        if is_noisy_track(title, artist, clean_term):
            continue
        key = _dedupe_key(title, artist)
        if not key or key in seen_keys:
            continue
        seen_keys.add(key)
        if not s.get("videoId") and key in ytm_by_key:
            s["videoId"] = ytm_by_key[key].get("videoId")
        rel = _score_song_relevance(s, clean_term, strong_artist_name)
        if rel < 0:
            continue
        candidates.append((rel, s))

    candidates.sort(key=lambda pair: pair[0], reverse=True)
    merged_songs = [pair[1] for pair in candidates]

    # Merge & filter albums
    ytm_albums = [al for al in (normalize_ytm_album(x) for x in ytm_raw.get("albums", [])) if al]
    merged_albums: list[dict[str, Any]] = []
    seen_albums: set[str] = set()

    for al in albums_it + ytm_albums:
        al_norm = _normalize_text(f"{al.get('title', '')} {al.get('artist', '')}")
        q_tokens = [tok for tok in q_norm.split(" ") if len(tok) >= 2]
        if q_tokens and not any(tok in al_norm for tok in q_tokens):
            continue
        k = _dedupe_key(al.get("title", ""), al.get("artist", ""))
        if not k or k in seen_albums:
            continue
        seen_albums.add(k)
        merged_albums.append(al)

    top_result: dict[str, Any] | None = None
    if strong_artist_name and merged_artists:
        top_result = {"kind": "artist", "item": merged_artists[0]}
    elif merged_songs:
        top_result = {"kind": "song", "item": merged_songs[0]}

    return {
        "topResult": top_result,
        "artists": merged_artists[:10],
        "albums": merged_albums[:12],
        "songs": merged_songs[:45],
        "partial": partial,
    }
