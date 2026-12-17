import asyncio
import time
import unittest
from datetime import datetime, timezone

from turbofetch_core.bandwidth_manager import (
    AsyncTokenBucket,
    BandwidthManager,
    BandwidthScheduleRule,
)
from turbofetch_core.models import BandwidthAllocationMode, QueuePriority


class TestBandwidthManager(unittest.TestCase):
    def test_token_bucket_real_pacing_accuracy(self) -> None:
        # Bucket capacity has minimum 8192 bytes, starting at 2048 tokens (25%).
        # Acquiring 24576 bytes at 40 KB/s (40960 B/s) should wait measurably (~0.5s).
        async def measure_transfer() -> float:
            bucket = AsyncTokenBucket(rate_bps=40960)
            start = time.monotonic()
            for _ in range(3):
                await bucket.acquire(8192)
            return time.monotonic() - start

        elapsed = asyncio.run(measure_transfer())
        self.assertGreaterEqual(elapsed, 0.35)
        self.assertLess(elapsed, 1.5)

    def test_priority_vs_equal_allocation_and_slack_redistribution(self) -> None:
        mgr = BandwidthManager(
            global_limit_bps=12_000_000,
            allocation_mode=BandwidthAllocationMode.PRIORITY,
        )
        # Job A High (weight 3), Job B Normal (weight 2), Job C Low (weight 1) -> total weight 6
        mgr.register_active_job("a", QueuePriority.HIGH, per_job_limit_bps=None)
        mgr.register_active_job("b", QueuePriority.NORMAL, per_job_limit_bps=None)
        mgr.register_active_job("c", QueuePriority.LOW, per_job_limit_bps=None)

        allocs = mgr.compute_allocations()
        self.assertEqual(allocs["a"], 6_000_000)
        self.assertEqual(allocs["b"], 4_000_000)
        self.assertEqual(allocs["c"], 2_000_000)

        # Now cap Job A at 1,000,000 B/s -> remaining 11,000,000 B/s redistributes between B (2) & C (1)
        mgr.register_active_job("a", QueuePriority.HIGH, per_job_limit_bps=1_000_000)
        slack_allocs = mgr.compute_allocations()
        self.assertEqual(slack_allocs["a"], 1_000_000)
        self.assertAlmostEqual(slack_allocs["b"], int(11_000_000 * (2 / 3)), delta=10)
        self.assertAlmostEqual(slack_allocs["c"], int(11_000_000 * (1 / 3)), delta=10)

        # Equal mode gives even split when peers are uncapped
        mgr.set_allocation_mode(BandwidthAllocationMode.EQUAL)
        mgr.register_active_job("a", QueuePriority.HIGH, per_job_limit_bps=None)
        equal_allocs = mgr.compute_allocations()
        self.assertEqual(equal_allocs["a"], 4_000_000)
        self.assertEqual(equal_allocs["b"], 4_000_000)
        self.assertEqual(equal_allocs["c"], 4_000_000)

    def test_schedule_rules_evaluation_weekdays_and_actions(self) -> None:
        mgr = BandwidthManager(global_limit_bps=5_000_000)
        mgr.set_schedules(
            [
                BandwidthScheduleRule(
                    id="work-cap",
                    name="Office Hours Cap",
                    enabled=True,
                    days=[0, 1, 2, 3, 4],  # Mon-Fri
                    start_hhmm="09:00",
                    end_hhmm="17:00",
                    action="limit",
                    limit_kbps=1024,
                ),
                BandwidthScheduleRule(
                    id="night-free",
                    name="Night Unlimited",
                    enabled=True,
                    days=[0, 1, 2, 3, 4, 5, 6],
                    start_hhmm="01:00",
                    end_hhmm="06:00",
                    action="unlimited",
                    limit_kbps=0,
                ),
                BandwidthScheduleRule(
                    id="pause-peak",
                    name="Peak Freeze",
                    enabled=True,
                    days=[6],  # Sunday
                    start_hhmm="19:00",
                    end_hhmm="22:00",
                    action="pause_queue",
                    limit_kbps=0,
                ),
            ]
        )

        # Monday 10:30 -> limited to 1024 * 1024
        mon_work = datetime(2026, 6, 1, 10, 30, tzinfo=timezone.utc)
        ev_work = mgr.evaluate_schedule(local_dt=mon_work)
        self.assertEqual(ev_work.active_action, "limit")
        self.assertEqual(ev_work.effective_global_limit_bps, 1024 * 1024)
        self.assertFalse(ev_work.pause_queue)

        # Saturday 10:30 -> falls back to default 5 MB/s global limit
        sat_morning = datetime(2026, 6, 6, 10, 30, tzinfo=timezone.utc)
        ev_sat = mgr.evaluate_schedule(local_dt=sat_morning)
        self.assertEqual(ev_sat.active_action, "global")
        self.assertEqual(ev_sat.effective_global_limit_bps, 5_000_000)

        # Tuesday 03:00 -> unlimited
        tue_night = datetime(2026, 6, 2, 3, 0, tzinfo=timezone.utc)
        ev_night = mgr.evaluate_schedule(local_dt=tue_night)
        self.assertEqual(ev_night.active_action, "unlimited")
        self.assertIsNone(ev_night.effective_global_limit_bps)

        # Sunday 20:00 -> pause_queue
        sun_evening = datetime(2026, 6, 7, 20, 0, tzinfo=timezone.utc)
        ev_sun = mgr.evaluate_schedule(local_dt=sun_evening)
        self.assertTrue(ev_sun.pause_queue)
        self.assertEqual(ev_sun.active_action, "pause_queue")

    def test_simultaneous_global_and_per_job_throttling(self) -> None:
        async def run_throttle() -> float:
            mgr = BandwidthManager(global_limit_bps=50 * 1024)
            mgr.register_active_job("job-fast", QueuePriority.HIGH, per_job_limit_bps=32 * 1024)
            start = time.monotonic()
            for _ in range(3):
                await mgr.throttle("job-fast", 8192)
            snap = mgr.get_snapshot()
            self.assertEqual(snap["active_allocations"]["job-fast"], 32 * 1024)
            return time.monotonic() - start

        elapsed = asyncio.run(run_throttle())
        self.assertGreaterEqual(elapsed, 0.35)


if __name__ == "__main__":
    unittest.main()
