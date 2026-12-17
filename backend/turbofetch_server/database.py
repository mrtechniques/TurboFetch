from __future__ import annotations

import os
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, create_engine
from sqlalchemy.orm import declarative_base, relationship, sessionmaker

DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./turbofetch_server.db")

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
Base = declarative_base()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UserModel(Base):
    __tablename__ = "users"

    id = Column(String(64), primary_key=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    default_profile = Column(String(32), nullable=False, default="max_speed")
    chunk_mode = Column(String(16), nullable=False, default="automatic")
    manual_chunk_count = Column(Integer, nullable=False, default=8)
    chunk_size_mode = Column(String(16), nullable=False, default="automatic")
    manual_chunk_size_kb = Column(Integer, nullable=False, default=1024)
    max_concurrent_downloads = Column(Integer, nullable=False, default=3)
    max_retries = Column(Integer, nullable=False, default=5)
    connection_timeout_seconds = Column(Integer, nullable=False, default=15)
    speed_limit_kbps = Column(Integer, nullable=False, default=0)
    auto_adjust_connections = Column(Boolean, nullable=False, default=True)
    bandwidth_allocation_mode = Column(String(16), nullable=False, default="priority")
    auto_organize_enabled = Column(Boolean, nullable=False, default=True)
    duplicate_policy = Column(String(16), nullable=False, default="rename")
    theme_mode = Column(String(16), nullable=False, default="light")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    devices = relationship("DeviceModel", back_populates="user", cascade="all, delete-orphan")


class DeviceModel(Base):
    __tablename__ = "devices"

    id = Column(String(64), primary_key=True)
    user_id = Column(String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    platform = Column(String(32), nullable=False)  # windows | android | web
    token_hash = Column(String(128), nullable=False, unique=True)
    engine_version = Column(String(32), nullable=False)
    last_seen_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    user = relationship("UserModel", back_populates="devices")


class DownloadJobModel(Base):
    __tablename__ = "download_jobs"

    id = Column(String(64), primary_key=True)
    user_id = Column(String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    device_id = Column(String(64), ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True)
    url = Column(Text, nullable=False)
    filename = Column(String(255), nullable=False)
    destination_dir = Column(Text, nullable=False)
    profile = Column(String(32), nullable=False, default="max_speed")
    chunk_mode = Column(String(16), nullable=False, default="automatic")
    requested_chunks = Column(Integer, nullable=False, default=8)
    effective_chunks = Column(Integer, nullable=False, default=8)
    chunk_size_mode = Column(String(16), nullable=False, default="automatic")
    manual_chunk_size_kb = Column(Integer, nullable=False, default=1024)
    max_retries = Column(Integer, nullable=False, default=5)
    connection_timeout_seconds = Column(Integer, nullable=False, default=15)
    speed_limit_kbps = Column(Integer, nullable=False, default=0)
    auto_adjust_connections = Column(Boolean, nullable=False, default=True)
    constraint_notice = Column(Text, nullable=True)
    status = Column(String(32), nullable=False, default="queued")
    priority = Column(String(16), nullable=False, default="normal")
    source = Column(String(32), nullable=False, default="manual")
    category = Column(String(32), nullable=False, default="Other")
    organized_path = Column(Text, nullable=True)
    duplicate_status = Column(String(32), nullable=True)
    total_bytes = Column(Integer, nullable=True)
    downloaded_bytes = Column(Integer, nullable=False, default=0)
    supports_ranges = Column(Boolean, nullable=False, default=False)
    etag = Column(String(255), nullable=True)
    last_modified = Column(String(255), nullable=True)
    sha256 = Column(String(64), nullable=True)
    queue_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
