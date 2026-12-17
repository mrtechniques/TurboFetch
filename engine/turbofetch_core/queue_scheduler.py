from __future__ import annotations

import asyncio
import shutil
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional

from .models import DownloadJob, DownloadStatus, QueuePriority

PRIORITY_BASE_SCORE: dict[QueuePriority, float] = {
    QueuePriority.HIGH: 300.0,
    QueuePriority.NORMAL: 100.0,
    QueuePriority.LOW: 10.0,
}


@dataclass
class QueueConfig:
    max_concurrent_downloads: int = 3
    max_total_connections: int = 64
    max_queued_downloads: int = 200
    min_free_disk_mb: int = 100
    queue_paused: bool = False
    auto_start_queue: bool = True
    schedule_enabled: bool = False
    schedule_start_hhmm: str = "01:00"
    schedule_end_hhmm: str = "06:00"
    schedule_pause_outside_window: bool = True
    aging_boost_per_minute: float = 5.0


def check_storage_capacity(destination_dir: str, required_bytes: Optional[int], min_free_mb: int = 100) -> tuple[bool, Optional[str]]:
    """
    Verify destination volume has sufficient disk space before starting or queuing.
    Uses parent directories cleanly when target subdir hasn't been created yet.
    """
    try:
        candidate = Path(destination_dir).expanduser().resolve()
        probe = candidate
        while not probe.exists() and probe.parent != probe:
            probe = probe.parent
        usage = shutil.disk_usage(probe)
        reserve = max(0, min_free_mb) * 1024 * 1024
        needed = (required_bytes or 0) + reserve
        if usage.free < needed:
            free_mb = usage.free // (1024 * 1024)
            need_mb = needed // (1024 * 1024)
            return False, f"Insufficient disk space at {probe}: {free_mb} MB free, requires at least {need_mb} MB."
        return True, None
    except OSError:
        return True, None


def is_within_hhmm_window(start_hhmm: str, end_hhmm: str, local_dt: Optional[datetime] = None) -> bool:
    """
    Evaluate HH:MM window in the device's local timezone. Supports overnight wrap (e.g., 23:00 -> 06:00).
    """
    dt = local_dt or datetime.now().astimezone()
    try:
        sh, sm = [int(x) for x in start_hhmm.split(":", 1)]
        eh, em = [int(x) for x in end_hhmm.split(":", 1)]
    except Exception:
        return True

    now_mins = dt.hour * 60 + dt.minute
    start_mins = sh * 60 + sm
    end_mins = eh * 60 + em
    if start_mins == end_mins:
        return True
    if start_mins < end_mins:
        return start_mins <= now_mins < end_mins
    return now_mins >= start_mins or now_mins < end_mins


class SmartQueueScheduler:
    """
    Unified priority-aware queue scheduler integrated directly into TurboFetchEngine.
    - Separates simultaneous file slots (max_concurrent_downloads) from per-file chunk counts.
    - Applies anti-starvation aging to lower-priority tasks waiting in the queue.
    - Prevents duplicate execution via running_ids tracking.
    - Respects queue pause, per-job scheduled_for timestamps, and local-timezone schedules.
    """

    def __init__(self, config: Optional[QueueConfig] = None) -> None:
        self.config = config or QueueConfig()
        self.jobs: dict[str, DownloadJob] = {}
        self.running_ids: set[str] = set()
        self.condition = asyncio.Condition()
        self._seq_counter = 0

    def update_config(
        self,
        *,
        max_concurrent_downloads: Optional[int] = None,
        max_total_connections: Optional[int] = None,
        max_queued_downloads: Optional[int] = None,
        queue_paused: Optional[bool] = None,
        auto_start_queue: Optional[bool] = None,
        schedule_enabled: Optional[bool] = None,
        schedule_start_hhmm: Optional[str] = None,
        schedule_end_hhmm: Optional[str] = None,
        schedule_pause_outside_window: Optional[bool] = None,
    ) -> None:
        if max_concurrent_downloads is not None:
            self.config.max_concurrent_downloads = max(1, min(12, max_concurrent_downloads))
        if max_total_connections is not None:
            self.config.max_total_connections = max(1, min(256, max_total_connections))
        if max_queued_downloads is not None:
            self.config.max_queued_downloads = max(1, min(2000, max_queued_downloads))
        if queue_paused is not None:
            self.config.queue_paused = queue_paused
        if auto_start_queue is not None:
            self.config.auto_start_queue = auto_start_queue
        if schedule_enabled is not None:
            self.config.schedule_enabled = schedule_enabled
        if schedule_start_hhmm is not None:
            self.config.schedule_start_hhmm = schedule_start_hhmm
        if schedule_end_hhmm is not None:
            self.config.schedule_end_hhmm = schedule_end_hhmm
        if schedule_pause_outside_window is not None:
            self.config.schedule_pause_outside_window = schedule_pause_outside_window

    async def notify(self) -> None:
        async with self.condition:
            self.condition.notify_all()

    def register_job(self, job: DownloadJob, *, enforce_limits: bool = True) -> None:
        now = time.time()
        if job.queue_added_at is None:
            job.queue_added_at = now
        if job.queue_position <= 0:
            self._seq_counter += 1
            max_existing = max((j.queue_position for j in self.jobs.values()), default=0)
            job.queue_position = max(max_existing + 1, self._seq_counter)

        if enforce_limits and job.id not in self.jobs:
            queued_count = sum(
                1 for j in self.jobs.values() if j.status in (DownloadStatus.QUEUED, DownloadStatus.PAUSED)
            )
            if queued_count >= self.config.max_queued_downloads:
                raise ValueError(
                    f"Queue capacity limit reached ({self.config.max_queued_downloads} queued downloads)."
                )
            ok_disk, disk_err = check_storage_capacity(
                job.destination_dir, job.total_bytes, self.config.min_free_disk_mb
            )
            if not ok_disk and disk_err:
                raise ValueError(disk_err)

        self.jobs[job.id] = job

    def unregister_job(self, job_id: str) -> None:
        self.jobs.pop(job_id, None)
        self.running_ids.discard(job_id)

    def effective_score(self, job: DownloadJob, now_ts: Optional[float] = None) -> float:
        """
        Compute dispatch priority score combining explicit priority tier + anti-starvation wait boost,
        with tiny tie-breaker preferring earlier queue positions.
        """
        ts = now_ts if now_ts is not None else time.time()
        base = PRIORITY_BASE_SCORE.get(job.priority, 100.0)
        waited_minutes = max(0.0, (ts - (job.queue_added_at or ts)) / 60.0)
        aging_boost = waited_minutes * self.config.aging_boost_per_minute
        position_tiebreak = max(0.0, 1.0 / max(1, job.queue_position))
        return base + aging_boost + position_tiebreak

    def is_job_eligible_now(
        self,
        job: DownloadJob,
        *,
        local_dt: Optional[datetime] = None,
        now_ts: Optional[float] = None,
        bypass_schedule: bool = False,
    ) -> bool:
        if job.status != DownloadStatus.QUEUED:
            return False
        if self.config.queue_paused:
            return False
        if not bypass_schedule and self.config.schedule_enabled and self.config.schedule_pause_outside_window:
            if not is_within_hhmm_window(
                self.config.schedule_start_hhmm, self.config.schedule_end_hhmm, local_dt=local_dt
            ):
                return False
        if not bypass_schedule and job.scheduled_for:
            try:
                sched_dt = datetime.fromisoformat(job.scheduled_for.replace("Z", "+00:00"))
                cur_dt = local_dt or datetime.now().astimezone()
                if sched_dt.tzinfo is None:
                    sched_dt = sched_dt.replace(tzinfo=cur_dt.tzinfo)
                if cur_dt < sched_dt:
                    return False
            except Exception:
                pass
        return True

    def next_dispatchable_job(self, now_ts: Optional[float] = None, local_dt: Optional[datetime] = None) -> Optional[DownloadJob]:
        if len(self.running_ids) >= self.config.max_concurrent_downloads:
            return None
        if self.config.queue_paused:
            return None

        candidates = [
            j
            for j in self.jobs.values()
            if j.id not in self.running_ids and self.is_job_eligible_now(j, local_dt=local_dt, now_ts=now_ts)
        ]
        if not candidates:
            return None

        candidates.sort(
            key=lambda j: (-self.effective_score(j, now_ts=now_ts), j.queue_position, j.queue_added_at or 0.0)
        )
        return candidates[0]

    def can_run_now(self, job_id: str, now_ts: Optional[float] = None, local_dt: Optional[datetime] = None) -> bool:
        if job_id in self.running_ids:
            return True
        next_job = self.next_dispatchable_job(now_ts=now_ts, local_dt=local_dt)
        return next_job is not None and next_job.id == job_id

    async def acquire_slot(self, job_id: str, cancel_flags: set[str], bypass_schedule: bool = False) -> bool:
        async with self.condition:
            while True:
                if job_id in cancel_flags:
                    return False
                job = self.jobs.get(job_id)
                if not job:
                    return False
                if job_id in self.running_ids:
                    return True

                if len(self.running_ids) < self.config.max_concurrent_downloads and not self.config.queue_paused:
                    if bypass_schedule:
                        if job.status in (DownloadStatus.QUEUED, DownloadStatus.PROBING, DownloadStatus.DOWNLOADING):
                            self.running_ids.add(job_id)
                            return True
                    else:
                        next_job = self.next_dispatchable_job()
                        if next_job is not None and next_job.id == job_id:
                            self.running_ids.add(job_id)
                            return True

                try:
                    await asyncio.wait_for(self.condition.wait(), timeout=1.0)
                except asyncio.TimeoutError:
                    continue

    async def release_slot(self, job_id: str) -> None:
        async with self.condition:
            self.running_ids.discard(job_id)
            self.condition.notify_all()

    def reorder_jobs(self, ordered_ids: list[str]) -> list[DownloadJob]:
        pos = 1
        seen: set[str] = set()
        for jid in ordered_ids:
            if jid in self.jobs and jid not in seen:
                self.jobs[jid].queue_position = pos
                pos += 1
                seen.add(jid)
        for j in sorted(self.jobs.values(), key=lambda x: x.queue_position):
            if j.id not in seen:
                j.queue_position = pos
                pos += 1
        return self.list_ordered()

    def set_priority(self, job_id: str, priority: QueuePriority) -> Optional[DownloadJob]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        job.priority = priority
        return job

    def connection_budget_for_job(self, job: DownloadJob) -> int:
        """
        Keep per-file connections independent from concurrent queue slots while enforcing
        the optional global max_total_connections ceiling cleanly.
        """
        requested = max(1, min(64, job.requested_chunks))
        active_peers = max(1, len(self.running_ids))
        per_job_ceiling = max(1, self.config.max_total_connections // active_peers)
        return max(1, min(requested, per_job_ceiling))

    def list_ordered(self) -> list[DownloadJob]:
        return sorted(self.jobs.values(), key=lambda j: (j.queue_position, -(PRIORITY_BASE_SCORE.get(j.priority, 100.0))))

    def recover_interrupted_jobs(self, stored_jobs: list[DownloadJob]) -> list[DownloadJob]:
        """
        Restore queue state after application restart. Any job interrupted in probing/downloading/verifying
        is returned to QUEUED while preserving chunk progress so incomplete chunks resume seamlessly.
        """
        restored: list[DownloadJob] = []
        for job in stored_jobs:
            if job.status in (DownloadStatus.PROBING, DownloadStatus.DOWNLOADING, DownloadStatus.VERIFYING):
                job.status = DownloadStatus.QUEUED
                job.active_connections = 0
                job.speed_bps = 0.0
                job.health_status = "resumed_after_restart"
                restored.append(job)
            self.register_job(job, enforce_limits=False)
        return restored
