"""Thread-safe persistent SQLite store for track->videoId mappings, iTunes metadata cache, and HMAC secret."""

from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from lyrics_service import clean_artist_name, clean_track_title

_DB_LOCK = threading.Lock()
_STORE_INSTANCE: "PersistentCacheStore | None" = None


def normalize_track_cache_key(
    artist: str,
    title: str,
    duration_sec: float | None = None,
) -> str:
    """Produce a stable cross-source deduplication key (handles iTunes vs YouTube title differences)."""
    clean_t = re.sub(r"[^a-z0-9]+", "", clean_track_title(title).lower())
    clean_a = re.sub(r"[^a-z0-9]+", "", clean_artist_name(artist).lower())
    dur_bucket = int(round(float(duration_sec) / 5.0) * 5) if duration_sec and duration_sec > 0 else 0
    return f"{clean_a}::{clean_t}::{dur_bucket}"


def _resolve_db_path() -> Path:
    explicit = os.getenv("APPMUS_DB_PATH", "").strip()
    if explicit:
        path = Path(explicit)
        path.parent.mkdir(parents=True, exist_ok=True)
        return path

    data_dir = Path("/data")
    if data_dir.is_dir() and os.access(data_dir, os.W_OK):
        return data_dir / "appmus_cache.db"

    return Path(tempfile.gettempdir()) / "appmus_cache.db"


class PersistentCacheStore:
    """Lightweight SQLite persistence shared across FastAPI + StreamResolverService."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or _resolve_db_path()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS vid_map (
                norm_key TEXT PRIMARY KEY,
                video_id TEXT NOT NULL,
                duration REAL,
                matched_title TEXT,
                channel TEXT,
                updated_at REAL NOT NULL
            )
            """
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS kv_cache (
                key TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                expires_at REAL NOT NULL
            )
            """
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_secrets (
                name TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        self._conn.commit()

    def get_video_id(self, norm_key: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT video_id, duration, matched_title, channel FROM vid_map WHERE norm_key = ?",
                (norm_key,),
            ).fetchone()
        if not row:
            return None
        return {
            "videoId": row[0],
            "duration": row[1],
            "matchedTitle": row[2],
            "channel": row[3],
        }

    def put_video_id(
        self,
        norm_key: str,
        video_id: str,
        duration: float | None = None,
        matched_title: str | None = None,
        channel: str | None = None,
    ) -> None:
        if not norm_key or not video_id:
            return
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO vid_map (norm_key, video_id, duration, matched_title, channel, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (norm_key, video_id, duration, matched_title, channel, time.time()),
            )
            self._conn.commit()

    def get_kv(self, key: str) -> Any | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload, expires_at FROM kv_cache WHERE key = ?",
                (key,),
            ).fetchone()
        if not row:
            return None
        payload_raw, expires_at = row
        if expires_at > 0 and time.time() > expires_at:
            with self._lock:
                self._conn.execute("DELETE FROM kv_cache WHERE key = ?", (key,))
                self._conn.commit()
            return None
        try:
            return json.loads(payload_raw)
        except json.JSONDecodeError:
            return None

    def set_kv(self, key: str, value: Any, ttl_seconds: float = 86400.0 * 7) -> None:
        expires_at = time.time() + ttl_seconds if ttl_seconds > 0 else 0.0
        serialized = json.dumps(value, ensure_ascii=False)
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO kv_cache (key, payload, expires_at) VALUES (?, ?, ?)",
                (key, serialized, expires_at),
            )
            self._conn.commit()

    def get_or_create_hmac_secret(self) -> bytes:
        env_secret = os.getenv("STREAM_TOKEN_SECRET", "").strip()
        if env_secret:
            return env_secret.encode("utf-8")
        with self._lock:
            row = self._conn.execute(
                "SELECT value FROM app_secrets WHERE name = 'stream_hmac_secret'"
            ).fetchone()
            if row and row[0]:
                return str(row[0]).encode("utf-8")
            generated = secrets.token_hex(32)
            self._conn.execute(
                "INSERT OR REPLACE INTO app_secrets (name, value) VALUES ('stream_hmac_secret', ?)",
                (generated,),
            )
            self._conn.commit()
            return generated.encode("utf-8")


def get_cache_store() -> PersistentCacheStore:
    global _STORE_INSTANCE
    with _DB_LOCK:
        if _STORE_INSTANCE is None:
            _STORE_INSTANCE = PersistentCacheStore()
        return _STORE_INSTANCE
