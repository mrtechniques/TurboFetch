from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Optional, Tuple

from .models import ChunkRecord, DownloadProfile, ResourceFingerprint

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
    Adaptive concurrency controller for segmented HTTP Range downloads.

    Enforces profile connection bounds (4-64 for Maximum Speed, 4-16 for Balanced),
    falls back cleanly to single-stream when Range is unsupported, backs off on
    HTTP 429/503 or rising error rates, and scales down if marginal throughput
    per connection drops (avoiding socket saturation).
    """

    def __init__(self, profile: DownloadProfile) -> None:
        self.profile = profile
        self.policy = PROFILE_POLICIES[profile]
        self.current_connections = self.policy.initial_connections
        self._last_per_conn_bps: float = 0.0
        self._cooldown_until: float = 0.0

    def initial_connection_count(
        self,
        supports_ranges: bool,
        content_length: Optional[int],
    ) -> int:
        if not supports_ranges or content_length is None or content_length <= 0:
            self.current_connections = 1
            return 1

        max_feasible_by_size = max(1, content_length // self.policy.min_chunk_bytes)
        if max_feasible_by_size == 1:
            self.current_connections = 1
            return 1

        bounded = min(self.policy.initial_connections, max_feasible_by_size, self.policy.max_connections)
        self.current_connections = max(min(self.policy.min_connections, max_feasible_by_size), bounded)
        return self.current_connections

    def evaluate_telemetry(self, sample: TelemetrySample, supports_ranges: bool, content_length: Optional[int]) -> Tuple[int, float]:
        """
        Evaluate recent network and device telemetry.
        Returns (recommended_connections, backoff_delay_seconds).
        """
        if not supports_ranges or content_length is None or content_length <= 0:
            self.current_connections = 1
            return 1, 0.0

        now = sample.timestamp or time.monotonic()

        # Respect explicit server throttling (HTTP 429 / 503)
        if sample.rate_limited_429 or sample.service_unavailable_503:
            reduced = max(self.policy.min_connections, int(self.current_connections * self.policy.scale_down_factor))
            self.current_connections = reduced
            delay = sample.retry_after_seconds if sample.retry_after_seconds is not None else 5.0
            delay = max(1.0, min(delay, 60.0))
            self._cooldown_until = now + max(delay, 10.0)
            return self.current_connections, delay

        # Resource pressure check (CPU / Memory)
        if sample.cpu_percent > self.policy.max_cpu_percent or sample.memory_percent > self.policy.max_memory_percent:
            self.current_connections = max(self.policy.min_connections, self.current_connections - 2)
            return self.current_connections, 0.0

        # Error burst backoff
        if sample.error_count >= 2:
            self.current_connections = max(self.policy.min_connections, int(self.current_connections * self.policy.scale_down_factor))
            self._cooldown_until = now + 8.0
            return self.current_connections, 1.5

        if now < self._cooldown_until:
            return self.current_connections, 0.0

        active = max(1, sample.active_connections)
        per_conn_bps = sample.total_throughput_bps / active
        max_feasible = max(1, content_length // self.policy.min_chunk_bytes)
        upper_bound = min(self.policy.max_connections, max_feasible)

        # If adding connections reduced per-connection throughput significantly without overall gain, hold or trim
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
        min_chunk_bytes: int = 262144,
    ) -> list[ChunkRecord]:
        if content_length <= 0:
            return []
        effective_conns = max(1, min(connections, max(1, content_length // min_chunk_bytes)))
        base_size = content_length // effective_conns
        remainder = content_length % effective_conns

        chunks: list[ChunkRecord] = []
        cursor = 0
        for idx in range(effective_conns):
            size = base_size + (1 if idx < remainder else 0)
            end = cursor + size - 1
            chunks.append(ChunkRecord(chunk_index=idx, start_byte=cursor, end_byte=end))
            cursor = end + 1
        return chunks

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
