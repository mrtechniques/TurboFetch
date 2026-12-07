from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Optional


class DownloadProfile(str, Enum):
    MAX_SPEED = "max_speed"
    BALANCED = "balanced"


class DownloadStatus(str, Enum):
    QUEUED = "queued"
    PROBING = "probing"
    DOWNLOADING = "downloading"
    PAUSED = "paused"
    VERIFYING = "verifying"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ChunkStatus(str, Enum):
    PENDING = "pending"
    ACTIVE = "active"
    COMPLETED = "completed"
    INVALIDATED = "invalidated"


@dataclass(frozen=True)
class ResourceFingerprint:
    etag: Optional[str] = None
    last_modified: Optional[str] = None
    content_length: Optional[int] = None

    def is_compatible_with(self, other: ResourceFingerprint) -> bool:
        """Validate whether an interrupted download can safely resume."""
        if self.content_length is not None and other.content_length is not None:
            if self.content_length != other.content_length:
                return False
        if self.etag and other.etag:
            return self.etag.strip() == other.etag.strip()
        if self.last_modified and other.last_modified:
            return self.last_modified.strip() == other.last_modified.strip()
        # If neither validator exists, do not blindly merge partial chunks when size is unknown
        if self.content_length is None or other.content_length is None:
            return False
        return True


@dataclass(frozen=True)
class ServerCapabilities:
    supports_ranges: bool
    content_length: Optional[int]
    fingerprint: ResourceFingerprint
    content_type: str = "application/octet-stream"
    suggested_filename: Optional[str] = None
    is_hls: bool = False
    is_dash: bool = False


@dataclass
class ChunkRecord:
    chunk_index: int
    start_byte: int
    end_byte: int
    downloaded_bytes: int = 0
    status: ChunkStatus = ChunkStatus.PENDING

    @property
    def total_bytes(self) -> int:
        return max(0, (self.end_byte - self.start_byte) + 1)

    @property
    def remaining_start_byte(self) -> int:
        return self.start_byte + self.downloaded_bytes


@dataclass
class DownloadJob:
    id: str
    url: str
    filename: str
    destination_dir: str
    profile: DownloadProfile = DownloadProfile.MAX_SPEED
    status: DownloadStatus = DownloadStatus.QUEUED
    total_bytes: Optional[int] = None
    downloaded_bytes: int = 0
    active_connections: int = 0
    speed_bps: float = 0.0
    speed_limit_bps: Optional[int] = None
    expected_sha256: Optional[str] = None
    actual_sha256: Optional[str] = None
    etag: Optional[str] = None
    last_modified: Optional[str] = None
    supports_ranges: bool = False
    retry_count: int = 0
    error_message: Optional[str] = None
    chunks: list[ChunkRecord] = field(default_factory=list)
