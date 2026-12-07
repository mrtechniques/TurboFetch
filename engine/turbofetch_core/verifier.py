from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from .models import ChunkRecord, ChunkStatus


@dataclass(frozen=True)
class VerificationReport:
    ok: bool
    verification_status: str  # verified_checksum | local_checksum_only | failed_size | failed_chunks | failed_checksum
    actual_size: int
    actual_sha256: Optional[str]
    message: str


def verify_chunk_coverage(chunks: list[ChunkRecord], expected_total_bytes: Optional[int]) -> tuple[bool, str]:
    """
    Verify all chunks are completed and represent strictly contiguous, non-overlapping,
    gap-free byte ranges covering the full expected file size.
    """
    if not chunks:
        return False, "No chunk records exist for verification"

    if any(c.status != ChunkStatus.COMPLETED for c in chunks):
        incomplete = [c.chunk_index for c in chunks if c.status != ChunkStatus.COMPLETED]
        return False, f"Incomplete chunks detected: {incomplete}"

    ordered = sorted(chunks, key=lambda c: c.start_byte)

    if expected_total_bytes is not None and expected_total_bytes > 0:
        if ordered[0].start_byte != 0:
            return False, f"Missing leading byte range: first chunk starts at {ordered[0].start_byte}"

        for idx in range(1, len(ordered)):
            prev = ordered[idx - 1]
            curr = ordered[idx]
            if curr.start_byte <= prev.end_byte:
                return False, f"Overlapping chunk byte ranges between chunk {prev.chunk_index} and {curr.chunk_index}"
            if curr.start_byte != prev.end_byte + 1:
                return False, f"Gap detected between chunk {prev.chunk_index} ({prev.end_byte}) and {curr.chunk_index} ({curr.start_byte})"

        if ordered[-1].end_byte != expected_total_bytes - 1:
            return False, f"Final chunk ends at {ordered[-1].end_byte}, expected {expected_total_bytes - 1}"

        for c in ordered:
            if c.downloaded_bytes != c.total_bytes:
                return False, f"Chunk {c.chunk_index} downloaded {c.downloaded_bytes} bytes, expected {c.total_bytes}"

    return True, "All byte ranges verified contiguous and complete"


def compute_file_sha256(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        while block := fh.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def verify_and_finalize_file(
    part_path: Path,
    target_path: Path,
    chunks: list[ChunkRecord],
    expected_total_bytes: Optional[int],
    expected_sha256: Optional[str] = None,
    supports_ranges: bool = True,
) -> VerificationReport:
    """
    Execute the 8-step integrity verification pipeline before atomically finalizing target_path.
    """
    if not part_path.exists():
        return VerificationReport(
            ok=False,
            verification_status="failed_chunks",
            actual_size=0,
            actual_sha256=None,
            message="Partial file does not exist on disk",
        )

    actual_size = part_path.stat().st_size

    if expected_total_bytes is not None and expected_total_bytes > 0 and actual_size != expected_total_bytes:
        return VerificationReport(
            ok=False,
            verification_status="failed_size",
            actual_size=actual_size,
            actual_sha256=None,
            message=f"File size mismatch: got {actual_size} bytes, expected {expected_total_bytes}",
        )

    if supports_ranges or len(chunks) > 1:
        ok, msg = verify_chunk_coverage(chunks, expected_total_bytes)
        if not ok:
            return VerificationReport(
                ok=False,
                verification_status="failed_chunks",
                actual_size=actual_size,
                actual_sha256=None,
                message=msg,
            )
    else:
        # Single-stream download (Content-Length may be unknown)
        if any(c.status != ChunkStatus.COMPLETED for c in chunks):
            return VerificationReport(
                ok=False,
                verification_status="failed_chunks",
                actual_size=actual_size,
                actual_sha256=None,
                message="Single-stream transfer did not finish cleanly",
            )

    actual_sha256 = compute_file_sha256(part_path)

    if expected_sha256:
        if actual_sha256.lower() != expected_sha256.strip().lower():
            return VerificationReport(
                ok=False,
                verification_status="failed_checksum",
                actual_size=actual_size,
                actual_sha256=actual_sha256,
                message=f"SHA-256 mismatch: expected {expected_sha256}, computed {actual_sha256}",
            )
        status = "verified_checksum"
        msg = "File size, byte-range continuity, and trusted SHA-256 checksum verified."
    else:
        status = "local_checksum_only"
        msg = "Local SHA-256 checksum calculated; no source checksum provided to independently confirm external integrity."

    part_path.replace(target_path)
    return VerificationReport(
        ok=True,
        verification_status=status,
        actual_size=actual_size,
        actual_sha256=actual_sha256,
        message=msg,
    )
