from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from typing import Optional

from .models import ChunkStatus, DownloadJob, DownloadStatus


@dataclass(frozen=True)
class SpeedSample:
    timestamp: float
    speed_bps: float
    downloaded_bytes: int
    active_connections: int


@dataclass(frozen=True)
class DownloadMetricsEvent:
    download_id: str
    timestamp: float
    downloaded_bytes: int
    total_bytes: Optional[int]
    remaining_bytes: Optional[int]
    completion_percent: Optional[float]
    instantaneous_speed_bps: float
    smoothed_speed_bps: float
    average_speed_bps: float
    peak_speed_bps: float
    eta_seconds: Optional[float]
    active_elapsed_seconds: float
    wall_clock_seconds: float
    verification_duration_seconds: float
    active_connections: int
    configured_chunks: int
    completed_chunks: int
    active_chunks: int
    pending_chunks: int
    retrying_chunks: int
    failed_chunks: int
    profile: str
    status: str
    health_status: str
    http_status: Optional[int]
    errors: list[str] = field(default_factory=list)


class SpeedTelemetryTracker:
    """
    Computes rolling-window instantaneous speed, EMA-smoothed speed, average speed,
    peak speed, and reliable ETA while strictly excluding paused intervals from
    active download duration.
    """

    def __init__(self, window_seconds: float = 5.0, ema_alpha: float = 0.3) -> None:
        self.window_seconds = window_seconds
        self.ema_alpha = ema_alpha
        self._byte_events: deque[tuple[float, int]] = deque()
        self._smoothed_bps: float = 0.0
        self._peak_bps: float = 0.0
        self._started_at: Optional[float] = None
        self._active_started_at: Optional[float] = None
        self._accumulated_active_seconds: float = 0.0
        self._paused: bool = False
        self._verification_started_at: Optional[float] = None
        self._verification_duration: float = 0.0
        self.history: deque[SpeedSample] = deque(maxlen=60)

    def mark_started(self, now: Optional[float] = None) -> None:
        ts = now if now is not None else time.monotonic()
        if self._started_at is None:
            self._started_at = ts
        if not self._paused and self._active_started_at is None:
            self._active_started_at = ts

    def mark_paused(self, now: Optional[float] = None) -> None:
        ts = now if now is not None else time.monotonic()
        if not self._paused and self._active_started_at is not None:
            self._accumulated_active_seconds += max(0.0, ts - self._active_started_at)
            self._active_started_at = None
        self._paused = True
        self._byte_events.clear()
        self._smoothed_bps = 0.0

    def mark_resumed(self, now: Optional[float] = None) -> None:
        ts = now if now is not None else time.monotonic()
        if self._paused:
            self._paused = False
            self._active_started_at = ts

    def mark_verifying_start(self, now: Optional[float] = None) -> None:
        ts = now if now is not None else time.monotonic()
        if not self._paused and self._active_started_at is not None:
            self._accumulated_active_seconds += max(0.0, ts - self._active_started_at)
            self._active_started_at = None
        self._verification_started_at = ts

    def mark_verifying_end(self, now: Optional[float] = None) -> float:
        ts = now if now is not None else time.monotonic()
        if self._verification_started_at is not None:
            self._verification_duration = max(0.0, ts - self._verification_started_at)
            self._verification_started_at = None
        return self._verification_duration

    def record_bytes(self, byte_count: int, now: Optional[float] = None) -> None:
        if byte_count <= 0:
            return
        ts = now if now is not None else time.monotonic()
        self.mark_started(ts)
        self._byte_events.append((ts, byte_count))
        self._prune_window(ts)

    def _prune_window(self, now: float) -> None:
        cutoff = now - self.window_seconds
        while self._byte_events and self._byte_events[0][0] < cutoff:
            self._byte_events.popleft()

    def active_elapsed_seconds(self, now: Optional[float] = None) -> float:
        ts = now if now is not None else time.monotonic()
        extra = (ts - self._active_started_at) if (not self._paused and self._active_started_at is not None) else 0.0
        return max(0.0, self._accumulated_active_seconds + extra)

    def wall_clock_seconds(self, now: Optional[float] = None) -> float:
        ts = now if now is not None else time.monotonic()
        if self._started_at is None:
            return 0.0
        return max(0.0, ts - self._started_at)

    def compute_instantaneous_bps(self, now: Optional[float] = None) -> float:
        ts = now if now is not None else time.monotonic()
        self._prune_window(ts)
        if not self._byte_events:
            return 0.0
        total_bytes = sum(b for _, b in self._byte_events)
        span = max(0.5, min(self.window_seconds, ts - self._byte_events[0][0] if len(self._byte_events) > 1 else 1.0))
        return total_bytes / span

    def sample(self, job: DownloadJob, now: Optional[float] = None, errors: Optional[list[str]] = None) -> DownloadMetricsEvent:
        ts = now if now is not None else time.monotonic()
        instant_bps = 0.0 if self._paused or job.status != DownloadStatus.DOWNLOADING else self.compute_instantaneous_bps(ts)

        if job.status != DownloadStatus.DOWNLOADING or self._paused:
            self._smoothed_bps = 0.0
        elif self._smoothed_bps == 0.0:
            self._smoothed_bps = instant_bps
        else:
            self._smoothed_bps = (self.ema_alpha * instant_bps) + ((1.0 - self.ema_alpha) * self._smoothed_bps)

        if self._smoothed_bps > self._peak_bps:
            self._peak_bps = self._smoothed_bps

        active_elapsed = self.active_elapsed_seconds(ts)
        wall_clock = self.wall_clock_seconds(ts)
        avg_bps = (job.downloaded_bytes / active_elapsed) if active_elapsed > 0.1 and job.downloaded_bytes > 0 else 0.0

        remaining_bytes: Optional[int] = None
        pct: Optional[float] = None
        eta_sec: Optional[float] = None

        if job.total_bytes is not None and job.total_bytes > 0:
            remaining_bytes = max(0, job.total_bytes - job.downloaded_bytes)
            pct = min(100.0, (job.downloaded_bytes / job.total_bytes) * 100.0)
            if self._smoothed_bps > 1.0 and job.status == DownloadStatus.DOWNLOADING:
                eta_sec = remaining_bytes / self._smoothed_bps

        completed_chunks = sum(1 for c in job.chunks if c.status == ChunkStatus.COMPLETED)
        active_chunks = sum(1 for c in job.chunks if c.status in (ChunkStatus.CONNECTING, ChunkStatus.DOWNLOADING))
        pending_chunks = sum(1 for c in job.chunks if c.status == ChunkStatus.PENDING)
        retrying_chunks = sum(1 for c in job.chunks if c.status == ChunkStatus.RETRYING)
        failed_chunks = sum(1 for c in job.chunks if c.status == ChunkStatus.FAILED)

        self.history.append(
            SpeedSample(
                timestamp=ts,
                speed_bps=self._smoothed_bps,
                downloaded_bytes=job.downloaded_bytes,
                active_connections=job.active_connections,
            )
        )

        return DownloadMetricsEvent(
            download_id=job.id,
            timestamp=ts,
            downloaded_bytes=job.downloaded_bytes,
            total_bytes=job.total_bytes,
            remaining_bytes=remaining_bytes,
            completion_percent=pct,
            instantaneous_speed_bps=instant_bps,
            smoothed_speed_bps=self._smoothed_bps,
            average_speed_bps=avg_bps,
            peak_speed_bps=self._peak_bps,
            eta_seconds=eta_sec,
            active_elapsed_seconds=active_elapsed,
            wall_clock_seconds=wall_clock,
            verification_duration_seconds=self._verification_duration,
            active_connections=job.active_connections,
            configured_chunks=job.requested_chunks,
            completed_chunks=completed_chunks,
            active_chunks=active_chunks,
            pending_chunks=pending_chunks,
            retrying_chunks=retrying_chunks,
            failed_chunks=failed_chunks,
            profile=job.profile.value,
            status=job.status.value,
            health_status=job.health_status,
            http_status=job.http_status,
            errors=errors or [],
        )
