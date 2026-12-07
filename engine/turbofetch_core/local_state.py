from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Optional

from .models import ChunkRecord, ChunkStatus, DownloadJob, DownloadProfile, DownloadStatus


class LocalStateStore:
    """
    SQLite-backed atomic metadata store for local download jobs and chunk progress.
    Guarantees partial chunks are committed atomically and invalidated cleanly on resource drift.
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
                    total_bytes INTEGER,
                    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
                    supports_ranges INTEGER NOT NULL DEFAULT 0,
                    etag TEXT,
                    last_modified TEXT,
                    expected_sha256 TEXT,
                    actual_sha256 TEXT,
                    speed_limit_bps INTEGER,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    error_message TEXT,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS local_chunks (
                    job_id TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    start_byte INTEGER NOT NULL,
                    end_byte INTEGER NOT NULL,
                    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    updated_at REAL NOT NULL,
                    PRIMARY KEY (job_id, chunk_index),
                    FOREIGN KEY (job_id) REFERENCES local_jobs(id) ON DELETE CASCADE
                );
                """
            )

    def upsert_job(self, job: DownloadJob) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO local_jobs (
                    id, url, filename, destination_dir, profile, status,
                    total_bytes, downloaded_bytes, supports_ranges, etag,
                    last_modified, expected_sha256, actual_sha256,
                    speed_limit_bps, retry_count, error_message,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    status = excluded.status,
                    total_bytes = excluded.total_bytes,
                    downloaded_bytes = excluded.downloaded_bytes,
                    supports_ranges = excluded.supports_ranges,
                    etag = excluded.etag,
                    last_modified = excluded.last_modified,
                    actual_sha256 = excluded.actual_sha256,
                    retry_count = excluded.retry_count,
                    error_message = excluded.error_message,
                    updated_at = excluded.updated_at
                """,
                (
                    job.id,
                    job.url,
                    job.filename,
                    job.destination_dir,
                    job.profile.value,
                    job.status.value,
                    job.total_bytes,
                    job.downloaded_bytes,
                    1 if job.supports_ranges else 0,
                    job.etag,
                    job.last_modified,
                    job.expected_sha256,
                    job.actual_sha256,
                    job.speed_limit_bps,
                    job.retry_count,
                    job.error_message,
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
                    job_id, chunk_index, start_byte, end_byte,
                    downloaded_bytes, status, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        job_id,
                        c.chunk_index,
                        c.start_byte,
                        c.end_byte,
                        c.downloaded_bytes,
                        c.status.value,
                        now,
                    )
                    for c in chunks
                ],
            )

    def record_chunk_progress(self, job_id: str, chunk_index: int, downloaded_bytes: int, status: ChunkStatus) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute(
                """
                UPDATE local_chunks
                SET downloaded_bytes = ?, status = ?, updated_at = ?
                WHERE job_id = ? AND chunk_index = ?
                """,
                (downloaded_bytes, status.value, now, job_id, chunk_index),
            )
            self._conn.execute(
                """
                UPDATE local_jobs
                SET downloaded_bytes = (
                    SELECT COALESCE(SUM(downloaded_bytes), 0)
                    FROM local_chunks
                    WHERE job_id = ? AND status != 'invalidated'
                ),
                updated_at = ?
                WHERE id = ?
                """,
                (job_id, now, job_id),
            )

    def invalidate_job_chunks(self, job_id: str) -> None:
        now = time.time()
        with self._conn:
            self._conn.execute(
                "UPDATE local_chunks SET status = ?, downloaded_bytes = 0, updated_at = ? WHERE job_id = ?",
                (ChunkStatus.INVALIDATED.value, now, job_id),
            )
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
                start_byte=c["start_byte"],
                end_byte=c["end_byte"],
                downloaded_bytes=c["downloaded_bytes"],
                status=ChunkStatus(c["status"]),
            )
            for c in chunk_rows
        ]
        return DownloadJob(
            id=row["id"],
            url=row["url"],
            filename=row["filename"],
            destination_dir=row["destination_dir"],
            profile=DownloadProfile(row["profile"]),
            status=DownloadStatus(row["status"]),
            total_bytes=row["total_bytes"],
            downloaded_bytes=row["downloaded_bytes"],
            supports_ranges=bool(row["supports_ranges"]),
            etag=row["etag"],
            last_modified=row["last_modified"],
            expected_sha256=row["expected_sha256"],
            actual_sha256=row["actual_sha256"],
            speed_limit_bps=row["speed_limit_bps"],
            retry_count=row["retry_count"],
            error_message=row["error_message"],
            chunks=chunks,
        )

    def list_jobs(self) -> list[DownloadJob]:
        rows = self._conn.execute("SELECT id FROM local_jobs ORDER BY created_at DESC").fetchall()
        return [job for r in rows if (job := self.get_job(r["id"])) is not None]

    def close(self) -> None:
        self._conn.close()
