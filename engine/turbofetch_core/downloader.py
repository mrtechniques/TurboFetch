from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import socket
import time
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import unquote, urlparse

try:
    import aiohttp
except ImportError:  # pragma: no cover
    aiohttp = None  # type: ignore[assignment]

from .adaptive_controller import AdaptiveConnectionController, TelemetrySample
from .bandwidth_manager import BandwidthManager
from .local_state import LocalStateStore
from .models import (
    BandwidthAllocationMode,
    ChunkEvent,
    ChunkMode,
    ChunkRecord,
    ChunkSizeMode,
    ChunkStatus,
    DownloadJob,
    DownloadStatus,
    DuplicateAction,
    QueuePriority,
    ResourceFingerprint,
    ServerCapabilities,
)
from .organizer import FileOrganizer
from .queue_scheduler import SmartQueueScheduler
from .telemetry import DownloadMetricsEvent, SpeedTelemetryTracker
from .verifier import verify_and_finalize_file

ProgressCallback = Callable[[DownloadJob, Optional[DownloadMetricsEvent]], None]
ChunkEventCallback = Callable[[ChunkEvent], None]

_BLOCKED_HOSTS = {"localhost", "localhost.localdomain", "metadata.google.internal", "metadata", "instance-data"}


def _is_disallowed_ip(ip_str: str) -> bool:
    addr = ipaddress.ip_address(ip_str)
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def validate_public_http_url(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http and https URLs are supported")
    if parsed.username or parsed.password:
        raise ValueError("Embedded credentials in URLs are not allowed")
    host = (parsed.hostname or "").lower()
    if not host or host in _BLOCKED_HOSTS or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError("Blocked internal, loopback, or metadata hostname")
    try:
        ipaddress.ip_address(host)
        if _is_disallowed_ip(host):
            raise ValueError("Private or reserved IP targets are blocked")
        return parsed.geturl()
    except ValueError as exc:
        if "blocked" in str(exc).lower():
            raise
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ValueError(f"DNS resolution failed: {exc}") from exc
    if not infos:
        raise ValueError("DNS resolution returned no addresses")
    for info in infos:
        if _is_disallowed_ip(info[4][0]):
            raise ValueError("Hostname resolves to a blocked private or link-local IP range")
    return parsed.geturl()


def sanitize_filename(name: str) -> str:
    cleaned = os.path.basename(name.strip())
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", cleaned)
    return cleaned or "download.bin"


def resolve_confined_path(destination_dir: str, filename: str) -> Path:
    base = Path(destination_dir).expanduser().resolve()
    base.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_filename(filename)
    target = (base / safe_name).resolve()
    if not target.is_relative_to(base) or target == base:
        raise ValueError("Path traversal blocked outside destination directory")
    return target


class TurboFetchEngine:
    """
    Asynchronous parallel HTTP Range download engine with live chunk-level events,
    per-range locking, independent failed-chunk recovery, and 8-step integrity verification.
    """

    def __init__(
        self,
        state_store: LocalStateStore,
        on_progress: Optional[ProgressCallback] = None,
        on_chunk_event: Optional[ChunkEventCallback] = None,
        max_concurrent_downloads: int = 3,
        scheduler: Optional[SmartQueueScheduler] = None,
        bandwidth_manager: Optional[BandwidthManager] = None,
        organizer: Optional[FileOrganizer] = None,
    ) -> None:
        self.state = state_store
        self.on_progress = on_progress
        self.on_chunk_event = on_chunk_event
        self.scheduler = scheduler or SmartQueueScheduler()
        self.scheduler.update_config(max_concurrent_downloads=max_concurrent_downloads)
        self.max_concurrent_downloads = self.scheduler.config.max_concurrent_downloads
        self.bandwidth_manager = bandwidth_manager or BandwidthManager()
        self.organizer = organizer or FileOrganizer()
        self._active_tasks: dict[str, asyncio.Task[None]] = {}
        self._active_jobs: dict[str, DownloadJob] = {}
        self._trackers: dict[str, SpeedTelemetryTracker] = {}
        self._pause_events: dict[str, asyncio.Event] = {}
        self._controllers: dict[str, AdaptiveConnectionController] = {}
        self._slot_conditions: dict[str, asyncio.Condition] = {}
        self._chunk_locks: dict[tuple[str, int], asyncio.Lock] = {}
        self._cancel_flags: set[str] = set()
        self._file_lock = asyncio.Lock()
        self._session_locks: dict[str, asyncio.Lock] = {}

    @staticmethod
    def _build_session(timeout_seconds: int, total_timeout: Optional[int] = None) -> "aiohttp.ClientSession":
        connector = aiohttp.TCPConnector(
            limit=128,
            limit_per_host=64,
            ttl_dns_cache=15,
            enable_cleanup_closed=True,
        )
        timeout = aiohttp.ClientTimeout(
            total=total_timeout,
            sock_connect=max(5, min(timeout_seconds, 15)),
            sock_read=max(timeout_seconds, 25),
        )
        return aiohttp.ClientSession(connector=connector, timeout=timeout)

    @staticmethod
    def _is_network_switch_error(exc: Exception) -> bool:
        if aiohttp is not None and isinstance(
            exc,
            (
                aiohttp.ClientConnectorError,
                aiohttp.ServerDisconnectedError,
                aiohttp.ClientPayloadError,
                aiohttp.ClientOSError,
            ),
        ):
            return True
        return isinstance(exc, (ConnectionError, TimeoutError, asyncio.TimeoutError, OSError))

    @staticmethod
    def _parse_total_from_content_range(header_value: Optional[str]) -> Optional[int]:
        if not header_value:
            return None
        match = re.match(r"^bytes\s+\d+-\d+/(\d+|\*)$", header_value.strip(), re.IGNORECASE)
        if not match or match.group(1) == "*":
            return None
        return int(match.group(1))

    async def _wait_for_network_recovery(
        self,
        job: DownloadJob,
        chunk: ChunkRecord,
        pause_event: asyncio.Event,
        max_wait_seconds: float = 120.0,
    ) -> bool:
        """
        Wait cleanly through Wi-Fi <-> Cellular / VPN switches until the origin host
        resolves and accepts TCP again, without wasting retry counts while offline.
        """
        parsed = urlparse(job.url)
        host = parsed.hostname or ""
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        deadline = time.monotonic() + max_wait_seconds
        delay = 1.5

        while time.monotonic() < deadline:
            await pause_event.wait()
            if job.id in self._cancel_flags:
                return False
            try:
                _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=4.0)
                writer.close()
                try:
                    await writer.wait_closed()
                except Exception:
                    pass
                return True
            except Exception:
                chunk.status = ChunkStatus.RETRYING
                chunk.last_error = "Network switch or offline interruption detected; waiting to resume..."
                job.health_status = "network_waiting"
                self.state.record_chunk_progress(job.id, chunk)
                self._emit_chunk(job.id, chunk)
                self.state.upsert_job(job)
                self._emit(job, [chunk.last_error])
                await asyncio.sleep(delay)
                delay = min(5.0, delay + 0.75)

        return False

    def set_max_concurrent_downloads(self, limit: int) -> None:
        self.scheduler.update_config(max_concurrent_downloads=limit)
        self.max_concurrent_downloads = self.scheduler.config.max_concurrent_downloads

    async def _acquire_job_slot(self, job_id: str, bypass_schedule: bool = False) -> None:
        await self.scheduler.acquire_slot(job_id, self._cancel_flags, bypass_schedule=bypass_schedule)

    async def _release_job_slot(self, job_id: str) -> None:
        await self.scheduler.release_slot(job_id)

    def pause_queue(self) -> None:
        self.scheduler.update_config(queue_paused=True)
        for jid in list(self.scheduler.running_ids):
            self.pause_job(jid)

    def resume_queue(self) -> None:
        self.scheduler.update_config(queue_paused=False)
        for job in self.scheduler.list_ordered():
            if job.status == DownloadStatus.PAUSED:
                self.resume_job(job.id)
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.scheduler.notify())
        except RuntimeError:
            pass

    def reorder_queue(self, ordered_ids: list[str]) -> list[DownloadJob]:
        ordered = self.scheduler.reorder_jobs(ordered_ids)
        for job in ordered:
            self.state.upsert_job(job)
        return ordered

    def set_job_priority(self, job_id: str, priority: QueuePriority) -> Optional[DownloadJob]:
        job = self.scheduler.set_priority(job_id, priority)
        if not job:
            job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
            if not job:
                return None
            job.priority = priority
            self.scheduler.register_job(job, enforce_limits=False)
        if job.id in self.bandwidth_manager._active_jobs:
            self.bandwidth_manager.register_active_job(job.id, job.priority, job.speed_limit_bps)
        self.state.upsert_job(job)
        self._emit(job)
        return job

    def recover_interrupted_jobs(self) -> list[DownloadJob]:
        stored = self.state.list_jobs()
        restored = self.scheduler.recover_interrupted_jobs(stored)
        for job in restored:
            self.state.upsert_job(job)
            if self.scheduler.config.auto_start_queue:
                self.start_job(job)
        return restored

    def resolve_duplicate(self, job_id: str, action: DuplicateAction) -> Optional[DownloadJob]:
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job or not job.original_path:
            return None
        src = Path(job.original_path)
        known = self.state.find_completed_with_sha256(exclude_job_id=job.id)
        outcome = self.organizer.organize_verified_file(
            src,
            destination_root=job.destination_dir,
            filename=job.filename,
            url=job.url,
            mime_type=job.content_type,
            override_category=job.category,
            duplicate_policy=action,
            sha256_hex=job.actual_sha256,
            known_completed_records=known,
        )
        if outcome.ok:
            job.category = outcome.category
            job.original_path = outcome.original_path
            job.organized_path = outcome.final_path
            job.duplicate_status = "resolved"
            job.duplicate_action = action
            job.constraint_notice = f"Duplicate resolved ({action.value})"
            self.state.record_organization(
                job_id=job.id,
                filename=job.filename,
                category=outcome.category,
                original_path=outcome.original_path,
                organized_path=outcome.final_path,
                matched_rule=outcome.matched_rule,
                duplicate_action=action.value,
            )
            self.state.upsert_job(job)
            self._emit(job)
        return job

    def undo_organization(self, job_id: str) -> tuple[bool, str, Optional[DownloadJob]]:
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job or not job.organized_path or not job.original_path:
            return False, "No organization record available for this job", job
        ok, detail = self.organizer.undo_move(job.organized_path, job.original_path)
        if ok:
            job.organized_path = detail
            job.constraint_notice = f"Organization undone: restored to {detail}"
            self.state.mark_organization_undone(job.id)
            self.state.upsert_job(job)
            self._emit(job)
        return ok, detail, job

    async def probe_server(self, url: str, timeout_seconds: int = 15) -> ServerCapabilities:
        if aiohttp is None:
            raise RuntimeError("aiohttp is required for HTTP transport. Install with: pip install -r requirements.txt")

        safe_url = validate_public_http_url(url)

        async with self._build_session(timeout_seconds, total_timeout=timeout_seconds) as session:
            accept_ranges = False
            content_length: Optional[int] = None
            content_type = "application/octet-stream"
            etag: Optional[str] = None
            last_mod: Optional[str] = None
            disp = ""
            final_url = safe_url
            http_status: Optional[int] = None
            needs_range_probe = False

            try:
                async with session.head(safe_url, allow_redirects=True) as resp:
                    validate_public_http_url(str(resp.url))
                    final_url = str(resp.url)
                    http_status = resp.status
                    if resp.status in (403, 405, 501):
                        needs_range_probe = True
                    else:
                        accept_ranges = resp.headers.get("Accept-Ranges", "").lower() == "bytes"
                        raw_len = resp.headers.get("Content-Length")
                        content_length = int(raw_len) if raw_len and raw_len.isdigit() else None
                        content_type = resp.headers.get("Content-Type", content_type)
                        etag = resp.headers.get("ETag")
                        last_mod = resp.headers.get("Last-Modified")
                        disp = resp.headers.get("Content-Disposition", "")
                        if not accept_ranges or content_length is None:
                            needs_range_probe = True
            except aiohttp.ClientError:
                needs_range_probe = True

            if needs_range_probe:
                async with session.get(safe_url, headers={"Range": "bytes=0-0"}, allow_redirects=True) as resp:
                    validate_public_http_url(str(resp.url))
                    final_url = str(resp.url)
                    http_status = resp.status
                    content_type = resp.headers.get("Content-Type", content_type)
                    etag = resp.headers.get("ETag") or etag
                    last_mod = resp.headers.get("Last-Modified") or last_mod
                    disp = resp.headers.get("Content-Disposition", disp)
                    if resp.status == 206:
                        accept_ranges = True
                        parsed_total = self._parse_total_from_content_range(resp.headers.get("Content-Range"))
                        if parsed_total is not None:
                            content_length = parsed_total
                    elif resp.status == 200:
                        raw_len = resp.headers.get("Content-Length")
                        if raw_len and raw_len.isdigit():
                            content_length = int(raw_len)
                        accept_ranges = resp.headers.get("Accept-Ranges", "").lower() == "bytes"

            filename = self._extract_filename(disp, final_url)
            lower_url = final_url.lower()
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
                http_status=http_status,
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

    def start_job(self, job: DownloadJob) -> asyncio.Task[None]:
        existing_task = self._active_tasks.get(job.id)
        if existing_task and not existing_task.done():
            return existing_task
        self._cancel_flags.discard(job.id)
        event = self._pause_events.setdefault(job.id, asyncio.Event())
        event.set()
        tracker = self._trackers.setdefault(job.id, SpeedTelemetryTracker())
        tracker.mark_started()
        self.scheduler.register_job(job, enforce_limits=True)
        self._active_jobs[job.id] = job
        self.state.upsert_job(job)
        task = asyncio.create_task(self._run_job(job, tracker))
        self._active_tasks[job.id] = task
        return task

    def restart_job(self, job_id: str) -> Optional[DownloadJob]:
        self.cancel_job(job_id)
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job:
            return None
        self.state.invalidate_job_chunks(job_id)
        job.chunks = []
        job.downloaded_bytes = 0
        job.retry_count = 0
        job.speed_bps = 0.0
        job.average_speed_bps = 0.0
        job.peak_speed_bps = 0.0
        job.active_elapsed_seconds = 0.0
        job.wall_clock_seconds = 0.0
        job.verification_duration_seconds = 0.0
        job.verification_status = "pending"
        job.error_message = None
        job.status = DownloadStatus.QUEUED
        self._trackers[job_id] = SpeedTelemetryTracker()
        self.start_job(job)
        return job

    def retry_failed_chunks(self, job_id: str) -> Optional[DownloadJob]:
        """Independently reset and resume only FAILED chunks without discarding COMPLETED chunks."""
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job:
            return None
        for chunk in job.chunks:
            if chunk.status == ChunkStatus.FAILED:
                chunk.status = ChunkStatus.PENDING
                chunk.last_error = None
                self.state.record_chunk_progress(job.id, chunk)
                self._emit_chunk(job.id, chunk)
        job.status = DownloadStatus.QUEUED
        job.error_message = None
        self.start_job(job)
        return job

    def update_job_config(
        self,
        job_id: str,
        *,
        chunk_mode: Optional[ChunkMode] = None,
        requested_chunks: Optional[int] = None,
        speed_limit_bps: Optional[int] = None,
        max_retries: Optional[int] = None,
        connection_timeout_seconds: Optional[int] = None,
        auto_adjust_connections: Optional[bool] = None,
    ) -> Optional[DownloadJob]:
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job:
            return None

        AdaptiveConnectionController.apply_safe_runtime_config(
            job,
            chunk_mode=chunk_mode,
            requested_chunks=requested_chunks,
            speed_limit_bps=speed_limit_bps,
            max_retries=max_retries,
            connection_timeout_seconds=connection_timeout_seconds,
            auto_adjust_connections=auto_adjust_connections,
        )
        ctrl = self._controllers.get(job_id)
        if ctrl:
            if chunk_mode is not None:
                ctrl.chunk_mode = chunk_mode
            if requested_chunks is not None:
                ctrl.manual_chunks = max(1, min(64, requested_chunks))
                if job.chunk_mode == ChunkMode.MANUAL and job.supports_ranges:
                    job.effective_chunks = max(1, min(ctrl.manual_chunks, max(1, len(job.chunks))))
            if auto_adjust_connections is not None:
                ctrl.auto_adjust = auto_adjust_connections

        self.state.upsert_job(job)
        self._emit(job)
        return job

    def pause_job(self, job_id: str) -> None:
        if job_id in self._pause_events:
            self._pause_events[job_id].clear()
        if job_id in self._trackers:
            self._trackers[job_id].mark_paused()
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if job:
            job.status = DownloadStatus.PAUSED
            job.active_connections = 0
            job.speed_bps = 0.0
            for c in job.chunks:
                if c.status in (ChunkStatus.CONNECTING, ChunkStatus.DOWNLOADING, ChunkStatus.RETRYING):
                    c.status = ChunkStatus.PAUSED
                    c.current_speed_bps = 0.0
                    self.state.record_chunk_progress(job.id, c)
                    self._emit_chunk(job.id, c)
            self.state.upsert_job(job)
            self._emit(job)

    def resume_job(self, job_id: str) -> None:
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if not job:
            return
        if job_id in self._trackers:
            self._trackers[job_id].mark_resumed()
        for c in job.chunks:
            if c.status == ChunkStatus.PAUSED:
                c.status = ChunkStatus.PENDING
                self.state.record_chunk_progress(job.id, c)
        if job_id in self._pause_events and job_id in self._active_tasks and not self._active_tasks[job_id].done():
            job.status = DownloadStatus.DOWNLOADING
            self.state.upsert_job(job)
            self._pause_events[job_id].set()
            self._emit(job)
        else:
            self.start_job(job)

    def cancel_job(self, job_id: str) -> None:
        self._cancel_flags.add(job_id)
        if job_id in self._pause_events:
            self._pause_events[job_id].set()
        task = self._active_tasks.get(job_id)
        if task and not task.done():
            task.cancel()
        job = self._active_jobs.get(job_id) or self.state.get_job(job_id)
        if job:
            job.status = DownloadStatus.CANCELLED
            job.active_connections = 0
            job.speed_bps = 0.0
            for c in job.chunks:
                if c.status != ChunkStatus.COMPLETED:
                    c.status = ChunkStatus.CANCELLED
                    c.current_speed_bps = 0.0
                    self.state.record_chunk_progress(job.id, c)
                    self._emit_chunk(job.id, c)
            self.state.upsert_job(job)
            self._emit(job)

    def _emit_chunk(self, job_id: str, chunk: ChunkRecord) -> None:
        chunk.last_activity_at = chunk.last_activity_at or time.time()
        if self.on_chunk_event:
            self.on_chunk_event(
                ChunkEvent(
                    download_id=job_id,
                    chunk_id=chunk.chunk_id or f"{job_id}:chunk_{chunk.chunk_index}",
                    chunk_index=chunk.chunk_index,
                    byte_start=chunk.start_byte,
                    byte_end=chunk.end_byte,
                    chunk_size=chunk.total_bytes,
                    downloaded_bytes=chunk.downloaded_bytes,
                    progress=chunk.progress_percent,
                    speed=chunk.current_speed_bps,
                    status=chunk.status.value,
                    retry_count=chunk.retry_count,
                    connection_id=chunk.connection_id,
                    timestamp=chunk.last_activity_at,
                    error=chunk.last_error,
                )
            )

    def _emit(self, job: DownloadJob, errors: Optional[list[str]] = None) -> None:
        tracker = self._trackers.get(job.id)
        event = tracker.sample(job, errors=errors) if tracker else None
        if event:
            job.speed_bps = event.smoothed_speed_bps
            job.average_speed_bps = event.average_speed_bps
            job.peak_speed_bps = event.peak_speed_bps
            job.active_elapsed_seconds = event.active_elapsed_seconds
            job.wall_clock_seconds = event.wall_clock_seconds
            job.verification_duration_seconds = event.verification_duration_seconds
        if self.on_progress:
            self.on_progress(job, event)

    async def _run_job(self, job: DownloadJob, tracker: SpeedTelemetryTracker) -> None:
        if aiohttp is None:
            job.status = DownloadStatus.FAILED
            job.health_status = "degraded"
            job.error_message = "aiohttp package not installed in local Python environment"
            self.state.upsert_job(job)
            self._emit(job, [job.error_message])
            return

        controller = AdaptiveConnectionController(
            profile=job.profile,
            chunk_mode=job.chunk_mode,
            manual_chunks=job.requested_chunks,
            auto_adjust=job.auto_adjust_connections,
        )
        self._controllers[job.id] = controller
        self._slot_conditions[job.id] = asyncio.Condition()
        await self._acquire_job_slot(job.id)
        if job.id in self._cancel_flags:
            await self._release_job_slot(job.id)
            return

        self.bandwidth_manager.register_active_job(job.id, job.priority, job.speed_limit_bps)

        try:
            job.status = DownloadStatus.PROBING
            self.state.upsert_job(job)
            caps = await self.probe_server(job.url, timeout_seconds=job.connection_timeout_seconds)
            job.http_status = caps.http_status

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
            job.content_type = caps.content_type
            if not job.filename and caps.suggested_filename:
                job.filename = caps.suggested_filename

            target_path = resolve_confined_path(job.destination_dir, job.filename)
            part_path = target_path.with_suffix(target_path.suffix + ".turbofetch.part")

            if job.total_bytes and job.total_bytes > 0:
                if not part_path.exists():
                    with part_path.open("wb") as fh:
                        fh.truncate(job.total_bytes)
                elif part_path.stat().st_size != job.total_bytes:
                    with part_path.open("r+b") as fh:
                        fh.truncate(job.total_bytes)

            plan = controller.resolve_initial_plan(
                supports_ranges=caps.supports_ranges,
                content_length=caps.content_length,
                chunk_size_mode=job.chunk_size_mode,
                manual_chunk_size_kb=job.manual_chunk_size_kb,
            )
            budget = self.scheduler.connection_budget_for_job(job)
            job.effective_chunks = min(plan.effective_connections, budget) if caps.supports_ranges else 1
            if plan.constraint_notice:
                job.constraint_notice = plan.constraint_notice
            job.health_status = "healthy" if caps.supports_ranges else "single_stream"

            if not job.chunks:
                if caps.supports_ranges and caps.content_length:
                    job.chunks = controller.allocate_chunks(
                        caps.content_length,
                        plan.effective_connections,
                        min_chunk_bytes=65536 if job.chunk_mode == ChunkMode.MANUAL else controller.policy.min_chunk_bytes,
                        chunk_size_mode=job.chunk_size_mode,
                        manual_chunk_size_kb=job.manual_chunk_size_kb,
                    )
                else:
                    end = (caps.content_length - 1) if caps.content_length else 0
                    job.chunks = [ChunkRecord(chunk_index=0, start_byte=0, end_byte=end)]

                for c in job.chunks:
                    c.chunk_id = f"{job.id}:chunk_{c.chunk_index}"
                self.state.save_chunks(job.id, job.chunks)

            job.status = DownloadStatus.DOWNLOADING
            self.state.upsert_job(job)

            self._session_locks[job.id] = asyncio.Lock()
            session_box = [self._build_session(job.connection_timeout_seconds)]
            part_fh = part_path.open("r+b" if part_path.exists() else "w+b")
            try:
                pending = [c for c in job.chunks if c.status != ChunkStatus.COMPLETED]
                workers = [
                    asyncio.create_task(
                        self._download_chunk_guarded(session_box, job, chunk, part_fh, controller, tracker)
                    )
                    for chunk in pending
                ]
                await asyncio.gather(*workers)
                part_fh.flush()
                os.fsync(part_fh.fileno())
            finally:
                part_fh.close()
                await session_box[0].close()
                self._session_locks.pop(job.id, None)

            if job.id in self._cancel_flags:
                return

            job.status = DownloadStatus.VERIFYING
            job.active_connections = 0
            tracker.mark_verifying_start()
            self.state.upsert_job(job)
            self._emit(job)

            report = await asyncio.to_thread(
                verify_and_finalize_file,
                part_path,
                target_path,
                job.chunks,
                job.total_bytes,
                job.expected_sha256,
                job.supports_ranges,
                job.content_type,
            )
            job.verification_duration_seconds = tracker.mark_verifying_end()
            job.verification_status = report.verification_status
            job.actual_sha256 = report.actual_sha256

            if not report.ok:
                raise RuntimeError(report.message)

            known_completed = self.state.find_completed_with_sha256(exclude_job_id=job.id)
            org_outcome = await asyncio.to_thread(
                self.organizer.organize_verified_file,
                target_path,
                destination_root=job.destination_dir,
                filename=job.filename,
                url=job.url,
                mime_type=job.content_type,
                override_category=job.category,
                duplicate_policy=job.duplicate_action if job.duplicate_action != DuplicateAction.ASK else None,
                sha256_hex=job.actual_sha256,
                known_completed_records=known_completed,
            )
            job.category = org_outcome.category
            job.original_path = org_outcome.original_path
            job.organized_path = org_outcome.final_path
            if org_outcome.duplicate_action_taken == "ask":
                job.duplicate_status = "detected"
                job.constraint_notice = org_outcome.error
            elif org_outcome.duplicate_action_taken:
                job.duplicate_status = "resolved"
            if org_outcome.ok and org_outcome.final_path != org_outcome.original_path:
                self.state.record_organization(
                    job_id=job.id,
                    filename=job.filename,
                    category=org_outcome.category,
                    original_path=org_outcome.original_path,
                    organized_path=org_outcome.final_path,
                    matched_rule=org_outcome.matched_rule,
                    duplicate_action=org_outcome.duplicate_action_taken,
                )
            elif not org_outcome.ok and org_outcome.duplicate_action_taken != "ask":
                job.constraint_notice = org_outcome.error

            job.status = DownloadStatus.COMPLETED
            job.health_status = "healthy"
            job.speed_bps = 0.0
            self.state.upsert_job(job)
            self._emit(job)

        except asyncio.CancelledError:
            return
        except Exception as exc:
            job.status = DownloadStatus.FAILED
            job.health_status = "degraded"
            job.active_connections = 0
            job.speed_bps = 0.0
            job.error_message = str(exc)
            self.state.upsert_job(job)
            self._emit(job, [str(exc)])
        finally:
            self.bandwidth_manager.unregister_active_job(job.id)
            await self._release_job_slot(job.id)
            self._controllers.pop(job.id, None)

    async def _refresh_session(self, session_box: list["aiohttp.ClientSession"], job: DownloadJob) -> "aiohttp.ClientSession":
        lock = self._session_locks.setdefault(job.id, asyncio.Lock())
        async with lock:
            old_session = session_box[0]
            new_session = self._build_session(job.connection_timeout_seconds)
            session_box[0] = new_session
            if old_session is not None and not old_session.closed:
                asyncio.create_task(old_session.close())
            return new_session

    async def _download_chunk_guarded(
        self,
        session_box: list["aiohttp.ClientSession"],
        job: DownloadJob,
        chunk: ChunkRecord,
        part_fh: Any,
        controller: AdaptiveConnectionController,
        tracker: SpeedTelemetryTracker,
    ) -> None:
        chunk_lock = self._chunk_locks.setdefault((job.id, chunk.chunk_index), asyncio.Lock())
        slot_cond = self._slot_conditions.setdefault(job.id, asyncio.Condition())
        async with chunk_lock:
            async with slot_cond:
                while job.active_connections >= max(1, job.effective_chunks):
                    if job.id in self._cancel_flags:
                        return
                    await slot_cond.wait()
                job.active_connections += 1
            try:
                await self._download_chunk(session_box, job, chunk, part_fh, controller, tracker)
            finally:
                async with slot_cond:
                    job.active_connections = max(0, job.active_connections - 1)
                    slot_cond.notify_all()

    async def _write_at_offset(self, part_fh: Any, write_offset: int, payload: bytes) -> None:
        if hasattr(os, "pwrite"):
            await asyncio.to_thread(os.pwrite, part_fh.fileno(), payload, write_offset)
            return
        async with self._file_lock:
            part_fh.seek(write_offset)
            part_fh.write(payload)

    async def _download_chunk(
        self,
        session_box: list["aiohttp.ClientSession"],
        job: DownloadJob,
        chunk: ChunkRecord,
        part_fh: Any,
        controller: AdaptiveConnectionController,
        tracker: SpeedTelemetryTracker,
    ) -> None:
        pause_event = self._pause_events[job.id]
        max_attempts = max(1, job.max_retries + 1)
        chunk.connection_id = f"conn-{chunk.chunk_index + 1:02d}"
        attempt = 0
        network_recoveries = 0

        try:
            while attempt < max_attempts:
                await pause_event.wait()
                if job.id in self._cancel_flags:
                    chunk.status = ChunkStatus.CANCELLED
                    self.state.record_chunk_progress(job.id, chunk)
                    self._emit_chunk(job.id, chunk)
                    return

                if job.supports_ranges and chunk.downloaded_bytes >= chunk.total_bytes and chunk.total_bytes > 0:
                    chunk.status = ChunkStatus.COMPLETED
                    chunk.current_speed_bps = 0.0
                    self.state.record_chunk_progress(job.id, chunk)
                    self._emit_chunk(job.id, chunk)
                    return

                chunk.status = ChunkStatus.CONNECTING
                chunk.last_activity_at = time.time()
                self.state.record_chunk_progress(job.id, chunk)
                self._emit_chunk(job.id, chunk)

                headers: dict[str, str] = {}
                if job.supports_ranges and job.total_bytes:
                    headers["Range"] = f"bytes={chunk.remaining_start_byte}-{chunk.end_byte}"
                    validator = job.etag or job.last_modified
                    if validator and chunk.downloaded_bytes > 0:
                        headers["If-Range"] = validator
                elif chunk.downloaded_bytes > 0:
                    # Non-range stream retry restarts from byte 0; never double-count failed attempt bytes
                    chunk.downloaded_bytes = 0
                    job.downloaded_bytes = sum(c.downloaded_bytes for c in job.chunks)
                    self.state.record_chunk_progress(job.id, chunk)

                try:
                    session = session_box[0]
                    req_started = time.monotonic()
                    async with session.get(job.url, headers=headers, allow_redirects=True) as resp:
                        validate_public_http_url(str(resp.url))
                        rtt_ms = max(1.0, (time.monotonic() - req_started) * 1000.0)
                        chunk.http_status = resp.status
                        job.http_status = resp.status

                        if resp.status in (429, 503):
                            job.health_status = "throttled"
                            chunk.status = ChunkStatus.RETRYING
                            chunk.retry_count += 1
                            chunk.last_error = f"HTTP {resp.status} rate limit"
                            retry_after_raw = resp.headers.get("Retry-After")
                            retry_after = float(retry_after_raw) if retry_after_raw and retry_after_raw.isdigit() else None
                            recommended, delay = controller.evaluate_telemetry(
                                TelemetrySample(
                                    timestamp=asyncio.get_running_loop().time(),
                                    total_throughput_bps=job.speed_bps,
                                    active_connections=max(1, job.active_connections),
                                    avg_rtt_ms=rtt_ms,
                                    rate_limited_429=(resp.status == 429),
                                    service_unavailable_503=(resp.status == 503),
                                    retry_after_seconds=retry_after,
                                ),
                                job.supports_ranges,
                                job.total_bytes,
                            )
                            job.effective_chunks = recommended
                            if controller.last_constraint_notice:
                                job.constraint_notice = controller.last_constraint_notice
                            self.state.record_chunk_progress(job.id, chunk)
                            self._emit_chunk(job.id, chunk)
                            self.state.upsert_job(job)
                            attempt += 1
                            await asyncio.sleep(delay)
                            continue

                        if job.supports_ranges:
                            if resp.status == 200 and headers.get("If-Range"):
                                raise RuntimeError(
                                    "Remote file fingerprint changed during resume; restart transfer to prevent file corruption"
                                )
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

                        resp_ct = (resp.headers.get("Content-Type") or "").lower()
                        ext = Path(job.filename).suffix.lower()
                        if "text/html" in resp_ct and ext not in {".html", ".htm"}:
                            raise RuntimeError(
                                f"Origin returned HTML error/login page ({resp_ct}) instead of {job.filename}"
                            )

                        chunk.status = ChunkStatus.DOWNLOADING
                        job.health_status = "healthy" if job.supports_ranges else "single_stream"
                        write_offset = chunk.remaining_start_byte
                        window_start = time.monotonic()
                        window_bytes = 0

                        async for block in resp.content.iter_chunked(262144):
                            await pause_event.wait()
                            if job.id in self._cancel_flags:
                                chunk.status = ChunkStatus.CANCELLED
                                self.state.record_chunk_progress(job.id, chunk)
                                self._emit_chunk(job.id, chunk)
                                return

                            await self.bandwidth_manager.throttle(job.id, len(block))
                            self.bandwidth_manager.update_job_observed_rate(job.id, job.speed_bps)

                            payload = block
                            if job.supports_ranges and job.total_bytes:
                                remaining_for_chunk = max(0, (chunk.end_byte - write_offset) + 1)
                                if remaining_for_chunk == 0:
                                    break
                                if len(payload) > remaining_for_chunk:
                                    payload = payload[:remaining_for_chunk]

                            await self._write_at_offset(part_fh, write_offset, payload)
                            write_offset += len(payload)
                            chunk.downloaded_bytes += len(payload)
                            job.downloaded_bytes = sum(c.downloaded_bytes for c in job.chunks)
                            tracker.record_bytes(len(payload))

                            window_bytes += len(payload)
                            now_mono = time.monotonic()
                            if now_mono - window_start >= 0.25:
                                chunk.current_speed_bps = window_bytes / (now_mono - window_start)
                                chunk.last_activity_at = time.time()
                                window_start = now_mono
                                window_bytes = 0
                                if job.auto_adjust_connections and job.chunk_mode == ChunkMode.AUTOMATIC:
                                    recommended, _ = controller.evaluate_telemetry(
                                        TelemetrySample(
                                            timestamp=asyncio.get_running_loop().time(),
                                            total_throughput_bps=job.speed_bps,
                                            active_connections=max(1, job.active_connections),
                                            avg_rtt_ms=rtt_ms,
                                        ),
                                        job.supports_ranges,
                                        job.total_bytes,
                                    )
                                    if recommended != job.effective_chunks:
                                        job.effective_chunks = recommended
                                        slot_cond = self._slot_conditions.get(job.id)
                                        if slot_cond:
                                            async with slot_cond:
                                                slot_cond.notify_all()
                                self.state.record_chunk_progress(job.id, chunk)
                                self._emit_chunk(job.id, chunk)
                                self._emit(job)

                        # Verify exact byte count for ranged chunks before marking COMPLETED
                        if job.supports_ranges and chunk.downloaded_bytes != chunk.total_bytes:
                            raise RuntimeError(
                                f"Chunk {chunk.chunk_index} ended prematurely ({chunk.downloaded_bytes}/{chunk.total_bytes} bytes)"
                            )

                        chunk.status = ChunkStatus.COMPLETED
                        chunk.current_speed_bps = 0.0
                        chunk.last_error = None
                        chunk.last_activity_at = time.time()
                        self.state.record_chunk_progress(job.id, chunk)
                        self._emit_chunk(job.id, chunk)
                        self._emit(job)
                        return

                except Exception as exc:
                    is_net_switch = self._is_network_switch_error(exc)
                    chunk.retry_count += 1
                    chunk.last_error = str(exc)
                    chunk.current_speed_bps = 0.0
                    chunk.last_activity_at = time.time()
                    job.retry_count += 1

                    if is_net_switch and network_recoveries < 6:
                        network_recoveries += 1
                        recovered = await self._wait_for_network_recovery(job, chunk, pause_event)
                        if recovered:
                            await self._refresh_session(session_box, job)
                            chunk.last_error = "Network restored; continuing download from saved byte offset"
                            job.health_status = "healthy"
                            self.state.record_chunk_progress(job.id, chunk)
                            self._emit_chunk(job.id, chunk)
                            continue

                    attempt += 1
                    if attempt >= max_attempts:
                        chunk.status = ChunkStatus.FAILED
                        self.state.record_chunk_progress(job.id, chunk)
                        self._emit_chunk(job.id, chunk)
                        self._emit(job, [str(exc)])
                        raise

                    chunk.status = ChunkStatus.RETRYING
                    job.health_status = "retrying"
                    self.state.record_chunk_progress(job.id, chunk)
                    self._emit_chunk(job.id, chunk)
                    self._emit(job, [str(exc)])
                    await asyncio.sleep(min(0.5 * (2 ** (attempt - 1)), 16.0))
        finally:
            self.state.record_chunk_progress(job.id, chunk)
            self.state.upsert_job(job)
