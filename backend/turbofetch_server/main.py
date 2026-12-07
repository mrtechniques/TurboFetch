from __future__ import annotations

import hashlib
import secrets
import uuid
from typing import Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .database import DeviceModel, DownloadJobModel, SessionLocal, UserModel, init_db, utcnow
from .security import RateLimiter, extract_bearer_token, require_client_ip, validate_public_http_url

app = FastAPI(
    title="TurboFetch Control Plane API",
    version="1.0.0",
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
    device_id: Optional[str] = None


class InspectUrlRequest(BaseModel):
    url: str


class SyncStateRequest(BaseModel):
    status: Literal["queued", "downloading", "paused", "completed", "failed", "cancelled"]
    downloaded_bytes: int = Field(ge=0)
    total_bytes: Optional[int] = Field(default=None, ge=0)
    sha256: Optional[str] = None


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
    db: Session = Depends(get_db),
) -> dict:
    rate_limiter.check(client_ip)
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
    """
    Validates URL syntax and SSRF safety without downloading file payloads.
    Actual file fetching occurs directly on the user's device engine.
    """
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
        status="queued",
    )
    db.add(job)
    db.commit()
    await ws_manager.broadcast({"event": "job.created", "job_id": job.id, "profile": job.profile})
    return {"id": job.id, "status": job.status}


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
    if payload.sha256:
        job.sha256 = payload.sha256
    db.commit()
    await ws_manager.broadcast({"event": "job.updated", "job_id": job.id, "status": job.status})
    return {"id": job.id, "status": job.status}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
