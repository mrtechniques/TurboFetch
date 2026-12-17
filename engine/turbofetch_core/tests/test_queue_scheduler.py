import asyncio
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

from turbofetch_core.local_state import LocalStateStore
from turbofetch_core.models import (
    ChunkRecord,
    ChunkStatus,
    DownloadJob,
    DownloadStatus,
    QueuePriority,
)
from turbofetch_core.queue_scheduler import (
    QueueConfig,
    SmartQueueScheduler,
    check_storage_capacity,
    is_within_hhmm_window,
)


class TestSmartQueueScheduler(unittest.TestCase):
    def test_priority_ordering_and_anti_starvation_aging(self) -> None:
        scheduler = SmartQueueScheduler(
            QueueConfig(max_concurrent_downloads=1, aging_boost_per_minute=10.0)
        )
        now = time.time()

        low_old = DownloadJob(
            id="low-old",
            url="https://example.org/low.bin",
            filename="low.bin",
            destination_dir="/tmp",
            priority=QueuePriority.LOW,
            queue_added_at=now - 1800,  # 30 minutes waited -> +300 boost -> 310 total
        )
        normal_new = DownloadJob(
            id="normal-new",
            url="https://example.org/norm.bin",
            filename="norm.bin",
            destination_dir="/tmp",
            priority=QueuePriority.NORMAL,
            queue_added_at=now,  # 100 total
        )
        high_new = DownloadJob(
            id="high-new",
            url="https://example.org/high.bin",
            filename="high.bin",
            destination_dir="/tmp",
            priority=QueuePriority.HIGH,
            queue_added_at=now,  # 300 total
        )

        # Fresh queue without starvation boost: high beats normal beats low
        low_fresh = DownloadJob(
            id="low-fresh",
            url="https://example.org/low2.bin",
            filename="low2.bin",
            destination_dir="/tmp",
            priority=QueuePriority.LOW,
            queue_added_at=now,
        )
        scheduler.register_job(low_fresh, enforce_limits=False)
        scheduler.register_job(normal_new, enforce_limits=False)
        scheduler.register_job(high_new, enforce_limits=False)
        first = scheduler.next_dispatchable_job(now_ts=now)
        self.assertIsNotNone(first)
        self.assertEqual(first.id, "high-new")

        # Aged low job overtakes fresh normal & even fresh high after long wait
        scheduler2 = SmartQueueScheduler(
            QueueConfig(max_concurrent_downloads=1, aging_boost_per_minute=10.0)
        )
        scheduler2.register_job(normal_new, enforce_limits=False)
        scheduler2.register_job(low_old, enforce_limits=False)
        promoted = scheduler2.next_dispatchable_job(now_ts=now)
        self.assertIsNotNone(promoted)
        self.assertEqual(promoted.id, "low-old")

    def test_concurrency_independence_from_chunks_and_global_connection_ceiling(self) -> None:
        scheduler = SmartQueueScheduler(
            QueueConfig(max_concurrent_downloads=2, max_total_connections=20)
        )
        j1 = DownloadJob(
            id="j1",
            url="https://example.org/a.iso",
            filename="a.iso",
            destination_dir="/tmp",
            requested_chunks=16,
        )
        j2 = DownloadJob(
            id="j2",
            url="https://example.org/b.iso",
            filename="b.iso",
            destination_dir="/tmp",
            requested_chunks=16,
        )
        scheduler.register_job(j1, enforce_limits=False)
        scheduler.register_job(j2, enforce_limits=False)

        async def exercise() -> tuple[bool, bool, int, int]:
            g1 = await scheduler.acquire_slot("j1", set())
            g2 = await scheduler.acquire_slot("j2", set())
            b1 = scheduler.connection_budget_for_job(j1)
            # Duplicate acquire for already running job must remain idempotent
            dup = await scheduler.acquire_slot("j1", set())
            self.assertTrue(dup)
            await scheduler.release_slot("j1")
            b2_after_release = scheduler.connection_budget_for_job(j2)
            await scheduler.release_slot("j2")
            return g1, g2, b1, b2_after_release

        got1, got2, shared_budget, solo_budget = asyncio.run(exercise())
        self.assertTrue(got1)
        self.assertTrue(got2)
        self.assertEqual(shared_budget, 10)  # 20 total / 2 active jobs
        self.assertEqual(solo_budget, 16)    # 20 total / 1 active job -> capped at requested 16

    def test_queue_capacity_and_storage_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            scheduler = SmartQueueScheduler(QueueConfig(max_queued_downloads=2, min_free_disk_mb=1))
            for idx in range(2):
                scheduler.register_job(
                    DownloadJob(
                        id=f"q-{idx}",
                        url=f"https://example.org/{idx}.bin",
                        filename=f"{idx}.bin",
                        destination_dir=tmp,
                        total_bytes=1024,
                    )
                )

            with self.assertRaises(ValueError) as ctx:
                scheduler.register_job(
                    DownloadJob(
                        id="q-overflow",
                        url="https://example.org/overflow.bin",
                        filename="overflow.bin",
                        destination_dir=tmp,
                    )
                )
            self.assertIn("Queue capacity limit reached", str(ctx.exception))

            ok_huge, msg_huge = check_storage_capacity(tmp, required_bytes=10**18, min_free_mb=100)
            self.assertFalse(ok_huge)
            self.assertIn("Insufficient disk space", msg_huge or "")

    def test_schedule_window_and_queue_pause_controls(self) -> None:
        # Overnight window: 23:00 -> 06:00 local time
        night = datetime(2026, 6, 1, 23, 30, tzinfo=timezone.utc)
        early = datetime(2026, 6, 2, 4, 15, tzinfo=timezone.utc)
        day = datetime(2026, 6, 2, 13, 0, tzinfo=timezone.utc)
        self.assertTrue(is_within_hhmm_window("23:00", "06:00", local_dt=night))
        self.assertTrue(is_within_hhmm_window("23:00", "06:00", local_dt=early))
        self.assertFalse(is_within_hhmm_window("23:00", "06:00", local_dt=day))

        scheduler = SmartQueueScheduler(
            QueueConfig(
                schedule_enabled=True,
                schedule_start_hhmm="23:00",
                schedule_end_hhmm="06:00",
                schedule_pause_outside_window=True,
            )
        )
        job = DownloadJob(
            id="sched-1",
            url="https://example.org/archive.zip",
            filename="archive.zip",
            destination_dir="/tmp",
        )
        scheduler.register_job(job, enforce_limits=False)
        self.assertFalse(scheduler.is_job_eligible_now(job, local_dt=day))
        self.assertTrue(scheduler.is_job_eligible_now(job, local_dt=night))

        scheduler.update_config(queue_paused=True)
        self.assertFalse(scheduler.is_job_eligible_now(job, local_dt=night))
        self.assertIsNone(scheduler.next_dispatchable_job(local_dt=night))

    def test_reorder_and_restart_recovery_with_sqlite(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = LocalStateStore(Path(tmp) / "queue.db")
            chunks = [
                ChunkRecord(chunk_index=0, start_byte=0, end_byte=999, downloaded_bytes=1000, status=ChunkStatus.COMPLETED),
                ChunkRecord(chunk_index=1, start_byte=1000, end_byte=1999, downloaded_bytes=400, status=ChunkStatus.DOWNLOADING),
            ]
            j_active = DownloadJob(
                id="job-active-crash",
                url="https://example.org/video.mp4",
                filename="video.mp4",
                destination_dir=tmp,
                status=DownloadStatus.DOWNLOADING,
                priority=QueuePriority.HIGH,
                total_bytes=2000,
                downloaded_bytes=1400,
                queue_position=2,
                chunks=chunks,
            )
            j_queued = DownloadJob(
                id="job-waiting",
                url="https://example.org/doc.pdf",
                filename="doc.pdf",
                destination_dir=tmp,
                status=DownloadStatus.QUEUED,
                priority=QueuePriority.NORMAL,
                queue_position=1,
            )
            db.upsert_job(j_active)
            db.save_chunks(j_active.id, chunks)
            db.upsert_job(j_queued)

            scheduler = SmartQueueScheduler()
            reloaded = db.list_jobs()
            restored = scheduler.recover_interrupted_jobs(reloaded)
            self.assertEqual([r.id for r in restored], ["job-active-crash"])
            self.assertEqual(scheduler.jobs["job-active-crash"].status, DownloadStatus.QUEUED)
            self.assertEqual(scheduler.jobs["job-active-crash"].chunks[0].status, ChunkStatus.COMPLETED)
            self.assertEqual(scheduler.jobs["job-active-crash"].chunks[1].downloaded_bytes, 400)

            ordered = scheduler.reorder_jobs(["job-active-crash", "job-waiting"])
            self.assertEqual([j.id for j in ordered], ["job-active-crash", "job-waiting"])
            db.close()


if __name__ == "__main__":
    unittest.main()
