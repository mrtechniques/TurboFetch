from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Optional, Tuple

from .models import (
    ChunkAllocationPlan,
    ChunkMode,
    ChunkRecord,
    ChunkSizeMode,
    DownloadJob,
    DownloadProfile,
    ResourceFingerprint,
)

_CONTENT_RANGE_RE = re.compile(
    r"^bytes\s+(?P<start>\d+)-(?P<end>\d+)/(?P<total>\d+|\*)$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ProfilePolicy:
    min_connections: int
    max_connections: int
    initial_connections: int
    min_chunk_bytes: int
    max_cpu_percent: float
    max_memory_percent: float
    scale_up_step: int
    scale_down_factor: float


PROFILE_POLICIES: dict[DownloadProfile, ProfilePolicy] = {
    DownloadProfile.MAX_SPEED: ProfilePolicy(
        min_connections=4,
        max_connections=64,
        initial_connections=8,
        min_chunk_bytes=512 * 1024,  # 512 KiB minimum chunk
        max_cpu_percent=90.0,
        max_memory_percent=88.0,
        scale_up_step=4,
        scale_down_factor=0.6,
    ),
    DownloadProfile.BALANCED: ProfilePolicy(
        min_connections=4,
        max_connections=16,
        initial_connections=4,
        min_chunk_bytes=1024 * 1024,  # 1 MiB minimum chunk
        max_cpu_percent=65.0,
        max_memory_percent=75.0,
        scale_up_step=2,
        scale_down_factor=0.5,
    ),
}


@dataclass
class TelemetrySample:
    timestamp: float
    total_throughput_bps: float
    active_connections: int
    avg_rtt_ms: float
    error_count: int = 0
    rate_limited_429: bool = False
    service_unavailable_503: bool = False
    retry_after_seconds: Optional[float] = None
    cpu_percent: float = 20.0
    memory_percent: float = 35.0


class AdaptiveConnectionController:
    """
    Adaptive & Manual concurrency controller for segmented HTTP Range downloads.

    - Automatic mode: scales within 4-64 (Maximum Speed) or 4-16 (Balanced).
    - Manual mode: respects user-selected 1-64 connections unless server Range
      support, file size, throttling (429/503), or device resource limits require
      a safer lower bound, informing the caller via constraint_notice.
    """

    def __init__(
        self,
        profile: DownloadProfile,
        chunk_mode: ChunkMode = ChunkMode.AUTOMATIC,
        manual_chunks: int = 8,
        auto_adjust: bool = True,
    ) -> None:
        self.profile = profile
        self.policy = PROFILE_POLICIES[profile]
        self.chunk_mode = chunk_mode
        self.manual_chunks = max(1, min(64, manual_chunks))
        self.auto_adjust = auto_adjust
        self.current_connections = (
            self.manual_chunks if chunk_mode == ChunkMode.MANUAL else self.policy.initial_connections
        )
        self.last_constraint_notice: Optional[str] = None
        self._last_per_conn_bps: float = 0.0
        self._cooldown_until: float = 0.0

    def resolve_initial_plan(
        self,
        supports_ranges: bool,
        content_length: Optional[int],
        chunk_size_mode: ChunkSizeMode = ChunkSizeMode.AUTOMATIC,
        manual_chunk_size_kb: int = 1024,
    ) -> ChunkAllocationPlan:
        requested = self.manual_chunks if self.chunk_mode == ChunkMode.MANUAL else self.policy.initial_connections
        floor_bytes = (
            max(64 * 1024, manual_chunk_size_kb * 1024)
            if chunk_size_mode == ChunkSizeMode.MANUAL
            else (64 * 1024 if self.chunk_mode == ChunkMode.MANUAL else self.policy.min_chunk_bytes)
        )

        if not supports_ranges or content_length is None or content_length <= 0:
            self.current_connections = 1
            notice = (
                f"Requested {requested} chunks, but origin server does not advertise byte-range support; using 1 stream."
                if requested > 1
                else None
            )
            self.last_constraint_notice = notice
            return ChunkAllocationPlan(
                effective_connections=1,
                requested_connections=requested,
                chunk_size_bytes=content_length or 0,
                clamped=(requested > 1),
                constraint_notice=notice,
            )

        max_feasible = max(1, content_length // floor_bytes)

        if self.chunk_mode == ChunkMode.MANUAL:
            effective = max(1, min(requested, max_feasible, 64))
            clamped = effective < requested
            notice = (
                f"Requested {requested} connections, safely reduced to {effective} to fit {content_length} bytes above {floor_bytes // 1024} KiB chunk floor."
                if clamped
                else None
            )
            self.current_connections = effective
            self.last_constraint_notice = notice
            return ChunkAllocationPlan(
                effective_connections=effective,
                requested_connections=requested,
                chunk_size_bytes=max(1, content_length // effective),
                clamped=clamped,
                constraint_notice=notice,
            )

        bounded = min(self.policy.initial_connections, max_feasible, self.policy.max_connections)
        effective = max(min(self.policy.min_connections, max_feasible), bounded)
        if max_feasible == 1:
            effective = 1
        self.current_connections = effective
        self.last_constraint_notice = None
        return ChunkAllocationPlan(
            effective_connections=effective,
            requested_connections=effective,
            chunk_size_bytes=max(1, content_length // effective),
            clamped=False,
            constraint_notice=None,
        )

    def initial_connection_count(
        self,
        supports_ranges: bool,
        content_length: Optional[int],
    ) -> int:
        return self.resolve_initial_plan(supports_ranges, content_length).effective_connections

    def evaluate_telemetry(
        self,
        sample: TelemetrySample,
        supports_ranges: bool,
        content_length: Optional[int],
    ) -> Tuple[int, float]:
        """
        Evaluate recent network and device telemetry.
        Returns (recommended_connections, backoff_delay_seconds).
        """
        if not supports_ranges or content_length is None or content_length <= 0:
            self.current_connections = 1
            return 1, 0.0

        now = sample.timestamp or time.monotonic()
        min_floor = 1 if self.chunk_mode == ChunkMode.MANUAL else self.policy.min_connections

        # Always respect explicit server throttling (HTTP 429 / 503), even in Manual Mode
        if sample.rate_limited_429 or sample.service_unavailable_503:
            reduced = max(min_floor, int(self.current_connections * self.policy.scale_down_factor))
            self.current_connections = reduced
            delay = sample.retry_after_seconds if sample.retry_after_seconds is not None else 5.0
            delay = max(1.0, min(delay, 60.0))
            self._cooldown_until = now + max(delay, 10.0)
            self.last_constraint_notice = (
                f"Origin server throttled requests (HTTP 429/503); reduced active connections to {reduced}."
            )
            return self.current_connections, delay

        # Resource pressure check (CPU / Memory)
        if sample.cpu_percent > self.policy.max_cpu_percent or sample.memory_percent > self.policy.max_memory_percent:
            self.current_connections = max(min_floor, self.current_connections - 2)
            self.last_constraint_notice = (
                f"Device CPU/memory ceiling reached; capped active connections at {self.current_connections}."
            )
            return self.current_connections, 0.0

        # Error burst backoff
        if sample.error_count >= 2:
            self.current_connections = max(min_floor, int(self.current_connections * self.policy.scale_down_factor))
            self._cooldown_until = now + 8.0
            return self.current_connections, 1.5

        if not self.auto_adjust or self.chunk_mode == ChunkMode.MANUAL:
            return self.current_connections, 0.0

        if now < self._cooldown_until:
            return self.current_connections, 0.0

        active = max(1, sample.active_connections)
        per_conn_bps = sample.total_throughput_bps / active
        max_feasible = max(1, content_length // self.policy.min_chunk_bytes)
        upper_bound = min(self.policy.max_connections, max_feasible)

        if self._last_per_conn_bps > 0 and per_conn_bps < self._last_per_conn_bps * 0.55 and sample.avg_rtt_ms > 250:
            self.current_connections = max(self.policy.min_connections, self.current_connections - 1)
        elif sample.avg_rtt_ms < 220 and self.current_connections < upper_bound:
            self.current_connections = min(upper_bound, self.current_connections + self.policy.scale_up_step)

        self._last_per_conn_bps = per_conn_bps
        return self.current_connections, 0.0

    @staticmethod
    def allocate_chunks(
        content_length: int,
        connections: int,
        min_chunk_bytes: int = 65536,
        chunk_size_mode: ChunkSizeMode = ChunkSizeMode.AUTOMATIC,
        manual_chunk_size_kb: int = 1024,
    ) -> list[ChunkRecord]:
        """
        Partition [0, content_length - 1] into strictly contiguous, non-overlapping byte ranges.
        """
        if content_length <= 0:
            return []

        if chunk_size_mode == ChunkSizeMode.MANUAL and manual_chunk_size_kb > 0:
            target_size = max(65536, manual_chunk_size_kb * 1024)
            # Keep total chunk records bounded cleanly so metadata stays fast while respecting manual size
            chunk_count = max(1, min(256, (content_length + target_size - 1) // target_size))
        else:
            chunk_count = max(1, min(connections, max(1, content_length // max(1, min_chunk_bytes))))

        base_size = content_length // chunk_count
        remainder = content_length % chunk_count

        chunks: list[ChunkRecord] = []
        cursor = 0
        for idx in range(chunk_count):
            size = base_size + (1 if idx < remainder else 0)
            end = cursor + size - 1
            chunks.append(ChunkRecord(chunk_index=idx, start_byte=cursor, end_byte=end))
            cursor = end + 1
        return chunks

    @staticmethod
    def apply_safe_runtime_config(
        job: DownloadJob,
        *,
        chunk_mode: Optional[ChunkMode] = None,
        requested_chunks: Optional[int] = None,
        speed_limit_bps: Optional[int] = None,
        max_retries: Optional[int] = None,
        connection_timeout_seconds: Optional[int] = None,
        auto_adjust_connections: Optional[bool] = None,
    ) -> Optional[str]:
        """
        Safely apply configuration changes to an active download without altering
        existing chunk byte boundaries or invalidating completed chunks.
        """
        boundary_preserving_notice: Optional[str] = None

        if speed_limit_bps is not None:
            job.speed_limit_bps = max(0, speed_limit_bps)
        if max_retries is not None:
            job.max_retries = max(0, min(20, max_retries))
        if connection_timeout_seconds is not None:
            job.connection_timeout_seconds = max(5, min(120, connection_timeout_seconds))
        if auto_adjust_connections is not None:
            job.auto_adjust_connections = auto_adjust_connections

        if chunk_mode is not None and chunk_mode != job.chunk_mode:
            job.chunk_mode = chunk_mode
            boundary_preserving_notice = (
                "Chunk control mode updated safely; completed chunks and existing segment boundaries remain intact."
            )

        if requested_chunks is not None:
            clamped = max(1, min(64, requested_chunks))
            if clamped != job.requested_chunks:
                job.requested_chunks = clamped
                boundary_preserving_notice = (
                    f"Connection target updated to {clamped}; active and completed chunk boundaries preserved."
                )

        if boundary_preserving_notice:
            job.constraint_notice = boundary_preserving_notice

        return boundary_preserving_notice

    @staticmethod
    def validate_content_range(
        header_value: Optional[str],
        expected_start: int,
        expected_end: int,
        expected_total: Optional[int],
    ) -> bool:
        """Verify HTTP 206 Content-Range matches the requested byte segment before writing."""
        if not header_value:
            return False
        match = _CONTENT_RANGE_RE.match(header_value.strip())
        if not match:
            return False

        start = int(match.group("start"))
        end = int(match.group("end"))
        total_raw = match.group("total")

        if start != expected_start or end > expected_end or end < start:
            return False

        if expected_total is not None and total_raw != "*":
            if int(total_raw) != expected_total:
                return False

        return True

    @staticmethod
    def should_invalidate_chunks(
        previous: ResourceFingerprint,
        current: ResourceFingerprint,
    ) -> bool:
        """Return True if remote resource changed and existing partial chunks must be discarded."""
        return not previous.is_compatible_with(current)
