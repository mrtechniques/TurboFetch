import tempfile
import unittest
from pathlib import Path

from turbofetch_core.adaptive_controller import AdaptiveConnectionController, TelemetrySample
from turbofetch_core.downloader import TurboFetchEngine
from turbofetch_core.local_state import LocalStateStore
from turbofetch_core.models import (
    ChunkEvent,
    ChunkMode,
    ChunkRecord,
    ChunkSizeMode,
    ChunkStatus,
    DownloadJob,
    DownloadProfile,
    DownloadStatus,
    ResourceFingerprint,
)
from turbofetch_core.telemetry import SpeedTelemetryTracker
from turbofetch_core.verifier import verify_and_finalize_file, verify_chunk_coverage


class TestAdaptiveControllerAndMonitoring(unittest.TestCase):
    def test_profile_bounds_max_speed_and_balanced(self) -> None:
        max_ctrl = AdaptiveConnectionController(DownloadProfile.MAX_SPEED)
        bal_ctrl = AdaptiveConnectionController(DownloadProfile.BALANCED)
        self.assertEqual(max_ctrl.policy.min_connections, 4)
        self.assertEqual(max_ctrl.policy.max_connections, 64)
        self.assertEqual(bal_ctrl.policy.min_connections, 4)
        self.assertEqual(bal_ctrl.policy.max_connections, 16)

    def test_manual_mode_respected_and_clamped_with_notice(self) -> None:
        manual_ctrl = AdaptiveConnectionController(
            DownloadProfile.BALANCED,
            chunk_mode=ChunkMode.MANUAL,
            manual_chunks=48,
        )
        plan = manual_ctrl.resolve_initial_plan(supports_ranges=True, content_length=50 * 1024 * 1024)
        self.assertEqual(plan.effective_connections, 48)
        self.assertFalse(plan.clamped)

        fallback_plan = manual_ctrl.resolve_initial_plan(supports_ranges=False, content_length=50 * 1024 * 1024)
        self.assertEqual(fallback_plan.effective_connections, 1)
        self.assertTrue(fallback_plan.clamped)
        self.assertIsNotNone(fallback_plan.constraint_notice)

    def test_manual_chunk_size_allocation_has_no_overlaps_or_gaps(self) -> None:
        total = 10 * 1024 * 1024 + 137
        chunks = AdaptiveConnectionController.allocate_chunks(
            content_length=total,
            connections=8,
            chunk_size_mode=ChunkSizeMode.MANUAL,
            manual_chunk_size_kb=2048,
        )
        self.assertEqual(chunks[0].start_byte, 0)
        self.assertEqual(chunks[-1].end_byte, total - 1)
        for i in range(1, len(chunks)):
            self.assertEqual(chunks[i].start_byte, chunks[i - 1].end_byte + 1)

    def test_telemetry_excludes_paused_time_and_hides_unknown_eta(self) -> None:
        tracker = SpeedTelemetryTracker(window_seconds=5.0, ema_alpha=0.5)
        tracker.mark_started(now=100.0)
        tracker.record_bytes(1024 * 1024, now=102.0)
        tracker.mark_paused(now=104.0)
        tracker.mark_resumed(now=134.0)
        tracker.record_bytes(1024 * 1024, now=136.0)

        job = DownloadJob(
            id="job-tel",
            url="https://example.org/stream.bin",
            filename="stream.bin",
            destination_dir="/tmp",
            status=DownloadStatus.DOWNLOADING,
            total_bytes=None,
            downloaded_bytes=2 * 1024 * 1024,
            active_connections=1,
        )
        ev = tracker.sample(job, now=136.0)
        self.assertAlmostEqual(ev.active_elapsed_seconds, 6.0, places=2)
        self.assertAlmostEqual(ev.wall_clock_seconds, 36.0, places=2)
        self.assertIsNone(ev.eta_seconds)
        self.assertGreater(ev.average_speed_bps, 0.0)

    def test_verifier_detects_missing_overlapping_chunks_and_checksums(self) -> None:
        overlapping = [
            ChunkRecord(chunk_index=0, start_byte=0, end_byte=500, downloaded_bytes=501, status=ChunkStatus.COMPLETED),
            ChunkRecord(chunk_index=1, start_byte=500, end_byte=999, downloaded_bytes=500, status=ChunkStatus.COMPLETED),
        ]
        ok, msg = verify_chunk_coverage(overlapping, 1000)
        self.assertFalse(ok)
        self.assertIn("Overlapping", msg)

        with tempfile.TemporaryDirectory() as tmp:
            part = Path(tmp) / "sample.bin.turbofetch.part"
            target = Path(tmp) / "sample.bin"
            payload = b"TURBOFETCH_VERIFIED_BYTES_2026"
            part.write_bytes(payload)
            chunks = [
                ChunkRecord(
                    chunk_index=0,
                    start_byte=0,
                    end_byte=len(payload) - 1,
                    downloaded_bytes=len(payload),
                    status=ChunkStatus.COMPLETED,
                )
            ]
            report = verify_and_finalize_file(part, target, chunks, len(payload), expected_sha256=None)
            self.assertTrue(report.ok)
            self.assertEqual(report.verification_status, "local_checksum_only")
            self.assertTrue(target.exists())

            part2 = Path(tmp) / "bad.bin.turbofetch.part"
            target2 = Path(tmp) / "bad.bin"
            part2.write_bytes(payload)
            bad_report = verify_and_finalize_file(part2, target2, chunks, len(payload), expected_sha256="0" * 64)
            self.assertFalse(bad_report.ok)
            self.assertEqual(bad_report.verification_status, "failed_checksum")
            self.assertFalse(target2.exists())

    def test_restart_recovery_and_chunk_lifecycle_persistence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_file = Path(tmp) / "restart_state.db"
            store1 = LocalStateStore(db_file)
            chunks = AdaptiveConnectionController.allocate_chunks(4096, 4, min_chunk_bytes=512)
            chunks[0].downloaded_bytes = chunks[0].total_bytes
            chunks[0].status = ChunkStatus.COMPLETED
            chunks[1].downloaded_bytes = 256
            chunks[1].status = ChunkStatus.FAILED
            chunks[1].retry_count = 3
            chunks[1].last_error = "Connection reset by peer"

            job = DownloadJob(
                id="job-restart",
                url="https://example.org/data.bin",
                filename="data.bin",
                destination_dir=tmp,
                profile=DownloadProfile.MAX_SPEED,
                status=DownloadStatus.PAUSED,
                total_bytes=4096,
                chunks=chunks,
            )
            store1.upsert_job(job)
            store1.save_chunks("job-restart", chunks)
            store1.close()

            # Simulate fresh process startup reading the same SQLite DB
            store2 = LocalStateStore(db_file)
            recovered = store2.get_job("job-restart")
            assert recovered is not None
            self.assertEqual(len(recovered.chunks), 4)
            self.assertEqual(recovered.chunks[0].status, ChunkStatus.COMPLETED)
            self.assertEqual(recovered.chunks[1].status, ChunkStatus.FAILED)
            self.assertEqual(recovered.chunks[1].downloaded_bytes, 256)
            self.assertEqual(recovered.chunks[1].remaining_start_byte, 1024 + 256)
            self.assertEqual(recovered.chunks[1].last_error, "Connection reset by peer")

            events: list[ChunkEvent] = []
            engine = TurboFetchEngine(store2, on_chunk_event=events.append)
            engine.pause_job("job-restart")
            store2.close()

    def test_safe_mid_download_config_preserves_completed_chunks(self) -> None:
        store = LocalStateStore(":memory:")
        chunks = AdaptiveConnectionController.allocate_chunks(4096, 4, min_chunk_bytes=512)
        chunks[0].downloaded_bytes = chunks[0].total_bytes
        chunks[0].status = ChunkStatus.COMPLETED

        job = DownloadJob(
            id="job-active",
            url="https://example.org/data.bin",
            filename="data.bin",
            destination_dir="/tmp/downloads",
            profile=DownloadProfile.MAX_SPEED,
            status=DownloadStatus.DOWNLOADING,
            total_bytes=4096,
            chunks=chunks,
        )
        store.upsert_job(job)
        store.save_chunks("job-active", chunks)

        notice = AdaptiveConnectionController.apply_safe_runtime_config(
            job,
            chunk_mode=ChunkMode.MANUAL,
            requested_chunks=16,
            speed_limit_bps=512 * 1024,
        )
        store.upsert_job(job)
        self.assertIsNotNone(notice)
        loaded = store.get_job("job-active")
        assert loaded is not None
        self.assertEqual(loaded.chunks[0].status, ChunkStatus.COMPLETED)
        store.close()

    def test_unknown_content_length_single_stream_verification(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            part = Path(tmp) / "stream.txt.turbofetch.part"
            target = Path(tmp) / "stream.txt"
            payload = b"STREAM_WITHOUT_CONTENT_LENGTH"
            part.write_bytes(payload)
            chunks = [
                ChunkRecord(
                    chunk_index=0,
                    start_byte=0,
                    end_byte=0,
                    downloaded_bytes=len(payload),
                    status=ChunkStatus.COMPLETED,
                )
            ]
            report = verify_and_finalize_file(
                part,
                target,
                chunks,
                expected_total_bytes=None,
                expected_sha256=None,
                supports_ranges=False,
            )
            self.assertTrue(report.ok)
            self.assertEqual(report.actual_size, len(payload))
            self.assertEqual(report.verification_status, "local_checksum_only")
            self.assertTrue(target.exists())

    def test_throttling_and_resource_pressure_reduces_connections(self) -> None:
        ctrl = AdaptiveConnectionController(
            DownloadProfile.MAX_SPEED,
            chunk_mode=ChunkMode.AUTOMATIC,
            auto_adjust=True,
        )
        ctrl.resolve_initial_plan(supports_ranges=True, content_length=100 * 1024 * 1024)
        self.assertEqual(ctrl.current_connections, 8)

        reduced, delay = ctrl.evaluate_telemetry(
            TelemetrySample(
                timestamp=1000.0,
                total_throughput_bps=5_000_000.0,
                active_connections=8,
                avg_rtt_ms=90.0,
                rate_limited_429=True,
                retry_after_seconds=7.0,
            ),
            supports_ranges=True,
            content_length=100 * 1024 * 1024,
        )
        self.assertLess(reduced, 8)
        self.assertEqual(delay, 7.0)
        self.assertIsNotNone(ctrl.last_constraint_notice)

        capped, _ = ctrl.evaluate_telemetry(
            TelemetrySample(
                timestamp=1020.0,
                total_throughput_bps=5_000_000.0,
                active_connections=reduced,
                avg_rtt_ms=90.0,
                cpu_percent=96.0,
                memory_percent=91.0,
            ),
            supports_ranges=True,
            content_length=100 * 1024 * 1024,
        )
        self.assertLessEqual(capped, reduced)
        self.assertIn("CPU/memory", ctrl.last_constraint_notice or "")


if __name__ == "__main__":
    unittest.main()
