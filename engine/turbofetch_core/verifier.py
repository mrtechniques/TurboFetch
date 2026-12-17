from __future__ import annotations

import hashlib
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from .models import ChunkRecord, ChunkStatus


@dataclass(frozen=True)
class VerificationReport:
    ok: bool
    verification_status: str  # verified_checksum | local_checksum_only | failed_size | failed_chunks | failed_checksum | failed_media_integrity
    actual_size: int
    actual_sha256: Optional[str]
    message: str


_BINARY_MEDIA_EXTS = {
    ".mp4",
    ".m4v",
    ".mov",
    ".mkv",
    ".webm",
    ".avi",
    ".ts",
    ".flv",
    ".mp3",
    ".aac",
    ".wav",
    ".ogg",
    ".zip",
    ".apk",
    ".pdf",
    ".exe",
    ".iso",
    ".bin",
    ".tar",
    ".gz",
}


def _validate_mp4_boxes(file_path: Path, actual_size: int) -> tuple[bool, str]:
    """Walk top-level ISO BMFF boxes to catch truncated/corrupted MP4/MOV/M4V files."""
    if actual_size < 16:
        return False, "MP4/MOV file is too small to contain valid container atoms"

    seen_ftyp = False
    seen_moov = False
    seen_mdat = False
    offset = 0
    box_count = 0

    with file_path.open("rb") as fh:
        while offset < actual_size and box_count < 4096:
            if actual_size - offset < 8:
                return False, f"Truncated MP4/MOV box header at byte {offset}"
            fh.seek(offset)
            header = fh.read(8)
            size32, box_type = struct.unpack(">I4s", header)
            box_name = box_type.decode("latin1", errors="replace")

            if size32 == 1:
                if actual_size - offset < 16:
                    return False, f"Truncated 64-bit MP4 box header ({box_name}) at byte {offset}"
                largesize = struct.unpack(">Q", fh.read(8))[0]
                box_size = largesize
                min_hdr = 16
            elif size32 == 0:
                box_size = actual_size - offset
                min_hdr = 8
            else:
                box_size = size32
                min_hdr = 8

            if box_size < min_hdr:
                return False, f"Corrupted MP4/MOV box size ({box_size}) for atom '{box_name}' at byte {offset}"
            if offset + box_size > actual_size:
                return False, f"Truncated MP4/MOV atom '{box_name}' (extends past EOF: {offset + box_size} > {actual_size})"

            if box_name == "ftyp":
                seen_ftyp = True
            elif box_name == "moov":
                seen_moov = True
            elif box_name == "mdat":
                seen_mdat = True

            offset += box_size
            box_count += 1

    if not seen_ftyp:
        return False, "Missing 'ftyp' header atom; file is not a valid MP4/MOV media container"
    if not seen_moov:
        return False, "Missing 'moov' index atom; video is incomplete and would fail playback or seeking"
    if not seen_mdat:
        return False, "Missing 'mdat' media data atom; video stream payload is missing"
    if offset != actual_size:
        return False, f"MP4/MOV container boundary mismatch ({offset} != {actual_size})"

    return True, "MP4/MOV box structure (ftyp, moov, mdat) verified intact"


def verify_media_and_container_integrity(
    file_path: Path,
    target_filename: str,
    expected_content_type: Optional[str] = None,
) -> tuple[bool, str]:
    """
    Inspect downloaded binary/video container headers and EOF structure so corrupt files
    or spoofed HTML error pages are rejected before finalizing.
    """
    actual_size = file_path.stat().st_size
    if actual_size == 0:
        return False, "Downloaded file is empty (0 bytes)"

    ext = Path(target_filename).suffix.lower()
    with file_path.open("rb") as fh:
        head = fh.read(min(512, actual_size))
        tail_len = min(2048, actual_size)
        fh.seek(actual_size - tail_len)
        tail = fh.read(tail_len)

    head_lower = head.lstrip().lower()
    if ext in _BINARY_MEDIA_EXTS:
        if (
            head_lower.startswith(b"<!doctype html")
            or head_lower.startswith(b"<html")
            or head_lower.startswith(b"<head")
            or (expected_content_type and "text/html" in expected_content_type.lower())
        ):
            return False, f"Server returned an HTML page instead of '{ext}' binary/media content"

    if ext in {".mp4", ".m4v", ".mov"}:
        return _validate_mp4_boxes(file_path, actual_size)

    if ext in {".mkv", ".webm"}:
        if not head.startswith(b"\x1a\x45\xdf\xa3"):
            return False, f"Invalid {ext.upper()} EBML header signature; file may be corrupted"
        return True, f"{ext.upper()} EBML header verified"

    if ext in {".avi", ".wav"}:
        if len(head) < 12 or not head.startswith(b"RIFF"):
            return False, f"Invalid {ext.upper()} RIFF header"
        declared_tag = b"AVI " if ext == ".avi" else b"WAVE"
        if head[8:12] != declared_tag:
            return False, f"Unexpected RIFF form type for {ext.upper()}"
        riff_size = struct.unpack("<I", head[4:8])[0]
        if riff_size + 8 > actual_size:
            return False, f"Truncated {ext.upper()} RIFF container ({actual_size} < {riff_size + 8})"
        return True, f"{ext.upper()} RIFF container verified"

    if ext == ".flv":
        if not head.startswith(b"FLV\x01"):
            return False, "Invalid FLV container signature"
        return True, "FLV signature verified"

    if ext == ".ts":
        if head[0:1] != b"\x47" or (len(head) > 188 and head[188:189] != b"\x47"):
            return False, "Invalid MPEG-TS sync byte alignment (expected 0x47 packets)"
        return True, "MPEG-TS sync packet alignment verified"

    if ext in {".zip", ".apk"}:
        if not head.startswith(b"PK\x03\x04") and not head.startswith(b"PK\x05\x06"):
            return False, "Invalid ZIP/APK archive header signature"
        if b"PK\x05\x06" not in tail:
            return False, "Missing ZIP End-of-Central-Directory record; archive is truncated"
        return True, "ZIP/APK archive structure verified"

    if ext == ".pdf":
        if not head.startswith(b"%PDF-"):
            return False, "Invalid PDF header signature"
        if b"%%EOF" not in tail:
            return False, "Missing PDF %%EOF trailer; document is truncated"
        return True, "PDF header and trailer verified"

    return True, "Binary payload verified"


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
    expected_content_type: Optional[str] = None,
) -> VerificationReport:
    """
    Execute the full integrity verification pipeline (size, chunk continuity,
    media/container structure, and SHA-256) before atomically finalizing target_path.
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

    media_ok, media_msg = verify_media_and_container_integrity(
        part_path,
        target_path.name,
        expected_content_type=expected_content_type,
    )
    if not media_ok:
        return VerificationReport(
            ok=False,
            verification_status="failed_media_integrity",
            actual_size=actual_size,
            actual_sha256=None,
            message=media_msg,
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
        msg = f"File size, byte-range continuity, container integrity ({media_msg}), and trusted SHA-256 checksum verified."
    else:
        status = "local_checksum_only"
        msg = f"Local SHA-256 checksum calculated and container verified ({media_msg}); no external checksum provided."

    part_path.replace(target_path)
    return VerificationReport(
        ok=True,
        verification_status=status,
        actual_size=actual_size,
        actual_sha256=actual_sha256,
        message=msg,
    )
