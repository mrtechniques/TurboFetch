from __future__ import annotations

import asyncio
import hashlib
import os
import re
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import unquote, urlparse

try:
    import aiohttp
except ImportError:  # pragma: no cover - allows unit tests & IPC inspection without aiohttp
    aiohttp = None  # type: ignore[assignment]

from .adaptive_controller import AdaptiveConnectionController, TelemetrySample
from .local_state import LocalStateStore
from .models import (
    ChunkRecord,
    ChunkStatus,
    DownloadJob,
    DownloadStatus,
    ResourceFingerprint,
    ServerCapabilities,
)

ProgressCallback = Callable[[DownloadJob], None]


def sanitize_filename(name: str) -> str:
    cleaned = os.path.basename(name.strip())
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", cleaned)
    return cleaned or "download.bin"


def resolve_confined_path(destination_dir: str, filename: str) -> Path:
    base = Path(destination_dir).resolve()
    base.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_filename(filename)
    target = (base / safe_name).resolve()
    if not str(target).startswith(str(base) + os.sep):
        raise ValueError("Path traversal blocked outside destination directory")
    return target


async def compute_sha256_async(file_path: Path) -> str:
    def _hash() -> str:
        digest = hashlib.sha256()
        with file_path.open("rb") as fh:
            while block := fh.read(1024 * 1024):
                digest.update(block)
        return digest.hexdigest()

    return await asyncio.to_thread(_hash)


class TurboFetchEngine:
    """
    Asynchronous parallel HTTP Range download engine.
    Runs locally on the user's device and writes directly to preallocated disk files.
    """

    def __init__(self, state_store: LocalStateStore, on_progress: Optional[ProgressCallback] = None) -> None:
        self.state = state_store
        self.on_progress = on_progress
        self._active_tasks: dict[str, asyncio.Task[None]] = {}
        self._pause_events: dict[str, asyncio.Event] = {}
        self._cancel_flags: set[str] = set()
        self._file_lock = asyncio.Lock()

    async def probe_server(self, url: str) -> ServerCapabilities:
        if aiohttp is None:
            raise RuntimeError("aiohttp is required for HTTP transport. Install with: pip install -r requirements.txt")

        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https"):
            raise ValueError("Only http and https URLs are supported")

        timeout = aiohttp.ClientTimeout(total=15, connect=8)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.head(url, allow_redirects=True) as resp:
                accept_ranges = resp.headers.get("Accept-Ranges", "").lower() == "bytes"
                raw_len = resp.headers.get("Content-Length")
                content_length = int(raw_len) if raw_len and raw_len.isdigit() else None
                content_type = resp.headers.get("Content-Type", "application/octet-stream")
                etag = resp.headers.get("ETag")
                last_mod = resp.headers.get("Last-Modified")
                disp = resp.headers.get("Content-Disposition", "")
                filename = self._extract_filename(disp, str(resp.url))

                lower_url = str(resp.url).lower()
                is_hls = ".m3u8" in lower_url or "mpegurl" in content_type.lower()
                is_dash = ".mpd" in lower_url or "dash+xml" in content_type.lower()

                return ServerCapabilities(
                    supports_ranges=accept_ranges and content_length is not None and content_length > 0,
                    content_length=content_length,
                    fingerprint=ResourceFingerprint(
                        etag=etag,
                        last_modified=last_mod,
                        content_length=content_length,
                    ),
                    content_type=content_type,
                    suggested_filename=filename,
                    is_hls=is_hls,
                    is_dash=is_dash,
                )

    @staticmethod
    def _extract_filename(content_disposition: str, url: str) -> str:
        match = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";]+)"?', content_disposition, re.IGNORECASE)
        if match:
            return sanitize_filename(unquote(match.group(1)))
        path_name = Path(urlparse(url).path).name
        return sanitize_filename(unquote(path_name)) if path_name else "download.bin"

    def start_job(self, job: DownloadJob) -> None:
        self._cancel_flags.discard(job.id)
        event = self._pause_events.setdefault(job.id, asyncio.Event())
        event.set()
        self.state.upsert_job(job)
        task = asyncio.create_task(self._run_job(job))
        self._active_tasks[job.id] = task

    def pause_job(self, job_id: str) -> None:
        if job_id in self._pause_events:
            self._pause_events[job_id].clear()
        job = self.state.get_job(job_id)
        if job:
            job.status = DownloadStatus.PAUSED
            job.active_connections = 0
            job.speed_bps = 0.0
            self.state.upsert_job(job)

    def resume_job(self, job_id: str) -> None:
        job = self.state.get_job(job_id)
        if not job:
            return
        if job_id in self._pause_events and job_id in self._active_tasks and not self._active_tasks[job_id].done():
            job.status = DownloadStatus.DOWNLOADING
            self.state.upsert_job(job)
            self._pause_events[job_id].set()
        else:
            self.start_job(job)

    def cancel_job(self, job_id: str) -> None:
        self._cancel_flags.add(job_id)
        if job_id in self._pause_events:
            self._pause_events[job_id].set()
        task = self._active_tasks.get(job_id)
        if task and not task.done():
            task.cancel()
        job = self.state.get_job(job_id)
        if job:
            job.status = DownloadStatus.CANCELLED
            job.active_connections = 0
            job.speed_bps = 0.0
            self.state.upsert_job(job)

    async def _run_job(self, job: DownloadJob) -> None:
        if aiohttp is None:
            job.status = DownloadStatus.FAILED
            job.error_message = "aiohttp package not installed in local Python environment"
            self.state.upsert_job(job)
            return

        controller = AdaptiveConnectionController(job.profile)
        try:
            job.status = DownloadStatus.PROBING
            self.state.upsert_job(job)
            caps = await self.probe_server(job.url)

            previous_fp = ResourceFingerprint(
                etag=job.etag,
                last_modified=job.last_modified,
                content_length=job.total_bytes,
            )
            if job.chunks and controller.should_invalidate_chunks(previous_fp, caps.fingerprint):
                self.state.invalidate_job_chunks(job.id)
                job.chunks = []
                job.downloaded_bytes = 0

            job.supports_ranges = caps.supports_ranges
            job.total_bytes = caps.content_length
            job.etag = caps.fingerprint.etag
            job.last_modified = caps.fingerprint.last_modified
            if not job.filename and caps.suggested_filename:
                job.filename = caps.suggested_filename

            target_path = resolve_confined_path(job.destination_dir, job.filename)
            part_path = target_path.with_suffix(target_path.suffix + ".turbofetch.part")

            if job.total_bytes and job.total_bytes > 0 and not part_path.exists():
                with part_path.open("wb") as fh:
                    fh.truncate(job.total_bytes)

            if not job.chunks:
                conns = controller.initial_connection_count(caps.supports_ranges, caps.content_length)
                if caps.supports_ranges and caps.content_length:
                    job.chunks = controller.allocate_chunks(
                        caps.content_length,
                        conns,
                        controller.policy.min_chunk_bytes,
                    )
                else:
                    end = (caps.content_length - 1) if caps.content_length else 0
                    job.chunks = [ChunkRecord(chunk_index=0, start_byte=0, end_byte=end)]
                self.state.save_chunks(job.id, job.chunks)

            job.status = DownloadStatus.DOWNLOADING
            self.state.upsert_job(job)

            timeout = aiohttp.ClientTimeout(total=None, sock_connect=10, sock_read=30)
            async with aiohttp.ClientSession(timeout=timeout) as session:
                pending = [c for c in job.chunks if c.status != ChunkStatus.COMPLETED]
                workers = [
                    asyncio.create_task(self._download_chunk(session, job, chunk, part_path, controller))
                    for chunk in pending
                ]
                job.active_connections = len(workers)
                await asyncio.gather(*workers)

            if job.id in self._cancel_flags:
                return

            # Ensure all chunks completed before reconstruction / rename
            if any(c.status != ChunkStatus.COMPLETED for c in job.chunks):
                raise RuntimeError("Incomplete chunks detected; refusing to merge partial file")

            job.status = DownloadStatus.VERIFYING
            job.active_connections = 0
            self.state.upsert_job(job)

            sha256 = await compute_sha256_async(part_path)
            job.actual_sha256 = sha256
            if job.expected_sha256 and job.expected_sha256.lower() != sha256.lower():
                raise ValueError(f"SHA-256 mismatch: expected {job.expected_sha256}, got {sha256}")

            part_path.replace(target_path)
            job.status = DownloadStatus.COMPLETED
            job.speed_bps = 0.0
            self.state.upsert_job(job)
            if self.on_progress:
                self.on_progress(job)

        except asyncio.CancelledError:
            return
        except Exception as exc:
            job.status = DownloadStatus.FAILED
            job.active_connections = 0
            job.speed_bps = 0.0
            job.error_message = str(exc)
            self.state.upsert_job(job)
            if self.on_progress:
                self.on_progress(job)

    async def _download_chunk(
        self,
        session: "aiohttp.ClientSession",
        job: DownloadJob,
        chunk: ChunkRecord,
        part_path: Path,
        controller: AdaptiveConnectionController,
    ) -> None:
        pause_event = self._pause_events[job.id]
        max_retries = 5

        for attempt in range(max_retries):
            await pause_event.wait()
            if job.id in self._cancel_flags:
                return

            headers: dict[str, str] = {}
            if job.supports_ranges and job.total_bytes:
                headers["Range"] = f"bytes={chunk.remaining_start_byte}-{chunk.end_byte}"

            try:
                async with session.get(job.url, headers=headers) as resp:
                    if resp.status in (429, 503):
                        retry_after_raw = resp.headers.get("Retry-After")
                        retry_after = float(retry_after_raw) if retry_after_raw and retry_after_raw.isdigit() else None
                        _, delay = controller.evaluate_telemetry(
                            TelemetrySample(
                                timestamp=asyncio.get_running_loop().time(),
                                total_throughput_bps=job.speed_bps,
                                active_connections=max(1, job.active_connections),
                                avg_rtt_ms=100.0,
                                rate_limited_429=(resp.status == 429),
                                service_unavailable_503=(resp.status == 503),
                                retry_after_seconds=retry_after,
                            ),
                            job.supports_ranges,
                            job.total_bytes,
                        )
                        await asyncio.sleep(delay)
                        continue

                    if job.supports_ranges:
                        if resp.status != 206:
                            raise RuntimeError(f"Expected 206 Partial Content, got HTTP {resp.status}")
                        if not controller.validate_content_range(
                            resp.headers.get("Content-Range"),
                            chunk.remaining_start_byte,
                            chunk.end_byte,
                            job.total_bytes,
                        ):
                            raise RuntimeError("Server Content-Range validation failed; aborting unsafe chunk write")
                    elif resp.status not in (200, 206):
                        raise RuntimeError(f"HTTP error {resp.status}")

                    chunk.status = ChunkStatus.ACTIVE
                    write_offset = chunk.remaining_start_byte

                    async for block in resp.content.iter_chunked(65536):
                        await pause_event.wait()
                        if job.id in self._cancel_flags:
                            return
                        async with self._file_lock:
                            with part_path.open("r+b" if part_path.exists() else "wb") as fh:
                                fh.seek(write_offset)
                                fh.write(block)
                        write_offset += len(block)
                        chunk.downloaded_bytes += len(block)
                        job.downloaded_bytes += len(block)

                    chunk.status = ChunkStatus.COMPLETED
                    self.state.record_chunk_progress(job.id, chunk.chunk_index, chunk.downloaded_bytes, ChunkStatus.COMPLETED)
                    if self.on_progress:
                        self.on_progress(job)
                    return

            except Exception:
                job.retry_count += 1
                self.state.record_chunk_progress(job.id, chunk.chunk_index, chunk.downloaded_bytes, ChunkStatus.PENDING)
                if attempt == max_retries - 1:
                    raise
                await asyncio.sleep(min(2.0 ** attempt, 16.0))
