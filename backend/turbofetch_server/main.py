from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import uuid
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .database import DeviceModel, DownloadJobModel, SessionLocal, UserModel, init_db, utcnow
from .security import RateLimiter, extract_bearer_token, require_client_ip, validate_public_http_url

app = FastAPI(
    title="TurboFetch Control Plane API",
    version="1.1.0",
    description="Central orchestration API for TurboFetch Desktop, Mobile, and Web. Never proxies download bytes.",
)
rate_limiter = RateLimiter(max_requests=120, window_seconds=60)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@app.on_event("startup")
def on_startup() -> None:
    init_db()


class RegisterDeviceRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    platform: Literal["windows", "android", "web"]
    engine_version: str = Field(default="1.0.0", max_length=32)


class CreateJobRequest(BaseModel):
    url: str
    filename: str = Field(min_length=1, max_length=255)
    destination_dir: str = Field(min_length=1, max_length=512)
    profile: Literal["max_speed", "balanced"] = "max_speed"
    chunk_mode: Literal["automatic", "manual"] = "automatic"
    requested_chunks: int = Field(default=8, ge=1, le=64)
    chunk_size_mode: Literal["automatic", "manual"] = "automatic"
    manual_chunk_size_kb: int = Field(default=1024, ge=64, le=65536)
    max_retries: int = Field(default=5, ge=0, le=20)
    connection_timeout_seconds: int = Field(default=15, ge=5, le=120)
    speed_limit_kbps: int = Field(default=0, ge=0)
    auto_adjust_connections: bool = True
    priority: Literal["high", "normal", "low"] = "normal"
    source: str = Field(default="manual", max_length=32)
    category: str = Field(default="Other", max_length=32)
    device_id: Optional[str] = None


class UpdateJobConfigRequest(BaseModel):
    chunk_mode: Optional[Literal["automatic", "manual"]] = None
    requested_chunks: Optional[int] = Field(default=None, ge=1, le=64)
    speed_limit_kbps: Optional[int] = Field(default=None, ge=0)
    max_retries: Optional[int] = Field(default=None, ge=0, le=20)
    connection_timeout_seconds: Optional[int] = Field(default=None, ge=5, le=120)
    auto_adjust_connections: Optional[bool] = None
    priority: Optional[Literal["high", "normal", "low"]] = None
    category: Optional[str] = Field(default=None, max_length=32)


class InspectUrlRequest(BaseModel):
    url: str


class SyncStateRequest(BaseModel):
    status: Literal["queued", "downloading", "paused", "completed", "failed", "cancelled"]
    downloaded_bytes: int = Field(ge=0)
    total_bytes: Optional[int] = Field(default=None, ge=0)
    effective_chunks: Optional[int] = Field(default=None, ge=1, le=64)
    constraint_notice: Optional[str] = None
    sha256: Optional[str] = None
    organized_path: Optional[str] = None
    category: Optional[str] = None
    duplicate_status: Optional[str] = None


def authenticate_device(token: str = Depends(extract_bearer_token), db: Session = Depends(get_db)) -> DeviceModel:
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    device = db.query(DeviceModel).filter(DeviceModel.token_hash == token_hash).first()
    if not device:
        raise HTTPException(status_code=401, detail="Unknown or revoked device token")
    device.last_seen_at = utcnow()
    db.commit()
    return device


class ConnectionManager:
    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.active:
            self.active.remove(ws)

    async def broadcast(self, message: dict) -> None:
        for ws in list(self.active):
            try:
                await ws.send_json(message)
            except Exception:
                self.disconnect(ws)


ws_manager = ConnectionManager()


@app.get("/api/v1/health")
def health() -> dict:
    return {"service": "turbofetch-server", "status": "ok", "file_proxy": False}


@app.post("/api/v1/devices/register")
def register_device(
    payload: RegisterDeviceRequest,
    client_ip: str = Depends(require_client_ip),
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
) -> dict:
    rate_limiter.check(client_ip)
    bootstrap_secret = os.environ.get("TURBOFETCH_BOOTSTRAP_SECRET", "").strip()
    existing_devices = db.query(DeviceModel).count()

    if bootstrap_secret:
        provided = authorization.removeprefix("Bearer ").strip() if authorization and authorization.startswith("Bearer ") else ""
        if not hmac.compare_digest(provided, bootstrap_secret):
            raise HTTPException(status_code=401, detail="Valid bootstrap secret required")
    elif existing_devices > 0:
        token = extract_bearer_token(authorization)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        if not db.query(DeviceModel).filter(DeviceModel.token_hash == token_hash).first():
            raise HTTPException(status_code=401, detail="Authenticated device or operator token required")

    default_user = db.query(UserModel).first()
    if not default_user:
        default_user = UserModel(
            id=str(uuid.uuid4()),
            email="operator@instabox.local",
            password_hash="bootstrap-claim-required",
            default_profile="max_speed",
        )
        db.add(default_user)
        db.flush()

    raw_token = f"tf_dev_{secrets.token_urlsafe(32)}"
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    device = DeviceModel(
        id=str(uuid.uuid4()),
        user_id=default_user.id,
        name=payload.name,
        platform=payload.platform,
        token_hash=token_hash,
        engine_version=payload.engine_version,
    )
    db.add(device)
    db.commit()
    return {"device_id": device.id, "device_token": raw_token}


@app.post("/api/v1/inspect")
def inspect_url_policy(
    payload: InspectUrlRequest,
    device: DeviceModel = Depends(authenticate_device),
    client_ip: str = Depends(require_client_ip),
) -> dict:
    rate_limiter.check(f"{device.id}:{client_ip}")
    validated_url = validate_public_http_url(payload.url)
    return {
        "validated_url": validated_url,
        "ssrf_safe": True,
        "proxy_mode": "direct_device_fetch_only",
    }


@app.post("/api/v1/jobs")
async def create_job(
    payload: CreateJobRequest,
    device: DeviceModel = Depends(authenticate_device),
    db: Session = Depends(get_db),
) -> dict:
    validated_url = validate_public_http_url(payload.url)
    job = DownloadJobModel(
        id=str(uuid.uuid4()),
        user_id=device.user_id,
        device_id=payload.device_id or device.id,
        url=validated_url,
        filename=payload.filename,
        destination_dir=payload.destination_dir,
        profile=payload.profile,
        chunk_mode=payload.chunk_mode,
        requested_chunks=payload.requested_chunks,
        effective_chunks=payload.requested_chunks,
        chunk_size_mode=payload.chunk_size_mode,
        manual_chunk_size_kb=payload.manual_chunk_size_kb,
        max_retries=payload.max_retries,
        connection_timeout_seconds=payload.connection_timeout_seconds,
        speed_limit_kbps=payload.speed_limit_kbps,
        auto_adjust_connections=payload.auto_adjust_connections,
        priority=payload.priority,
        source=payload.source,
        category=payload.category,
        status="queued",
    )
    db.add(job)
    db.commit()
    await ws_manager.broadcast({"event": "job.created", "job_id": job.id, "profile": job.profile, "priority": job.priority})
    return {"id": job.id, "status": job.status, "priority": job.priority}


@app.patch("/api/v1/jobs/{job_id}/config")
async def update_job_config(
    job_id: str,
    payload: UpdateJobConfigRequest,
    device: DeviceModel = Depends(authenticate_device),
    db: Session = Depends(get_db),
) -> dict:
    job = db.query(DownloadJobModel).filter(DownloadJobModel.id == job_id, DownloadJobModel.user_id == device.user_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    if payload.chunk_mode is not None:
        job.chunk_mode = payload.chunk_mode
    if payload.requested_chunks is not None:
        job.requested_chunks = payload.requested_chunks
    if payload.speed_limit_kbps is not None:
        job.speed_limit_kbps = payload.speed_limit_kbps
    if payload.max_retries is not None:
        job.max_retries = payload.max_retries
    if payload.connection_timeout_seconds is not None:
        job.connection_timeout_seconds = payload.connection_timeout_seconds
    if payload.auto_adjust_connections is not None:
        job.auto_adjust_connections = payload.auto_adjust_connections
    if payload.priority is not None:
        job.priority = payload.priority
    if payload.category is not None:
        job.category = payload.category

    if job.status in ("downloading", "paused"):
        job.constraint_notice = "Updated safely during active job; completed chunks and byte boundaries preserved."

    db.commit()
    await ws_manager.broadcast({"event": "job.updated", "job_id": job.id, "status": job.status})
    return {"id": job.id, "constraint_notice": job.constraint_notice}


@app.patch("/api/v1/jobs/{job_id}/sync")
async def sync_job_state(
    job_id: str,
    payload: SyncStateRequest,
    device: DeviceModel = Depends(authenticate_device),
    db: Session = Depends(get_db),
) -> dict:
    job = db.query(DownloadJobModel).filter(DownloadJobModel.id == job_id, DownloadJobModel.user_id == device.user_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    job.status = payload.status
    job.downloaded_bytes = payload.downloaded_bytes
    if payload.total_bytes is not None:
        job.total_bytes = payload.total_bytes
    if payload.effective_chunks is not None:
        job.effective_chunks = payload.effective_chunks
    if payload.constraint_notice is not None:
        job.constraint_notice = payload.constraint_notice
    if payload.sha256:
        job.sha256 = payload.sha256
    if payload.organized_path is not None:
        job.organized_path = payload.organized_path
    if payload.category is not None:
        job.category = payload.category
    if payload.duplicate_status is not None:
        job.duplicate_status = payload.duplicate_status
    db.commit()
    await ws_manager.broadcast({"event": "job.updated", "job_id": job.id, "status": job.status})
    return {"id": job.id, "status": job.status}


class UpdateUserSettingsRequest(BaseModel):
    default_profile: Optional[Literal["max_speed", "balanced"]] = None
    chunk_mode: Optional[Literal["automatic", "manual"]] = None
    manual_chunk_count: Optional[int] = Field(default=None, ge=1, le=64)
    chunk_size_mode: Optional[Literal["automatic", "manual"]] = None
    manual_chunk_size_kb: Optional[int] = Field(default=None, ge=64, le=65536)
    max_concurrent_downloads: Optional[int] = Field(default=None, ge=1, le=12)
    max_retries: Optional[int] = Field(default=None, ge=0, le=20)
    connection_timeout_seconds: Optional[int] = Field(default=None, ge=5, le=120)
    speed_limit_kbps: Optional[int] = Field(default=None, ge=0)
    auto_adjust_connections: Optional[bool] = None
    bandwidth_allocation_mode: Optional[Literal["priority", "equal"]] = None
    auto_organize_enabled: Optional[bool] = None
    duplicate_policy: Optional[Literal["ask", "skip", "rename", "replace", "keep_both"]] = None
    theme_mode: Optional[Literal["light", "dark", "system"]] = None


@app.get("/api/v1/settings")
def get_user_settings(
    device: DeviceModel = Depends(authenticate_device),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(UserModel).filter(UserModel.id == device.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return {
        "default_profile": user.default_profile,
        "chunk_mode": user.chunk_mode,
        "manual_chunk_count": user.manual_chunk_count,
        "chunk_size_mode": user.chunk_size_mode,
        "manual_chunk_size_kb": user.manual_chunk_size_kb,
        "max_concurrent_downloads": user.max_concurrent_downloads,
        "max_retries": user.max_retries,
        "connection_timeout_seconds": user.connection_timeout_seconds,
        "speed_limit_kbps": user.speed_limit_kbps,
        "auto_adjust_connections": user.auto_adjust_connections,
        "bandwidth_allocation_mode": user.bandwidth_allocation_mode,
        "auto_organize_enabled": user.auto_organize_enabled,
        "duplicate_policy": user.duplicate_policy,
        "theme_mode": user.theme_mode,
    }


@app.patch("/api/v1/settings")
async def update_user_settings(
    payload: UpdateUserSettingsRequest,
    device: DeviceModel = Depends(authenticate_device),
    db: Session = Depends(get_db),
) -> dict:
    user = db.query(UserModel).filter(UserModel.id == device.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    for field_name, field_val in payload.model_dump(exclude_none=True).items():
        setattr(user, field_name, field_val)
    db.commit()
    await ws_manager.broadcast({"event": "settings.updated", "user_id": user.id})
    return get_user_settings(device=device, db=db)


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
