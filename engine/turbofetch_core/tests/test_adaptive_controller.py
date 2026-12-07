import unittest

from turbofetch_core.adaptive_controller import AdaptiveConnectionController, TelemetrySample
from turbofetch_core.local_state import LocalStateStore
from turbofetch_core.models import (
    ChunkRecord,
    ChunkStatus,
    DownloadJob,
    DownloadProfile,
    DownloadStatus,
    ResourceFingerprint,
)


class TestAdaptiveController(unittest.TestCase):
    def test_profile_bounds_max_speed_and_balanced(self) -> None:
        max_ctrl = AdaptiveConnectionController(DownloadProfile.MAX_SPEED)
        bal_ctrl = AdaptiveConnectionController(DownloadProfile.BALANCED)

        self.assertEqual(max_ctrl.policy.min_connections, 4)
        self.assertEqual(max_ctrl.policy.max_connections, 64)
        self.assertEqual(bal_ctrl.policy.min_connections, 4)
        self.assertEqual(bal_ctrl.policy.max_connections, 16)

        max_init = max_ctrl.initial_connection_count(supports_ranges=True, content_length=500 * 1024 * 1024)
        bal_init = bal_ctrl.initial_connection_count(supports_ranges=True, content_length=500 * 1024 * 1024)
        self.assertGreaterEqual(max_init, 4)
        self.assertLessEqual(max_init, 64)
        self.assertGreaterEqual(bal_init, 4)
        self.assertLessEqual(bal_init, 16)

    def test_single_stream_fallback_when_ranges_unsupported(self) -> None:
        ctrl = AdaptiveConnectionController(DownloadProfile.MAX_SPEED)
        conns = ctrl.initial_connection_count(supports_ranges=False, content_length=100 * 1024 * 1024)
        self.assertEqual(conns, 1)

        recommended, delay = ctrl.evaluate_telemetry(
            TelemetrySample(
                timestamp=10.0,
                total_throughput_bps=5_000_000,
                active_connections=1,
                avg_rtt_ms=40.0,
            ),
            supports_ranges=False,
            content_length=100 * 1024 * 1024,
        )
        self.assertEqual(recommended, 1)
        self.assertEqual(delay, 0.0)

    def test_rate_limit_429_triggers_backoff_and_scale_down(self) -> None:
        ctrl = AdaptiveConnectionController(DownloadProfile.MAX_SPEED)
        ctrl.current_connections = 32
        conns, delay = ctrl.evaluate_telemetry(
            TelemetrySample(
                timestamp=100.0,
                total_throughput_bps=1_000_000,
                active_connections=32,
                avg_rtt_ms=150.0,
                rate_limited_429=True,
                retry_after_seconds=12.0,
            ),
            supports_ranges=True,
            content_length=1024 * 1024 * 1024,
        )
        self.assertLess(conns, 32)
        self.assertGreaterEqual(conns, 4)
        self.assertEqual(delay, 12.0)

    def test_content_range_verification(self) -> None:
        self.assertTrue(
            AdaptiveConnectionController.validate_content_range("bytes 0-1048575/4194304", 0, 1048575, 4194304)
        )
        self.assertFalse(
            AdaptiveConnectionController.validate_content_range("bytes 10-1048575/4194304", 0, 1048575, 4194304)
        )
        self.assertFalse(
            AdaptiveConnectionController.validate_content_range("bytes 0-1048575/9999999", 0, 1048575, 4194304)
        )
        self.assertFalse(AdaptiveConnectionController.validate_content_range(None, 0, 1023, 4096))

    def test_etag_drift_invalidates_incompatible_chunks(self) -> None:
        prev = ResourceFingerprint(etag='"abc-1"', last_modified="Mon, 01 Jan 2026 00:00:00 GMT", content_length=1000)
        same = ResourceFingerprint(etag='"abc-1"', last_modified="Mon, 01 Jan 2026 00:00:00 GMT", content_length=1000)
        changed = ResourceFingerprint(etag='"abc-2"', last_modified="Tue, 02 Jan 2026 00:00:00 GMT", content_length=1000)

        self.assertFalse(AdaptiveConnectionController.should_invalidate_chunks(prev, same))
        self.assertTrue(AdaptiveConnectionController.should_invalidate_chunks(prev, changed))

    def test_local_state_store_atomic_chunks_and_invalidation(self) -> None:
        store = LocalStateStore(":memory:")
        job = DownloadJob(
            id="job-1",
            url="https://example.org/archive.tar.zst",
            filename="archive.tar.zst",
            destination_dir="/tmp/downloads",
            profile=DownloadProfile.BALANCED,
            status=DownloadStatus.DOWNLOADING,
            total_bytes=4096,
        )
        store.upsert_job(job)
        chunks = AdaptiveConnectionController.allocate_chunks(4096, 4, min_chunk_bytes=512)
        self.assertEqual(len(chunks), 4)
        store.save_chunks("job-1", chunks)

        store.record_chunk_progress("job-1", 0, 1024, ChunkStatus.COMPLETED)
        loaded = store.get_job("job-1")
        assert loaded is not None
        self.assertEqual(loaded.downloaded_bytes, 1024)
        self.assertEqual(loaded.chunks[0].status, ChunkStatus.COMPLETED)

        store.invalidate_job_chunks("job-1")
        invalidated = store.get_job("job-1")
        assert invalidated is not None
        self.assertEqual(invalidated.downloaded_bytes, 0)
        self.assertTrue(all(c.status == ChunkStatus.INVALIDATED for c in invalidated.chunks))
        store.close()


if __name__ == "__main__":
    unittest.main()
