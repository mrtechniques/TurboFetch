from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from .models import BandwidthAllocationMode, QueuePriority
from .queue_scheduler import is_within_hhmm_window

PRIORITY_BANDWIDTH_WEIGHT: dict[QueuePriority, float] = {
    QueuePriority.HIGH: 3.0,
    QueuePriority.NORMAL: 2.0,
    QueuePriority.LOW: 1.0,
}


@dataclass
class BandwidthScheduleRule:
    id: str
    name: str
    enabled: bool = True
    days: list[int] = field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])  # 0=Mon..6=Sun
    start_hhmm: str = "09:00"
    end_hhmm: str = "18:00"
    action: str = "limit"  # 'unlimited' | 'limit' | 'pause_queue'
    limit_kbps: int = 2048


@dataclass
class ScheduleEvaluation:
    effective_global_limit_bps: Optional[int]
    pause_queue: bool
    active_rule_name: Optional[str] = None
    active_action: str = "global"


class AsyncTokenBucket:
    """
    Sub-second async token bucket with bounded burst capacity so throughput shaping
    accurately tracks configured byte/sec ceilings without blocking event loops.
    """

    def __init__(self, rate_bps: Optional[int] = None) -> None:
        self._rate_bps: Optional[int] = rate_bps if rate_bps and rate_bps > 0 else None
        self._tokens: float = 0.0
        self._last_refill: float = time.monotonic()
        self._lock = asyncio.Lock()
        self._sync_capacity()

    def _sync_capacity(self) -> None:
        if self._rate_bps is None:
            self._capacity = float("inf")
            self._tokens = float("inf")
        else:
            # 200ms burst window prevents initial spike skewing short transfers while staying smooth
            self._capacity = max(8192.0, float(self._rate_bps) * 0.2)
            self._tokens = min(self._tokens if self._tokens != float("inf") else self._capacity * 0.25, self._capacity)

    @property
    def rate_bps(self) -> Optional[int]:
        return self._rate_bps

    def set_rate(self, rate_bps: Optional[int]) -> None:
        normalized = rate_bps if rate_bps and rate_bps > 0 else None
        if normalized == self._rate_bps:
            return
        self._rate_bps = normalized
        self._last_refill = time.monotonic()
        self._sync_capacity()

    def _refill(self) -> None:
        if self._rate_bps is None:
            self._tokens = float("inf")
            return
        now = time.monotonic()
        elapsed = max(0.0, now - self._last_refill)
        self._last_refill = now
        self._tokens = min(self._capacity, self._tokens + elapsed * float(self._rate_bps))

    async def acquire(self, num_bytes: int) -> None:
        if num_bytes <= 0 or self._rate_bps is None:
            return
        remaining = float(num_bytes)
        while remaining > 0:
            async with self._lock:
                if self._rate_bps is None:
                    return
                self._refill()
                # Take up to bucket capacity at a time so huge reads don't deadlock on small buckets
                grant_chunk = min(remaining, self._capacity)
                if self._tokens >= grant_chunk:
                    self._tokens -= grant_chunk
                    remaining -= grant_chunk
                    wait_seconds = 0.0
                else:
                    deficit = grant_chunk - self._tokens
                    wait_seconds = deficit / float(self._rate_bps)
                    self._tokens = 0.0
                    remaining -= grant_chunk
            if wait_seconds > 0:
                await asyncio.sleep(min(wait_seconds, 1.0))


class BandwidthManager:
    """
    Coordinates global limits, per-download caps, priority vs equal allocation with
    dynamic slack reallocation, and local-timezone schedule rules.
    """

    def __init__(
        self,
        global_limit_bps: Optional[int] = None,
        allocation_mode: BandwidthAllocationMode = BandwidthAllocationMode.PRIORITY,
    ) -> None:
        self.global_limit_bps: Optional[int] = global_limit_bps if global_limit_bps and global_limit_bps > 0 else None
        self.allocation_mode: BandwidthAllocationMode = allocation_mode
        self.schedules: list[BandwidthScheduleRule] = []
        self._global_bucket = AsyncTokenBucket(self.global_limit_bps)
        self._job_buckets: dict[str, AsyncTokenBucket] = {}
        self._active_jobs: dict[str, tuple[QueuePriority, Optional[int]]] = {}
        self._recent_job_rates: dict[str, float] = {}
        self._usage_history: list[dict[str, float | int | str | None]] = []
        self._window_bytes: int = 0
        self._window_started: float = time.monotonic()

    def set_global_limit(self, limit_bps: Optional[int]) -> None:
        self.global_limit_bps = limit_bps if limit_bps and limit_bps > 0 else None
        self._recompute_rates()

    def set_allocation_mode(self, mode: BandwidthAllocationMode) -> None:
        self.allocation_mode = mode
        self._recompute_rates()

    def set_schedules(self, rules: list[BandwidthScheduleRule]) -> None:
        self.schedules = list(rules)
        self._recompute_rates()

    def register_active_job(
        self,
        job_id: str,
        priority: QueuePriority = QueuePriority.NORMAL,
        per_job_limit_bps: Optional[int] = None,
    ) -> None:
        self._active_jobs[job_id] = (
            priority,
            per_job_limit_bps if per_job_limit_bps and per_job_limit_bps > 0 else None,
        )
        self._job_buckets.setdefault(job_id, AsyncTokenBucket())
        self._recompute_rates()

    def unregister_active_job(self, job_id: str) -> None:
        self._active_jobs.pop(job_id, None)
        self._job_buckets.pop(job_id, None)
        self._recent_job_rates.pop(job_id, None)
        self._recompute_rates()

    def update_job_observed_rate(self, job_id: str, speed_bps: float) -> None:
        self._recent_job_rates[job_id] = max(0.0, speed_bps)

    def evaluate_schedule(self, local_dt: Optional[datetime] = None) -> ScheduleEvaluation:
        dt = local_dt or datetime.now().astimezone()
        weekday = dt.weekday()  # 0=Mon..6=Sun

        for rule in self.schedules:
            if not rule.enabled:
                continue
            if rule.days and weekday not in rule.days:
                continue
            if is_within_hhmm_window(rule.start_hhmm, rule.end_hhmm, local_dt=dt):
                if rule.action == "unlimited":
                    return ScheduleEvaluation(
                        effective_global_limit_bps=None,
                        pause_queue=False,
                        active_rule_name=rule.name,
                        active_action="unlimited",
                    )
                if rule.action == "pause_queue":
                    return ScheduleEvaluation(
                        effective_global_limit_bps=self.global_limit_bps,
                        pause_queue=True,
                        active_rule_name=rule.name,
                        active_action="pause_queue",
                    )
                limit_bps = max(1024, rule.limit_kbps * 1024) if rule.limit_kbps > 0 else self.global_limit_bps
                return ScheduleEvaluation(
                    effective_global_limit_bps=limit_bps,
                    pause_queue=False,
                    active_rule_name=rule.name,
                    active_action="limit",
                )

        return ScheduleEvaluation(
            effective_global_limit_bps=self.global_limit_bps,
            pause_queue=False,
            active_rule_name=None,
            active_action="global",
        )

    def compute_allocations(self, local_dt: Optional[datetime] = None) -> dict[str, Optional[int]]:
        """
        Compute effective per-job bandwidth caps respecting BOTH global ceiling and each
        job's own per-download cap, dynamically reallocating surplus headroom from capped
        jobs to uncapped peers (water-filling redistribution).
        """
        eval_state = self.evaluate_schedule(local_dt=local_dt)
        global_cap = eval_state.effective_global_limit_bps

        if not self._active_jobs:
            return {}

        if global_cap is None:
            return {jid: cap for jid, (_prio, cap) in self._active_jobs.items()}

        # Iterative water-filling distribution across weighted active jobs
        remaining_budget = float(global_cap)
        allocations: dict[str, int] = {}
        unresolved = dict(self._active_jobs)

        while unresolved and remaining_budget > 0:
            weights = {
                jid: (1.0 if self.allocation_mode == BandwidthAllocationMode.EQUAL else PRIORITY_BANDWIDTH_WEIGHT.get(prio, 2.0))
                for jid, (prio, _cap) in unresolved.items()
            }
            total_weight = sum(weights.values()) or float(len(unresolved))
            capped_any = False

            for jid, (_prio, per_cap) in list(unresolved.items()):
                share = remaining_budget * (weights[jid] / total_weight)
                if per_cap is not None and per_cap <= share:
                    allocations[jid] = max(1024, int(per_cap))
                    remaining_budget = max(0.0, remaining_budget - allocations[jid])
                    del unresolved[jid]
                    capped_any = True

            if not capped_any:
                for jid in list(unresolved.keys()):
                    share = remaining_budget * (weights[jid] / total_weight)
                    allocations[jid] = max(1024, int(share))
                break

        for jid in unresolved:
            if jid not in allocations:
                allocations[jid] = 1024

        return allocations

    def _recompute_rates(self, local_dt: Optional[datetime] = None) -> ScheduleEvaluation:
        eval_state = self.evaluate_schedule(local_dt=local_dt)
        self._global_bucket.set_rate(eval_state.effective_global_limit_bps)
        allocs = self.compute_allocations(local_dt=local_dt)
        for jid, rate in allocs.items():
            bucket = self._job_buckets.setdefault(jid, AsyncTokenBucket())
            bucket.set_rate(rate)
        return eval_state

    async def throttle(self, job_id: str, num_bytes: int) -> None:
        if num_bytes <= 0:
            return
        self._recompute_rates()
        job_bucket = self._job_buckets.get(job_id)
        if job_bucket is not None:
            await job_bucket.acquire(num_bytes)
        await self._global_bucket.acquire(num_bytes)
        self._record_telemetry_bytes(num_bytes)

    def _record_telemetry_bytes(self, num_bytes: int) -> None:
        self._window_bytes += num_bytes
        now = time.monotonic()
        elapsed = now - self._window_started
        if elapsed >= 1.0:
            eval_state = self.evaluate_schedule()
            bps = int(self._window_bytes / elapsed)
            self._usage_history.append(
                {
                    "timestamp": time.time(),
                    "throughput_bps": bps,
                    "active_downloads": len(self._active_jobs),
                    "effective_limit_bps": eval_state.effective_global_limit_bps,
                    "active_rule": eval_state.active_rule_name,
                }
            )
            if len(self._usage_history) > 300:
                del self._usage_history[:-300]
            self._window_bytes = 0
            self._window_started = now

    def get_snapshot(self) -> dict[str, object]:
        eval_state = self._recompute_rates()
        allocs = self.compute_allocations()
        return {
            "global_limit_bps": self.global_limit_bps,
            "effective_global_limit_bps": eval_state.effective_global_limit_bps,
            "allocation_mode": self.allocation_mode.value,
            "schedule_paused": eval_state.pause_queue,
            "active_rule": eval_state.active_rule_name,
            "active_action": eval_state.active_action,
            "active_allocations": allocs,
            "recent_rates": dict(self._recent_job_rates),
            "history": list(self._usage_history[-60:]),
        }
