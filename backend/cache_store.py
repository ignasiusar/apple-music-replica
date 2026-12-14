"""Thread-safe persistent SQLite store for videoId mappings, extract cache, iTunes cache, play history, and device auth."""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from lyrics_service import clean_artist_name, clean_track_title

_DB_LOCK = threading.Lock()
_STORE_INSTANCE: "PersistentCacheStore | None" = None

VID_MAP_TTL_SECONDS = 30.0 * 86400.0
PAIR_CODE_TTL_SECONDS = 600.0
HISTORY_MAX_ROWS = 5000


def normalize_track_cache_key(
    artist: str,
    title: str,
    duration_sec: float | None = None,
) -> str:
    """Produce a duration-independent cross-source track key (P2-2: avoids 5s bucket boundary misses)."""
    _ = duration_sec  # Duration is checked separately via abs(diff) <= 5s on lookup
    clean_t = re.sub(r"[^a-z0-9]+", "", clean_track_title(title).lower())
    clean_a = re.sub(r"[^a-z0-9]+", "", clean_artist_name(artist).lower())
    return f"{clean_a}::{clean_t}"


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
        self._writes_since_prune = 0
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._init_schema()

    def _init_schema(self) -> None:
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
            CREATE TABLE IF NOT EXISTS extract_cache (
                video_id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                expires_at REAL NOT NULL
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
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS history (
                id TEXT PRIMARY KEY,
                track_id TEXT NOT NULL,
                video_id TEXT,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT,
                genre TEXT,
                artwork_url TEXT,
                proxied_artwork_url TEXT,
                duration_ms INTEGER,
                started_at INTEGER NOT NULL,
                listened_ms INTEGER NOT NULL,
                completed INTEGER NOT NULL DEFAULT 0,
                skipped_early INTEGER NOT NULL DEFAULT 0,
                source TEXT,
                device TEXT
            )
            """
        )
        self._conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_history_started ON history(started_at DESC)"
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS devices (
                device_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                token_hash TEXT UNIQUE NOT NULL,
                created_at REAL NOT NULL,
                last_seen_at REAL NOT NULL
            )
            """
        )
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS pair_codes (
                device_code TEXT PRIMARY KEY,
                user_code TEXT UNIQUE NOT NULL,
                device_name TEXT NOT NULL,
                status TEXT NOT NULL,
                raw_token TEXT,
                device_id TEXT,
                created_at REAL NOT NULL,
                expires_at REAL NOT NULL
            )
            """
        )
        self._conn.commit()

    def _maybe_prune_locked(self) -> None:
        self._writes_since_prune += 1
        if self._writes_since_prune < 25:
            return
        self._writes_since_prune = 0
        now = time.time()
        self._conn.execute("DELETE FROM kv_cache WHERE expires_at > 0 AND expires_at < ?", (now,))
        self._conn.execute("DELETE FROM extract_cache WHERE expires_at > 0 AND expires_at < ?", (now,))
        self._conn.execute("DELETE FROM pair_codes WHERE expires_at < ?", (now,))

    def get_video_id(
        self,
        norm_key: str,
        requested_duration_sec: float | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT video_id, duration, matched_title, channel, updated_at FROM vid_map WHERE norm_key = ?",
                (norm_key,),
            ).fetchone()
            if not row:
                return None
            video_id, cached_dur, matched_title, channel, updated_at = row
            if time.time() - float(updated_at or 0) > VID_MAP_TTL_SECONDS:
                self._conn.execute("DELETE FROM vid_map WHERE norm_key = ?", (norm_key,))
                self._conn.commit()
                return None
        if (
            requested_duration_sec
            and requested_duration_sec > 10
            and cached_dur
            and float(cached_dur) > 10
            and abs(float(cached_dur) - float(requested_duration_sec)) > 5.0
        ):
            return None
        return {
            "videoId": video_id,
            "duration": cached_dur,
            "matchedTitle": matched_title,
            "channel": channel,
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
            self._maybe_prune_locked()
            self._conn.commit()

    def delete_video_id(self, norm_key: str | None = None, video_id: str | None = None) -> None:
        with self._lock:
            if norm_key:
                self._conn.execute("DELETE FROM vid_map WHERE norm_key = ?", (norm_key,))
            if video_id:
                self._conn.execute("DELETE FROM vid_map WHERE video_id = ?", (video_id,))
                self._conn.execute("DELETE FROM extract_cache WHERE video_id = ?", (video_id,))
            self._conn.commit()

    def get_extract_cache(self, video_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload, expires_at FROM extract_cache WHERE video_id = ?",
                (video_id,),
            ).fetchone()
            if not row:
                return None
            payload_raw, expires_at = row
            if time.time() > float(expires_at):
                self._conn.execute("DELETE FROM extract_cache WHERE video_id = ?", (video_id,))
                self._conn.commit()
                return None
        try:
            data = json.loads(payload_raw)
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None

    def put_extract_cache(
        self,
        video_id: str,
        payload: dict[str, Any],
        expires_at: float,
    ) -> None:
        if not video_id or expires_at <= time.time():
            return
        serialized = json.dumps(payload, ensure_ascii=False)
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO extract_cache (video_id, payload, expires_at) VALUES (?, ?, ?)",
                (video_id, serialized, expires_at),
            )
            self._maybe_prune_locked()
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
            self._maybe_prune_locked()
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

    # --- Synced Playback History (Fase A-3) ---

    def upsert_history_batch(self, items: list[dict[str, Any]]) -> int:
        if not items:
            return 0
        with self._lock:
            for item in items:
                self._conn.execute(
                    """
                    INSERT OR REPLACE INTO history (
                        id, track_id, video_id, title, artist, album, genre,
                        artwork_url, proxied_artwork_url, duration_ms,
                        started_at, listened_ms, completed, skipped_early, source, device
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(item["id"]),
                        str(item["trackId"]),
                        item.get("videoId"),
                        str(item.get("title") or "Untitled"),
                        str(item.get("artist") or "Unknown Artist"),
                        item.get("album"),
                        item.get("genre"),
                        item.get("artworkUrl"),
                        item.get("proxiedArtworkUrl"),
                        int(item.get("durationMs") or 0),
                        int(item["startedAt"]),
                        int(item.get("listenedMs") or 0),
                        1 if item.get("completed") else 0,
                        1 if item.get("skippedEarly") else 0,
                        item.get("source") or "queue",
                        item.get("device") or "web",
                    ),
                )
            # Keep bounded history size
            self._conn.execute(
                """
                DELETE FROM history WHERE id NOT IN (
                    SELECT id FROM history ORDER BY started_at DESC LIMIT ?
                )
                """,
                (HISTORY_MAX_ROWS,),
            )
            self._conn.commit()
        return len(items)

    def get_history(self, limit: int = 50, before: int | None = None) -> list[dict[str, Any]]:
        safe_limit = max(1, min(200, int(limit)))
        with self._lock:
            if before is not None:
                rows = self._conn.execute(
                    """
                    SELECT id, track_id, video_id, title, artist, album, genre,
                           artwork_url, proxied_artwork_url, duration_ms,
                           started_at, listened_ms, completed, skipped_early, source, device
                    FROM history
                    WHERE started_at < ?
                    ORDER BY started_at DESC
                    LIMIT ?
                    """,
                    (int(before), safe_limit),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT id, track_id, video_id, title, artist, album, genre,
                           artwork_url, proxied_artwork_url, duration_ms,
                           started_at, listened_ms, completed, skipped_early, source, device
                    FROM history
                    ORDER BY started_at DESC
                    LIMIT ?
                    """,
                    (safe_limit,),
                ).fetchall()

        return [
            {
                "id": r[0],
                "trackId": r[1],
                "videoId": r[2],
                "title": r[3],
                "artist": r[4],
                "album": r[5] or "Single",
                "genre": r[6],
                "artworkUrl": r[7] or "",
                "proxiedArtworkUrl": r[8] or "",
                "durationMs": r[9] or 200000,
                "startedAt": r[10],
                "listenedMs": r[11],
                "completed": bool(r[12]),
                "skippedEarly": bool(r[13]),
                "source": r[14] or "queue",
                "device": r[15] or "web",
            }
            for r in rows
        ]

    def delete_history(self, item_id: str | None = None) -> int:
        with self._lock:
            if item_id:
                cur = self._conn.execute("DELETE FROM history WHERE id = ?", (item_id,))
            else:
                cur = self._conn.execute("DELETE FROM history")
            deleted = cur.rowcount
            self._conn.commit()
        return max(0, int(deleted))

    # --- TV / Device Pairing & Bearer Auth (Fase E / Section 8) ---

    @staticmethod
    def _hash_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

    def create_pair_code(self, device_name: str = "Android TV") -> dict[str, Any]:
        device_code = secrets.token_urlsafe(24)
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        user_code = "".join(secrets.choice(alphabet) for _ in range(6))
        now = time.time()
        expires_at = now + PAIR_CODE_TTL_SECONDS
        with self._lock:
            self._conn.execute("DELETE FROM pair_codes WHERE expires_at < ?", (now,))
            self._conn.execute(
                """
                INSERT INTO pair_codes (device_code, user_code, device_name, status, created_at, expires_at)
                VALUES (?, ?, ?, 'pending', ?, ?)
                """,
                (device_code, user_code, device_name[:80], now, expires_at),
            )
            self._conn.commit()
        return {
            "deviceCode": device_code,
            "userCode": user_code,
            "expiresIn": int(PAIR_CODE_TTL_SECONDS),
        }

    def approve_pair_code(self, user_code: str, custom_name: str | None = None) -> dict[str, Any] | None:
        clean_code = re.sub(r"[^A-Za-z0-9]", "", user_code).upper()
        if not clean_code:
            return None
        now = time.time()
        with self._lock:
            row = self._conn.execute(
                "SELECT device_code, device_name, status, expires_at FROM pair_codes WHERE user_code = ?",
                (clean_code,),
            ).fetchone()
            if not row or now > float(row[3]):
                return None
            device_code, dev_name, status, _ = row
            if status == "approved":
                return None
            device_id = str(uuid.uuid4())
            final_name = (custom_name or dev_name or "Android TV").strip()[:80]
            raw_token = secrets.token_urlsafe(32)
            token_hash = self._hash_token(raw_token)
            self._conn.execute(
                """
                INSERT INTO devices (device_id, name, token_hash, created_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (device_id, final_name, token_hash, now, now),
            )
            self._conn.execute(
                """
                UPDATE pair_codes
                SET status = 'approved', raw_token = ?, device_id = ?
                WHERE device_code = ?
                """,
                (raw_token, device_id, device_code),
            )
            self._conn.commit()
        return {"deviceId": device_id, "name": final_name, "approved": True}

    def poll_pair_code(self, device_code: str) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            row = self._conn.execute(
                "SELECT status, raw_token, device_id, expires_at FROM pair_codes WHERE device_code = ?",
                (device_code,),
            ).fetchone()
            if not row:
                return {"status": "expired"}
            status, raw_token, device_id, expires_at = row
            if now > float(expires_at):
                self._conn.execute("DELETE FROM pair_codes WHERE device_code = ?", (device_code,))
                self._conn.commit()
                return {"status": "expired"}
            if status == "approved" and raw_token:
                # Deliver token once and purge plaintext raw_token from pair_codes
                self._conn.execute("DELETE FROM pair_codes WHERE device_code = ?", (device_code,))
                self._conn.commit()
                return {"status": "approved", "token": raw_token, "deviceId": device_id}
        return {"status": "pending"}

    def verify_device_token(self, raw_token: str) -> str | None:
        if not raw_token:
            return None
        token_hash = self._hash_token(raw_token)
        now = time.time()
        with self._lock:
            row = self._conn.execute(
                "SELECT device_id FROM devices WHERE token_hash = ?",
                (token_hash,),
            ).fetchone()
            if not row:
                return None
            device_id = str(row[0])
            self._conn.execute(
                "UPDATE devices SET last_seen_at = ? WHERE device_id = ?",
                (now, device_id),
            )
            self._conn.commit()
            return device_id

    def list_devices(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT device_id, name, created_at, last_seen_at FROM devices ORDER BY created_at DESC"
            ).fetchall()
        return [
            {
                "deviceId": r[0],
                "name": r[1],
                "createdAt": r[2],
                "lastSeenAt": r[3],
            }
            for r in rows
        ]

    def revoke_device(self, device_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM devices WHERE device_id = ?", (device_id,))
            self._conn.commit()
            return cur.rowcount > 0


def get_cache_store() -> PersistentCacheStore:
    global _STORE_INSTANCE
    with _DB_LOCK:
        if _STORE_INSTANCE is None:
            _STORE_INSTANCE = PersistentCacheStore()
        return _STORE_INSTANCE
