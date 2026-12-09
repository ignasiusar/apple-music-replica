"""Automated unit and API tests for the FastAPI metadata/artwork/lyrics proxy."""

from __future__ import annotations

import base64
import importlib.util
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import stream_resolver
from cache_store import PersistentCacheStore, normalize_track_cache_key
from lyrics_service import clean_artist_name, clean_track_title, ytmusic_lines_to_lrc
from main import (
    app,
    is_allowed_artwork_url,
    is_allowed_preview_url,
    normalize_itunes_item,
    pick_best_lyric_match,
    upscale_artwork,
)
from search_service import (
    ItunesRateLimiter,
    artist_matches,
    fetch_itunes_json,
    is_noisy_track,
    normalize_ytm_artist,
    normalize_ytm_song,
    upscale_yt_thumbnail,
)
from stream_resolver import (
    build_ytdlp_base_opts,
    extract_audio_tiers,
    pick_best_entry,
    sign_stream_token,
    verify_stream_token,
)


def test_upscale_artwork_replaces_square_dimensions() -> None:
    src = "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/aa/bb/cc/source/100x100bb.jpg"
    assert upscale_artwork(src, 600).endswith("/600x600bb.jpg")
    assert upscale_artwork(src, 3000).endswith("/3000x3000bb.jpg")


def test_is_allowed_artwork_url_blocks_ssrf() -> None:
    assert is_allowed_artwork_url("https://is1-ssl.mzstatic.com/image/thumb/a.jpg")
    assert is_allowed_artwork_url("https://mzstatic.com/image/a.jpg")
    assert not is_allowed_artwork_url("http://is1-ssl.mzstatic.com/image/a.jpg")
    assert not is_allowed_artwork_url("https://169.254.169.254/latest/meta-data")
    assert not is_allowed_artwork_url("https://evil.com/mzstatic.com.jpg")


def test_normalize_itunes_song_produces_proxied_and_hires_urls() -> None:
    raw = {
        "wrapperType": "track",
        "kind": "song",
        "trackId": 12345,
        "trackName": "Blinding Lights",
        "artistName": "The Weeknd",
        "artistId": 479756766,
        "collectionName": "After Hours",
        "collectionId": 1499378108,
        "artworkUrl100": "https://is1-ssl.mzstatic.com/image/thumb/source/100x100bb.jpg",
        "previewUrl": "https://audio-ssl.itunes.apple.com/preview.m4a",
        "trackTimeMillis": 200040,
        "primaryGenreName": "R&B/Soul",
        "trackExplicitness": "notExplicit",
    }
    item = normalize_itunes_item(raw)
    assert item["id"] == "12345"
    assert item["artworkUrl"].endswith("600x600bb.jpg")
    assert item["artworkUrlHiRes"].endswith("1200x1200bb.jpg")
    assert item["proxiedArtworkUrl"].startswith("/api/artwork?url=")
    assert item["durationMs"] == 200040


def test_pick_best_lyric_match_prefers_synced_and_closest_duration() -> None:
    candidates = [
        {"id": 1, "plainLyrics": "Only plain", "duration": 200},
        {"id": 2, "syncedLyrics": "[00:10.00] Synced far", "duration": 250},
        {"id": 3, "syncedLyrics": "[00:10.00] Synced close", "duration": 201},
    ]
    best = pick_best_lyric_match(candidates, 200.0)
    assert best is not None
    assert best["id"] == 3


def test_health_and_artwork_validation_endpoints() -> None:
    assert is_allowed_preview_url("https://audio-ssl.itunes.apple.com/itunes-assets/test.m4a")
    assert not is_allowed_preview_url("https://evil.com/test.m4a")

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"
        assert "ytdlpCookiesConfigured" in health.json()

        bad_art = client.get("/api/artwork", params={"url": "https://example.com/cover.jpg"})
        assert bad_art.status_code == 400

        bad_preview = client.get("/api/preview", params={"url": "https://example.com/audio.m4a"})
        assert bad_preview.status_code == 400


def test_itunes_search_endpoint_with_mocked_upstream() -> None:
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.raise_for_status = MagicMock()
    mock_resp.json.return_value = {
        "resultCount": 1,
        "results": [
            {
                "wrapperType": "track",
                "kind": "song",
                "trackId": 999,
                "trackName": "Starboy",
                "artistName": "The Weeknd",
                "collectionName": "Starboy",
                "artworkUrl100": "https://is2-ssl.mzstatic.com/image/thumb/100x100bb.jpg",
                "trackTimeMillis": 230000,
            }
        ],
    }

    with TestClient(app) as client:
        app.state.http.get = AsyncMock(return_value=mock_resp)
        res = client.get("/api/itunes/search", params={"term": "Starboy"})
        assert res.status_code == 200
        data = res.json()
        assert data["resultCount"] == 1
        assert data["results"][0]["title"] == "Starboy"


def test_stream_resolver_prefers_topic_and_extracts_3_adaptive_tiers() -> None:
    entries = [
        {"id": "mv1", "title": "Blinding Lights (Official Music Video)", "channel": "TheWeekndVEVO", "duration": 265},
        {"id": "tp1", "title": "Blinding Lights", "channel": "The Weeknd - Topic", "duration": 200},
    ]
    best = pick_best_entry(entries, "Blinding Lights", "The Weeknd", 200.0)
    assert best is not None
    assert best["id"] == "tp1"

    formats = [
        {"format_id": "18", "ext": "mp4", "acodec": "mp4a", "vcodec": "avc1", "abr": 96, "url": "https://v.example/18"},
        {"format_id": "249", "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": 52, "url": "https://a.example/249"},
        {"format_id": "140", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 128, "url": "https://a.example/140"},
        {"format_id": "251", "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": 160, "url": "https://a.example/251"},
    ]
    tiers = extract_audio_tiers(formats)
    assert tiers["high"]["itag"] == "251"
    assert tiers["medium"]["itag"] == "140"
    assert tiers["saver"]["itag"] == "249"


def test_stream_audio_rejects_invalid_token() -> None:
    with TestClient(app) as client:
        res = client.get("/api/stream/audio", params={"token": "invalid_token_123"})
        assert res.status_code == 404


def test_lyrics_title_cleanup_and_ytmusic_lrc_conversion() -> None:
    assert clean_track_title("Blinding Lights (feat. ROSALÍA) [Deluxe]") == "Blinding Lights"
    assert clean_track_title("Starboy - Radio Edit") == "Starboy"
    assert clean_artist_name("The Weeknd & Ariana Grande") == "The Weeknd"

    lrc = ytmusic_lines_to_lrc(
        [
            {"text": "I've been tryna call", "start_time": 13500},
            {"text": "I've been on my own for long enough", "start_time": 16250},
        ]
    )
    assert "[00:13.50] I've been tryna call" in lrc
    assert "[00:16.25] I've been on my own for long enough" in lrc


def test_search_service_normalizers_and_artwork_allowlist() -> None:
    assert is_allowed_artwork_url("https://lh3.googleusercontent.com/abc=w600-h600-l90-rj")
    assert is_allowed_artwork_url("https://yt3.googleusercontent.com/xyz=w544-h544-l90-rj")
    assert upscale_yt_thumbnail("https://lh3.googleusercontent.com/abc=w120-h120-p-l90-rj", 600).endswith(
        "=w600-h600-l90-rj"
    )

    song = normalize_ytm_song(
        {
            "videoId": "J7p4bzqLvCw",
            "title": "Blinding Lights",
            "artists": [{"name": "The Weeknd", "id": "UClYV6"}],
            "album": {"name": "After Hours", "id": "MPREb_123"},
            "duration_seconds": 200,
            "thumbnails": [{"url": "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj", "width": 120}],
        }
    )
    assert song is not None
    assert song["videoId"] == "J7p4bzqLvCw"
    assert song["durationMs"] == 200000

    artist = normalize_ytm_artist(
        {
            "artist": "The Weeknd",
            "browseId": "UClYV6hHlupm_S_ObS1W-DYw",
            "thumbnails": [{"url": "https://lh3.googleusercontent.com/art=w120-h120-p-l90-rj", "width": 120}],
        }
    )
    assert artist is not None
    assert artist["name"] == "The Weeknd"
    assert artist["proxiedArtworkUrl"].startswith("/api/artwork?url=")

    assert artist_matches("Bernadya", "Bernadya")
    assert artist_matches("The Weeknd & Ariana Grande", "The Weeknd")
    assert not artist_matches("Random Cover Band", "Bernadya")
    assert is_noisy_track("Blinding Lights (Karaoke Version)", "ProSound", "Blinding Lights")
    assert not is_noisy_track("Blinding Lights", "The Weeknd", "Blinding Lights")


def test_artist_profile_endpoint_handles_non_uc_fallback() -> None:
    with TestClient(app) as client:
        res = client.get("/api/artist/profile", params={"artist_id": "UCUn9Xjvg8fwqpa58-_XO6zw", "artist_name": "Bernadya"})
        assert res.status_code == 200
        data = res.json()
        assert data["name"] == "Bernadya"
        assert "tracks" in data
        assert "albums" in data


def test_ytdlp_cookie_b64_and_base_opts(monkeypatch: pytest.MonkeyPatch) -> None:
    sample_cookies = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST\t123\n"
    encoded = base64.b64encode(sample_cookies.encode("utf-8")).decode("ascii")
    monkeypatch.setenv("YTDLP_COOKIES_B64", encoded)
    monkeypatch.delenv("YTDLP_COOKIES_FILE", raising=False)
    stream_resolver._COOKIEFILE_INITIALIZED = False
    stream_resolver._CACHED_COOKIEFILE = None

    opts = build_ytdlp_base_opts()
    assert opts["skip_download"] is True
    if importlib.util.find_spec("yt_dlp_ejs") is None:
        assert "ejs:github" in opts["remote_components"]
    else:
        assert "remote_components" not in opts
    assert "extractor_args" not in opts
    assert "cookiefile" in opts
    cookie_path = Path(opts["cookiefile"])
    assert cookie_path.is_file()
    assert "TEST\t123" in cookie_path.read_text(encoding="utf-8")
    cookie_path.unlink(missing_ok=True)
    stream_resolver._COOKIEFILE_INITIALIZED = False
    stream_resolver._CACHED_COOKIEFILE = None


def test_persistent_cache_store_and_normalized_keys(tmp_path: Path) -> None:
    k1 = normalize_track_cache_key("The Weeknd & Ariana Grande", "Save Your Tears (feat. Ariana Grande) [Remastered]", 191.2)
    k2 = normalize_track_cache_key("The Weeknd", "Save Your Tears", 190.4)
    assert k1 == k2

    store = PersistentCacheStore(tmp_path / "test_cache.db")
    store.put_video_id(k1, "vid123", 191.0, "Save Your Tears", "The Weeknd - Topic")
    hit = store.get_video_id(k1)
    assert hit is not None
    assert hit["videoId"] == "vid123"

    store.set_kv("sample", {"ok": True}, ttl_seconds=60.0)
    assert store.get_kv("sample") == {"ok": True}


def test_stateless_hmac_stream_token_sign_verify_and_expiry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STREAM_TOKEN_SECRET", "unit-test-secret-key")
    tok = sign_stream_token("https://audio.example/stream.webm", "audio/webm", ttl_seconds=120.0)
    assert verify_stream_token(tok) == ("https://audio.example/stream.webm", "audio/webm")

    # Tampered signature must be rejected
    body, _, _ = tok.rpartition(".")
    assert verify_stream_token(f"{body}.00000000000000000000000000000000") is None

    # Expired token must be rejected
    expired_tok = sign_stream_token("https://audio.example/stream.webm", "audio/webm", ttl_seconds=-10.0)
    assert verify_stream_token(expired_tok) is None


def test_artist_thumbnail_upscale_and_static_category_art() -> None:
    avatar = "https://yt3.googleusercontent.com/abc=s176-c-k-c0x00ffffff-no-rj"
    assert "=s600-" in upscale_yt_thumbnail(avatar, 600)

    banner = "https://lh3.googleusercontent.com/xyz=w2560-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj"
    assert upscale_yt_thumbnail(banner, 1280) == banner

    with TestClient(app) as client:
        res = client.get("/api/category-art")
        assert res.status_code == 200
        arts = res.json()
        assert len(arts) == 19
        assert "indonesian" in arts


def test_itunes_rate_limiter_handles_403_cooldown(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio
    import cache_store

    isolated_store = PersistentCacheStore(tmp_path / "limiter_test.db")
    monkeypatch.setattr(cache_store, "_STORE_INSTANCE", isolated_store)

    mock_403 = MagicMock()
    mock_403.status_code = 403
    mock_http = MagicMock()
    mock_http.get = AsyncMock(return_value=mock_403)

    limiter = ItunesRateLimiter(per_min=60, cooldown_seconds=30.0)

    async def run_check() -> None:
        items, ok = await fetch_itunes_json(
            mock_http,
            "https://itunes.apple.com/search",
            {"term": "RateLimitProbeUnique", "entity": "song"},
            limiter=limiter,
        )
        assert items == []
        assert ok is False
        assert mock_http.get.await_count == 1

        # Second call inside cooldown returns immediately without hitting upstream
        items2, ok2 = await fetch_itunes_json(
            mock_http,
            "https://itunes.apple.com/search",
            {"term": "RateLimitProbeUnique2", "entity": "song"},
            limiter=limiter,
        )
        assert items2 == []
        assert ok2 is False
        assert mock_http.get.await_count == 1

    asyncio.run(run_check())


def test_itunes_token_bucket_limits_bursts() -> None:
    import asyncio

    limiter = ItunesRateLimiter(per_min=60, capacity=1)

    async def run_check() -> None:
        assert await limiter.acquire(max_wait=0)
        # Capacity is one, so a second immediate request cannot consume a token.
        assert not await limiter.acquire(max_wait=0)

    asyncio.run(run_check())


def test_itunes_token_bucket_cooldown_blocks_requests() -> None:
    import asyncio

    limiter = ItunesRateLimiter(per_min=60, cooldown_seconds=30.0)
    limiter.hit_rate_limit()

    async def run_check() -> None:
        assert not await limiter.acquire(max_wait=0.1)

    asyncio.run(run_check())
