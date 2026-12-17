from __future__ import annotations

import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Optional

from .models import (
    ChunkMode,
    ChunkRecord,
    ChunkSizeMode,
    ChunkStatus,
    DownloadJob,
    DownloadProfile,
    DownloadStatus,
    DuplicateAction,
    QueuePriority,
)


class LocalStateStore:
    """
    SQLite-backed atomic metadata store for local download jobs, queue state,
    per-chunk progress, and file organization history across restarts.
    """

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = str(db_path)
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA foreign_keys=ON;")
        self._init_schema()

    def _ensure_column(self, table: str, column: str, definition: str) -> None:
        cols = {r[1] for r in self._conn.execute(f"PRAGMA table_info({table})").fetchall()}
        if column not in cols:
            self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")

    def _init_schema(self) -> None:
        with self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS local_jobs (
                    id TEXT PRIMARY KEY,
                    url TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    destination_dir TEXT NOT NULL,
                    profile TEXT NOT NULL,
                    status TEXT NOT NULL,
                    chunk_mode TEXT NOT NULL DEFAULT 'automatic',
                    requested_chunks INTEGER NOT NULL DEFAULT 8,
                    effective_chunks INTEGER NOT NULL DEFAULT 8,
                    chunk_size_mode TEXT NOT NULL DEFAULT 'automatic',
                    manual_chunk_size_kb INTEGER NOT NULL DEFAULT 1024,
                    max_retries INTEGER NOT NULL DEFAULT 5,
                    connection_timeout_seconds INTEGER NOT NULL DEFAULT 15,
                    auto_adjust_connections INTEGER NOT NULL DEFAULT 1,
                    constraint_notice TEXT,
                    total_bytes INTEGER,
                    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
                    supports_ranges INTEGER NOT NULL DEFAULT 0,
                    etag TEXT,
                    last_modified TEXT,
                    content_type TEXT,
                    expected_sha256 TEXT,
                    actual_sha256 TEXT,
                    verification_status TEXT NOT NULL DEFAULT 'pending',
                    speed_limit_bps INTEGER,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    error_message TEXT,
                    priority TEXT NOT NULL DEFAULT 'normal',
                    queue_position INTEGER NOT NULL DEFAULT 0,
                    queue_added_at REAL,
                    scheduled_for TEXT,
                    source TEXT NOT NULL DEFAULT 'manual',
                    category TEXT,
                    organized_path TEXT,
                    original_path TEXT,
                    duplicate_status TEXT NOT NULL DEFAULT 'none',
                    duplicate_action TEXT NOT NULL DEFAULT 'ask',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS local_chunks (
                    job_id TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    chunk_id TEXT NOT NULL DEFAULT '',
                    start_byte INTEGER NOT NULL,
                    end_byte INTEGER NOT NULL,
                    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    connection_id TEXT,
                    http_status INTEGER,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    current_speed_bps REAL NOT NULL DEFAULT 0.0,
                    last_error TEXT,
                    updated_at REAL NOT NULL,
                    PRIMARY KEY (job_id, chunk_index),
                    FOREIGN KEY (job_id) REFERENCES local_jobs(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS organization_history (
                    id TEXT PRIMARY KEY,
                    job_id TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    category TEXT NOT NULL,
                    original_path TEXT NOT NULL,
                    organized_path TEXT NOT NULL,
                    matched_rule TEXT,
                    duplicate_action TEXT,
                    undone INTEGER NOT NULL DEFAULT 0,
                    moved_at REAL NOT NULL
                );
                """
            )
            self._ensure_column("local_jobs", "content_type", "TEXT")
            self._ensure_column("local_jobs", "priority", "TEXT NOT NULL DEFAULT 'normal'")
            self._ensure_column("local_jobs", "queue_position", "INTEGER NOT NULL DEFAULT 0")
            self._ensure_column("local_jobs", "queue_added_at", "REAL")
            self._ensure_column("local_jobs", "scheduled_for", "TEXT")
            self._ensure_column("local_jobs", "source", "TEXT NOT NULL DEFAULT 'manual'")
            self._ensure_column("local_jobs", "category", "TEXT")
            self._ensure_column("local_jobs", "organized_path", "TEXT")
            self._ensure_column("local_jobs", "original_path", "TEXT")
            self._ensure_column("local_jobs", "duplicate_status", "TEXT NOT NULL DEFAULT 'none'")
            self._ensure_column("local_jobs", "duplicate_action", "TEXT NOT NULL DEFAULT 'ask'")

    def upsert_job(self, job: DownloadJob) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO local_jobs (
                    id, url, filename, destination_dir, profile, status,
                    chunk_mode, requested_chunks, effective_chunks, chunk_size_mode,
                    manual_chunk_size_kb, max_retries, connection_timeout_seconds,
                    auto_adjust_connections, constraint_notice,
                    total_bytes, downloaded_bytes, supports_ranges, etag,
                    last_modified, content_type, expected_sha256, actual_sha256, verification_status,
                    speed_limit_bps, retry_count, error_message,
                    priority, queue_position, queue_added_at, scheduled_for, source,
                    category, organized_path, original_path, duplicate_status, duplicate_action,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    status = excluded.status,
                    chunk_mode = excluded.chunk_mode,
                    requested_chunks = excluded.requested_chunks,
                    effective_chunks = excluded.effective_chunks,
                    chunk_size_mode = excluded.chunk_size_mode,
                    manual_chunk_size_kb = excluded.manual_chunk_size_kb,
                    max_retries = excluded.max_retries,
                    connection_timeout_seconds = excluded.connection_timeout_seconds,
                    auto_adjust_connections = excluded.auto_adjust_connections,
                    constraint_notice = excluded.constraint_notice,
                    total_bytes = excluded.total_bytes,
                    downloaded_bytes = excluded.downloaded_bytes,
                    supports_ranges = excluded.supports_ranges,
                    etag = excluded.etag,
                    last_modified = excluded.last_modified,
                    content_type = excluded.content_type,
                    actual_sha256 = excluded.actual_sha256,
                    verification_status = excluded.verification_status,
                    speed_limit_bps = excluded.speed_limit_bps,
                    retry_count = excluded.retry_count,
                    error_message = excluded.error_message,
                    priority = excluded.priority,
                    queue_position = excluded.queue_position,
                    queue_added_at = excluded.queue_added_at,
                    scheduled_for = excluded.scheduled_for,
                    source = excluded.source,
                    category = excluded.category,
                    organized_path = excluded.organized_path,
                    original_path = excluded.original_path,
                    duplicate_status = excluded.duplicate_status,
                    duplicate_action = excluded.duplicate_action,
                    updated_at = excluded.updated_at
                """,
                (
                    job.id,
                    job.url,
                    job.filename,
                    job.destination_dir,
                    job.profile.value,
                    job.status.value,
                    job.chunk_mode.value,
                    job.requested_chunks,
                    job.effective_chunks,
                    job.chunk_size_mode.value,
                    job.manual_chunk_size_kb,
                    job.max_retries,
                    job.connection_timeout_seconds,
                    1 if job.auto_adjust_connections else 0,
                    job.constraint_notice,
                    job.total_bytes,
                    job.downloaded_bytes,
                    1 if job.supports_ranges else 0,
                    job.etag,
                    job.last_modified,
                    job.content_type,
                    job.expected_sha256,
                    job.actual_sha256,
                    job.verification_status,
                    job.speed_limit_bps,
                    job.retry_count,
                    job.error_message,
                    job.priority.value,
                    job.queue_position,
                    job.queue_added_at or now,
                    job.scheduled_for,
                    job.source,
                    job.category,
                    job.organized_path,
                    job.original_path,
                    job.duplicate_status,
                    job.duplicate_action.value,
                    now,
                    now,
                ),
            )

    def save_chunks(self, job_id: str, chunks: list[ChunkRecord]) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute("DELETE FROM local_chunks WHERE job_id = ?", (job_id,))
            self._conn.executemany(
                """
                INSERT INTO local_chunks (
                    job_id, chunk_index, chunk_id, start_byte, end_byte,
                    downloaded_bytes, status, connection_id, http_status,
                    retry_count, current_speed_bps, last_error, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        job_id,
                        c.chunk_index,
                        c.chunk_id or f"{job_id}:chunk_{c.chunk_index}",
                        c.start_byte,
                        c.end_byte,
                        c.downloaded_bytes,
                        c.status.value,
                        c.connection_id,
                        c.http_status,
                        c.retry_count,
                        c.current_speed_bps,
                        c.last_error,
                        c.last_activity_at or now,
                    )
                    for c in chunks
                ],
            )

    def record_chunk_progress(
        self,
        job_id: str,
        chunk: ChunkRecord,
    ) -> None:
        now = chunk.last_activity_at or time.time()
        with self._conn:
            self._conn.execute(
                """
                UPDATE local_chunks
                SET downloaded_bytes = ?, status = ?, connection_id = ?,
                    http_status = ?, retry_count = ?, current_speed_bps = ?,
                    last_error = ?, updated_at = ?
                WHERE job_id = ? AND chunk_index = ?
                """,
                (
                    chunk.downloaded_bytes,
                    chunk.status.value,
                    chunk.connection_id,
                    chunk.http_status,
                    chunk.retry_count,
                    chunk.current_speed_bps,
                    chunk.last_error,
                    now,
                    job_id,
                    chunk.chunk_index,
                ),
            )
            self._conn.execute(
                """
                UPDATE local_jobs
                SET downloaded_bytes = (
                    SELECT COALESCE(SUM(downloaded_bytes), 0)
                    FROM local_chunks
                    WHERE job_id = ?
                ),
                updated_at = ?
                WHERE id = ?
                """,
                (job_id, now, job_id),
            )

    def invalidate_job_chunks(self, job_id: str) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute("DELETE FROM local_chunks WHERE job_id = ?", (job_id,))
            self._conn.execute(
                "UPDATE local_jobs SET downloaded_bytes = 0, updated_at = ? WHERE id = ?",
                (now, job_id),
            )

    def get_job(self, job_id: str) -> Optional[DownloadJob]:
        row = self._conn.execute("SELECT * FROM local_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return None
        chunk_rows = self._conn.execute(
            "SELECT * FROM local_chunks WHERE job_id = ? ORDER BY chunk_index ASC",
            (job_id,),
        ).fetchall()
        chunks = [
            ChunkRecord(
                chunk_index=c["chunk_index"],
                chunk_id=c["chunk_id"] or f"{job_id}:chunk_{c['chunk_index']}",
                start_byte=c["start_byte"],
                end_byte=c["end_byte"],
                downloaded_bytes=c["downloaded_bytes"],
                status=ChunkStatus(c["status"]),
                connection_id=c["connection_id"],
                http_status=c["http_status"],
                retry_count=c["retry_count"],
                current_speed_bps=c["current_speed_bps"],
                last_activity_at=c["updated_at"],
                last_error=c["last_error"],
            )
            for c in chunk_rows
        ]
        keys = set(row.keys())
        return DownloadJob(
            id=row["id"],
            url=row["url"],
            filename=row["filename"],
            destination_dir=row["destination_dir"],
            profile=DownloadProfile(row["profile"]),
            status=DownloadStatus(row["status"]),
            chunk_mode=ChunkMode(row["chunk_mode"]),
            requested_chunks=row["requested_chunks"],
            effective_chunks=row["effective_chunks"],
            chunk_size_mode=ChunkSizeMode(row["chunk_size_mode"]),
            manual_chunk_size_kb=row["manual_chunk_size_kb"],
            max_retries=row["max_retries"],
            connection_timeout_seconds=row["connection_timeout_seconds"],
            auto_adjust_connections=bool(row["auto_adjust_connections"]),
            constraint_notice=row["constraint_notice"],
            total_bytes=row["total_bytes"],
            downloaded_bytes=row["downloaded_bytes"],
            supports_ranges=bool(row["supports_ranges"]),
            etag=row["etag"],
            last_modified=row["last_modified"],
            content_type=row["content_type"] if "content_type" in keys else None,
            expected_sha256=row["expected_sha256"],
            actual_sha256=row["actual_sha256"],
            verification_status=row["verification_status"],
            speed_limit_bps=row["speed_limit_bps"],
            retry_count=row["retry_count"],
            error_message=row["error_message"],
            priority=QueuePriority(row["priority"]) if "priority" in keys and row["priority"] else QueuePriority.NORMAL,
            queue_position=int(row["queue_position"]) if "queue_position" in keys and row["queue_position"] is not None else 0,
            queue_added_at=row["queue_added_at"] if "queue_added_at" in keys else None,
            scheduled_for=row["scheduled_for"] if "scheduled_for" in keys else None,
            source=row["source"] if "source" in keys and row["source"] else "manual",
            category=row["category"] if "category" in keys else None,
            organized_path=row["organized_path"] if "organized_path" in keys else None,
            original_path=row["original_path"] if "original_path" in keys else None,
            duplicate_status=row["duplicate_status"] if "duplicate_status" in keys and row["duplicate_status"] else "none",
            duplicate_action=DuplicateAction(row["duplicate_action"]) if "duplicate_action" in keys and row["duplicate_action"] else DuplicateAction.ASK,
            chunks=chunks,
        )

    def list_jobs(self) -> list[DownloadJob]:
        rows = self._conn.execute(
            "SELECT id FROM local_jobs ORDER BY queue_position ASC, created_at DESC"
        ).fetchall()
        return [job for r in rows if (job := self.get_job(r["id"])) is not None]

    def clear_completed_and_failed(self) -> int:
        with self._conn:
            cur = self._conn.execute(
                "DELETE FROM local_jobs WHERE status IN ('completed', 'failed', 'cancelled')"
            )
            return cur.rowcount

    def find_completed_with_sha256(self, exclude_job_id: Optional[str] = None) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            """
            SELECT id, filename, destination_dir, organized_path, actual_sha256
            FROM local_jobs
            WHERE status = 'completed' AND actual_sha256 IS NOT NULL AND id != ?
            """,
            (exclude_job_id or "",),
        ).fetchall()
        return [dict(r) for r in rows]

    def record_organization(
        self,
        *,
        job_id: str,
        filename: str,
        category: str,
        original_path: str,
        organized_path: str,
        matched_rule: Optional[str] = None,
        duplicate_action: Optional[str] = None,
    ) -> str:
        rec_id = f"org_{uuid.uuid4().hex[:10]}"
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO organization_history (
                    id, job_id, filename, category, original_path, organized_path,
                    matched_rule, duplicate_action, undone, moved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    rec_id,
                    job_id,
                    filename,
                    category,
                    original_path,
                    organized_path,
                    matched_rule,
                    duplicate_action,
                    time.time(),
                ),
            )
        return rec_id

    def get_organization_history(self, limit: int = 100) -> list[dict[str, Any]]:
        rows = self._conn.execute(
            "SELECT * FROM organization_history ORDER BY moved_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]

    def mark_organization_undone(self, job_id: str) -> None:
        with self._conn:
            self._conn.execute(
                "UPDATE organization_history SET undone = 1 WHERE job_id = ?",
                (job_id,),
            )

    def close(self) -> None:
        self._conn.close()
