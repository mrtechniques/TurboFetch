from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Optional


class DownloadProfile(str, Enum):
    MAX_SPEED = "max_speed"
    BALANCED = "balanced"


class ChunkMode(str, Enum):
    AUTOMATIC = "automatic"
    MANUAL = "manual"


class ChunkSizeMode(str, Enum):
    AUTOMATIC = "automatic"
    MANUAL = "manual"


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
    PENDING = "PENDING"
    CONNECTING = "CONNECTING"
    DOWNLOADING = "DOWNLOADING"
    RETRYING = "RETRYING"
    PAUSED = "PAUSED"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class QueuePriority(str, Enum):
    HIGH = "high"
    NORMAL = "normal"
    LOW = "low"


class DuplicateAction(str, Enum):
    ASK = "ask"
    SKIP = "skip"
    RENAME = "rename"
    REPLACE = "replace"
    KEEP_BOTH = "keep_both"


class BandwidthAllocationMode(str, Enum):
    EQUAL = "equal"
    PRIORITY = "priority"


class FileCategory(str, Enum):
    DOCUMENTS = "Documents"
    IMAGES = "Images"
    VIDEOS = "Videos"
    AUDIO = "Audio"
    SOFTWARE = "Software"
    ARCHIVES = "Archives"
    OTHER = "Other"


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
    http_status: Optional[int] = None
    is_hls: bool = False
    is_dash: bool = False


@dataclass(frozen=True)
class ChunkAllocationPlan:
    effective_connections: int
    requested_connections: int
    chunk_size_bytes: int
    clamped: bool = False
    constraint_notice: Optional[str] = None


@dataclass(frozen=True)
class ChunkEvent:
    download_id: str
    chunk_id: str
    chunk_index: int
    byte_start: int
    byte_end: int
    chunk_size: int
    downloaded_bytes: int
    progress: float
    speed: float
    status: str
    retry_count: int
    connection_id: Optional[str]
    timestamp: float
    error: Optional[str] = None


@dataclass
class ChunkRecord:
    chunk_index: int
    start_byte: int
    end_byte: int
    downloaded_bytes: int = 0
    status: ChunkStatus = ChunkStatus.PENDING
    chunk_id: str = ""
    connection_id: Optional[str] = None
    http_status: Optional[int] = None
    retry_count: int = 0
    current_speed_bps: float = 0.0
    last_activity_at: Optional[float] = None
    last_error: Optional[str] = None

    @property
    def total_bytes(self) -> int:
        return max(0, (self.end_byte - self.start_byte) + 1)

    @property
    def remaining_start_byte(self) -> int:
        return self.start_byte + self.downloaded_bytes

    @property
    def progress_percent(self) -> float:
        total = self.total_bytes
        if total <= 0:
            return 100.0 if self.status == ChunkStatus.COMPLETED else 0.0
        return min(100.0, (self.downloaded_bytes / total) * 100.0)


@dataclass
class DownloadJob:
    id: str
    url: str
    filename: str
    destination_dir: str
    profile: DownloadProfile = DownloadProfile.MAX_SPEED
    status: DownloadStatus = DownloadStatus.QUEUED
    chunk_mode: ChunkMode = ChunkMode.AUTOMATIC
    requested_chunks: int = 8
    effective_chunks: int = 8
    chunk_size_mode: ChunkSizeMode = ChunkSizeMode.AUTOMATIC
    manual_chunk_size_kb: int = 1024
    max_retries: int = 5
    connection_timeout_seconds: int = 15
    auto_adjust_connections: bool = True
    constraint_notice: Optional[str] = None
    total_bytes: Optional[int] = None
    downloaded_bytes: int = 0
    active_connections: int = 0
    speed_bps: float = 0.0
    average_speed_bps: float = 0.0
    peak_speed_bps: float = 0.0
    active_elapsed_seconds: float = 0.0
    wall_clock_seconds: float = 0.0
    verification_duration_seconds: float = 0.0
    http_status: Optional[int] = None
    health_status: str = "healthy"
    verification_status: str = "pending"
    speed_limit_bps: Optional[int] = None
    expected_sha256: Optional[str] = None
    actual_sha256: Optional[str] = None
    etag: Optional[str] = None
    last_modified: Optional[str] = None
    content_type: Optional[str] = None
    supports_ranges: bool = False
    retry_count: int = 0
    error_message: Optional[str] = None
    priority: QueuePriority = QueuePriority.NORMAL
    queue_position: int = 0
    queue_added_at: Optional[float] = None
    scheduled_for: Optional[str] = None
    source: str = "manual"
    category: Optional[str] = None
    organized_path: Optional[str] = None
    original_path: Optional[str] = None
    duplicate_status: str = "none"
    duplicate_action: DuplicateAction = DuplicateAction.ASK
    chunks: list[ChunkRecord] = field(default_factory=list)
