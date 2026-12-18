from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import secrets
import subprocess
import uuid
from dataclasses import asdict
from http import HTTPStatus
from pathlib import Path
from typing import Any, Optional

from .bandwidth_manager import BandwidthScheduleRule
from .downloader import TurboFetchEngine, resolve_confined_path, sanitize_filename, validate_public_http_url
from .local_state import LocalStateStore
from .models import (
    BandwidthAllocationMode,
    ChunkEvent,
    ChunkMode,
    ChunkSizeMode,
    DownloadJob,
    DownloadProfile,
    DownloadStatus,
    DuplicateAction,
    QueuePriority,
)
from .organizer import OrganizationRule
from .telemetry import DownloadMetricsEvent


def _open_local_path(target: Path) -> None:
    system = platform.system().lower()
    if system == "windows":
        os.startfile(str(target))  # type: ignore[attr-defined]
    elif system == "darwin":
        subprocess.Popen(["open", str(target)])
    else:
        subprocess.Popen(["xdg-open", str(target)])


def _allowed_origins() -> set[str]:
    origins = {"http://localhost:3000", "http://127.0.0.1:3000"}
    extra = os.environ.get("TURBOFETCH_ALLOWED_ORIGINS", "")
    for item in extra.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned.startswith("https://") or cleaned.startswith("http://localhost") or cleaned.startswith("http://127.0.0.1"):
            origins.add(cleaned)
    return origins


class LocalIPCServer:
    """
    Localhost-only (127.0.0.1) IPC server bridging Flutter Desktop / Web Dashboard
    to the local Python TurboFetchEngine process with Bearer token & CORS origin checks.
    """

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 47820,
        db_path: str = os.environ.get("TURBOFETCH_LOCAL_DB", "./turbofetch_local.db"),
    ) -> None:
        self.host = host
        self.port = port
        self.store = LocalStateStore(db_path)
        self.latest_metrics: dict[str, dict[str, Any]] = {}
        self.recent_chunk_events: dict[str, list[dict[str, Any]]] = {}
        self.engine = TurboFetchEngine(
            self.store,
            on_progress=self._on_progress,
            on_chunk_event=self._on_chunk_event,
        )
        self.ipc_token = os.environ.get("TURBOFETCH_IPC_TOKEN") or secrets.token_hex(24)

    def _on_progress(self, job: DownloadJob, event: Optional[DownloadMetricsEvent]) -> None:
        if event is not None:
            self.latest_metrics[job.id] = asdict(event)

    def _on_chunk_event(self, event: ChunkEvent) -> None:
        bucket = self.recent_chunk_events.setdefault(event.download_id, [])
        bucket.append(asdict(event))
        if len(bucket) > 120:
            del bucket[:-120]

    def _is_authorized(self, headers: dict[str, str]) -> bool:
        auth = headers.get("authorization", "")
        if not auth.startswith("Bearer "):
            return False
        token = auth[7:].strip()
        return bool(token) and hmac.compare_digest(token, self.ipc_token)

    async def handle_connection(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request_line = await reader.readline()
            if not request_line:
                return
            parts = request_line.decode("utf-8", errors="replace").strip().split(" ")
            if len(parts) < 2:
                return
            method, path = parts[0], parts[1]

            headers: dict[str, str] = {}
            while True:
                line = await reader.readline()
                if line in (b"\r\n", b"\n", b""):
                    break
                if b":" in line:
                    k, v = line.decode("utf-8", errors="replace").split(":", 1)
                    headers[k.strip().lower()] = v.strip()

            origin = headers.get("origin", "").rstrip("/")
            allowed_origin = origin if origin in _allowed_origins() else None

            content_length = int(headers.get("content-length", "0"))
            if content_length < 0 or content_length > 1024 * 1024:
                await self._send_json(writer, HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Payload too large"}, allowed_origin)
                return
            body_raw = await reader.readexactly(content_length) if content_length > 0 else b""

            if method == "OPTIONS":
                await self._send_json(writer, HTTPStatus.NO_CONTENT, {}, allowed_origin)
                return

            if path == "/health" and method == "GET":
                await self._send_json(
                    writer,
                    HTTPStatus.OK,
                    {
                        "engine": "turbofetch-core",
                        "status": "ready",
                        "local_only": True,
                        "jobs_count": len(self.store.list_jobs()),
                    },
                    allowed_origin,
                )
                return

            if not self._is_authorized(headers):
                await self._send_json(
                    writer,
                    HTTPStatus.UNAUTHORIZED,
                    {"error": "Valid Bearer TURBOFETCH_IPC_TOKEN required"},
                    allowed_origin,
                )
                return

            if path == "/jobs" and method == "GET":
                jobs = [asdict(j) for j in self.store.list_jobs()]
                await self._send_json(writer, HTTPStatus.OK, {"jobs": jobs}, allowed_origin)
                return

            if path == "/bandwidth" and method == "GET":
                await self._send_json(
                    writer,
                    HTTPStatus.OK,
                    self.engine.bandwidth_manager.get_snapshot(),
                    allowed_origin,
                )
                return

            if path == "/organization/history" and method == "GET":
                await self._send_json(
                    writer,
                    HTTPStatus.OK,
                    {"history": self.store.get_organization_history()},
                    allowed_origin,
                )
                return

            if path.startswith("/jobs/") and method == "GET":
                segments = [s for s in path.split("/") if s]
                if len(segments) == 3 and segments[2] == "metrics":
                    job_id = segments[1]
                    job = self.store.get_job(job_id)
                    if not job:
                        await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Job not found"}, allowed_origin)
                        return
                    await self._send_json(
                        writer,
                        HTTPStatus.OK,
                        {
                            "job": asdict(job),
                            "metrics": self.latest_metrics.get(job_id),
                            "chunk_events": self.recent_chunk_events.get(job_id, []),
                        },
                        allowed_origin,
                    )
                    return

            if path == "/jobs" and method == "POST":
                payload = json.loads(body_raw.decode("utf-8") or "{}")
                try:
                    url = validate_public_http_url(str(payload.get("url", "")))
                except ValueError as err:
                    await self._send_json(writer, HTTPStatus.FORBIDDEN, {"error": str(err)}, allowed_origin)
                    return

                job_id = str(payload.get("id") or uuid.uuid4())
                filename = sanitize_filename(str(payload.get("filename") or "download.bin"))
                dest = str(payload.get("destination_dir") or str(Path.home() / "Downloads" / "TurboFetch"))
                profile = DownloadProfile(payload.get("profile", DownloadProfile.MAX_SPEED.value))
                chunk_mode = ChunkMode(payload.get("chunk_mode", ChunkMode.AUTOMATIC.value))
                requested_chunks = max(1, min(64, int(payload.get("requested_chunks", 8))))
                chunk_size_mode = ChunkSizeMode(payload.get("chunk_size_mode", ChunkSizeMode.AUTOMATIC.value))
                manual_chunk_size_kb = max(64, int(payload.get("manual_chunk_size_kb", 1024)))
                max_retries = max(0, min(20, int(payload.get("max_retries", 5))))
                timeout_sec = max(5, min(120, int(payload.get("connection_timeout_seconds", 15))))
                auto_adjust = bool(payload.get("auto_adjust_connections", True))
                speed_limit_kbps = max(0, int(payload.get("speed_limit_kbps", 0)))
                expected_sha = payload.get("expected_sha256")
                expected_sha256 = str(expected_sha).strip().lower() if isinstance(expected_sha, str) and expected_sha.strip() else None

                raw_priority = str(payload.get("priority", QueuePriority.NORMAL.value)).lower()
                priority = QueuePriority(raw_priority) if raw_priority in ("high", "normal", "low") else QueuePriority.NORMAL
                raw_dup = str(payload.get("duplicate_action", DuplicateAction.ASK.value)).lower()
                dup_action = DuplicateAction(raw_dup) if raw_dup in ("ask", "skip", "rename", "replace", "keep_both") else DuplicateAction.ASK

                job = DownloadJob(
                    id=job_id,
                    url=url,
                    filename=filename,
                    destination_dir=dest,
                    profile=profile,
                    status=DownloadStatus.QUEUED,
                    chunk_mode=chunk_mode,
                    requested_chunks=requested_chunks,
                    effective_chunks=requested_chunks,
                    chunk_size_mode=chunk_size_mode,
                    manual_chunk_size_kb=manual_chunk_size_kb,
                    max_retries=max_retries,
                    connection_timeout_seconds=timeout_sec,
                    auto_adjust_connections=auto_adjust,
                    speed_limit_bps=(speed_limit_kbps * 1024) if speed_limit_kbps > 0 else None,
                    expected_sha256=expected_sha256,
                    priority=priority,
                    scheduled_for=payload.get("scheduled_for"),
                    source=str(payload.get("source") or "manual"),
                    category=payload.get("category"),
                    duplicate_action=dup_action,
                )
                try:
                    self.engine.start_job(job)
                except ValueError as err:
                    await self._send_json(writer, HTTPStatus.CONFLICT, {"error": str(err)}, allowed_origin)
                    return
                await self._send_json(writer, HTTPStatus.CREATED, {"job": asdict(job)}, allowed_origin)
                return

            if path == "/jobs/reorder" and method == "POST":
                payload = json.loads(body_raw.decode("utf-8") or "{}")
                ordered_ids = payload.get("ordered_ids")
                if not isinstance(ordered_ids, list):
                    await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": "ordered_ids array required"}, allowed_origin)
                    return
                ordered = self.engine.reorder_queue([str(x) for x in ordered_ids])
                await self._send_json(writer, HTTPStatus.OK, {"jobs": [asdict(j) for j in ordered]}, allowed_origin)
                return

            if path == "/queue/action" and method == "POST":
                payload = json.loads(body_raw.decode("utf-8") or "{}")
                q_action = str(payload.get("action") or "")
                if q_action == "pause_queue":
                    self.engine.pause_queue()
                elif q_action == "resume_queue":
                    self.engine.resume_queue()
                elif q_action == "clear_completed":
                    removed = self.store.clear_completed_and_failed()
                    await self._send_json(writer, HTTPStatus.OK, {"status": "ok", "removed": removed}, allowed_origin)
                    return
                else:
                    await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": "Unknown queue action"}, allowed_origin)
                    return
                await self._send_json(
                    writer,
                    HTTPStatus.OK,
                    {"status": "ok", "queue_paused": self.engine.scheduler.config.queue_paused},
                    allowed_origin,
                )
                return

            if path == "/settings" and method == "PATCH":
                payload = json.loads(body_raw.decode("utf-8") or "{}")
                if "max_concurrent_downloads" in payload:
                    self.engine.set_max_concurrent_downloads(int(payload["max_concurrent_downloads"]))
                if "max_queued_downloads" in payload:
                    self.engine.scheduler.update_config(max_queued_downloads=int(payload["max_queued_downloads"]))
                if "max_total_connections" in payload:
                    self.engine.scheduler.update_config(max_total_connections=int(payload["max_total_connections"]))
                if "queue_paused" in payload:
                    if payload["queue_paused"]:
                        self.engine.pause_queue()
                    else:
                        self.engine.resume_queue()
                if "speed_limit_kbps" in payload:
                    kbps = max(0, int(payload["speed_limit_kbps"]))
                    self.engine.bandwidth_manager.set_global_limit(kbps * 1024 if kbps > 0 else None)
                if "bandwidth_allocation_mode" in payload:
                    mode_str = str(payload["bandwidth_allocation_mode"])
                    if mode_str in ("equal", "priority"):
                        self.engine.bandwidth_manager.set_allocation_mode(BandwidthAllocationMode(mode_str))
                if isinstance(payload.get("bandwidth_schedules"), list):
                    rules = [
                        BandwidthScheduleRule(
                            id=str(r.get("id") or uuid.uuid4().hex[:8]),
                            name=str(r.get("name") or "Schedule"),
                            enabled=bool(r.get("enabled", True)),
                            days=[int(d) for d in r.get("days", [0, 1, 2, 3, 4, 5, 6])],
                            start_hhmm=str(r.get("start_hhmm") or "01:00"),
                            end_hhmm=str(r.get("end_hhmm") or "06:00"),
                            action=str(r.get("action") or "limit"),
                            limit_kbps=max(0, int(r.get("limit_kbps") or 0)),
                        )
                        for r in payload["bandwidth_schedules"]
                        if isinstance(r, dict)
                    ]
                    self.engine.bandwidth_manager.set_schedules(rules)
                if "auto_organize_enabled" in payload:
                    self.engine.organizer.config.enabled = bool(payload["auto_organize_enabled"])
                if isinstance(payload.get("naming_pattern"), str):
                    self.engine.organizer.config.naming_pattern = payload["naming_pattern"]
                if isinstance(payload.get("duplicate_policy"), str) and payload["duplicate_policy"] in ("ask", "skip", "rename", "replace", "keep_both"):
                    self.engine.organizer.config.duplicate_policy = DuplicateAction(payload["duplicate_policy"])
                if isinstance(payload.get("category_folders"), dict):
                    self.engine.organizer.config.category_folders.update(
                        {str(k): str(v) for k, v in payload["category_folders"].items()}
                    )
                if isinstance(payload.get("organization_rules"), list):
                    self.engine.organizer.config.rules = [
                        OrganizationRule(
                            id=str(r.get("id") or uuid.uuid4().hex[:8]),
                            name=str(r.get("name") or "Rule"),
                            match_type=str(r.get("match_type") or "extension"),
                            pattern=str(r.get("pattern") or ""),
                            target_category=str(r.get("target_category") or "Other"),
                            target_subfolder=r.get("target_subfolder"),
                            enabled=bool(r.get("enabled", True)),
                            priority=int(r.get("priority", 10)),
                        )
                        for r in payload["organization_rules"]
                        if isinstance(r, dict)
                    ]

                await self._send_json(
                    writer,
                    HTTPStatus.OK,
                    {
                        "max_concurrent_downloads": self.engine.max_concurrent_downloads,
                        "bandwidth": self.engine.bandwidth_manager.get_snapshot(),
                    },
                    allowed_origin,
                )
                return

            if path.startswith("/jobs/") and method == "PATCH":
                segments = [s for s in path.split("/") if s]
                if len(segments) == 3 and segments[2] == "config":
                    job_id = segments[1]
                    payload = json.loads(body_raw.decode("utf-8") or "{}")
                    if "priority" in payload and str(payload["priority"]) in ("high", "normal", "low"):
                        self.engine.set_job_priority(job_id, QueuePriority(str(payload["priority"])))
                    updated = self.engine.update_job_config(
                        job_id,
                        chunk_mode=ChunkMode(payload["chunk_mode"]) if "chunk_mode" in payload else None,
                        requested_chunks=int(payload["requested_chunks"]) if "requested_chunks" in payload else None,
                        speed_limit_bps=(int(payload["speed_limit_kbps"]) * 1024) if "speed_limit_kbps" in payload else None,
                        max_retries=int(payload["max_retries"]) if "max_retries" in payload else None,
                        connection_timeout_seconds=int(payload["connection_timeout_seconds"]) if "connection_timeout_seconds" in payload else None,
                        auto_adjust_connections=bool(payload["auto_adjust_connections"]) if "auto_adjust_connections" in payload else None,
                    )
                    if updated and updated.id in self.engine.bandwidth_manager._active_jobs:
                        self.engine.bandwidth_manager.register_active_job(
                            updated.id, updated.priority, updated.speed_limit_bps
                        )
                    if not updated:
                        await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Job not found"}, allowed_origin)
                        return
                    await self._send_json(writer, HTTPStatus.OK, {"job": asdict(updated)}, allowed_origin)
                    return

            if path.startswith("/jobs/") and method == "POST":
                segments = [s for s in path.split("/") if s]
                if len(segments) == 3:
                    _, job_id, action = segments
                    if action == "pause":
                        self.engine.pause_job(job_id)
                    elif action == "resume":
                        self.engine.resume_job(job_id)
                    elif action == "cancel":
                        self.engine.cancel_job(job_id)
                    elif action == "restart":
                        self.engine.restart_job(job_id)
                    elif action == "retry-chunks":
                        self.engine.retry_failed_chunks(job_id)
                    elif action == "duplicate-resolve":
                        payload = json.loads(body_raw.decode("utf-8") or "{}")
                        dup_act = str(payload.get("action") or "rename")
                        if dup_act not in ("skip", "rename", "replace", "keep_both"):
                            await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": "Invalid duplicate resolution action"}, allowed_origin)
                            return
                        resolved_job = self.engine.resolve_duplicate(job_id, DuplicateAction(dup_act))
                        if not resolved_job:
                            await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Job not found or cannot resolve"}, allowed_origin)
                            return
                        await self._send_json(writer, HTTPStatus.OK, {"status": "ok", "job": asdict(resolved_job)}, allowed_origin)
                        return
                    elif action == "undo-organize":
                        ok, detail, job = self.engine.undo_organization(job_id)
                        if not ok:
                            await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": detail}, allowed_origin)
                            return
                        await self._send_json(writer, HTTPStatus.OK, {"status": "ok", "restored_path": detail, "job": asdict(job) if job else None}, allowed_origin)
                        return
                    elif action in ("open-file", "open-folder"):
                        job = self.store.get_job(job_id)
                        if not job:
                            await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Job not found"}, allowed_origin)
                            return
                        try:
                            target_file = Path(job.organized_path) if job.organized_path else resolve_confined_path(job.destination_dir, job.filename)
                        except ValueError as err:
                            await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": str(err)}, allowed_origin)
                            return
                        target = target_file if action == "open-file" else target_file.parent
                        if not target.exists():
                            await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": f"Path does not exist: {target}"}, allowed_origin)
                            return
                        _open_local_path(target)
                    else:
                        await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Unknown action"}, allowed_origin)
                        return
                    await self._send_json(writer, HTTPStatus.OK, {"status": "ok", "job_id": job_id, "action": action}, allowed_origin)
                    return

            await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Not found"}, allowed_origin)
        finally:
            writer.close()
            await writer.wait_closed()

    async def _send_json(
        self,
        writer: asyncio.StreamWriter,
        status: HTTPStatus,
        payload: Any,
        allowed_origin: Optional[str] = None,
    ) -> None:
        body = b"" if status == HTTPStatus.NO_CONTENT else json.dumps(payload).encode("utf-8")
        headers = [
            f"HTTP/1.1 {status.value} {status.phrase}",
            "Content-Type: application/json",
            f"Content-Length: {len(body)}",
            "X-Content-Type-Options: nosniff",
        ]
        if allowed_origin:
            headers.extend([
                f"Access-Control-Allow-Origin: {allowed_origin}",
                "Vary: Origin",
                "Access-Control-Allow-Methods: GET, POST, PATCH, OPTIONS",
                "Access-Control-Allow-Headers: Content-Type, Authorization",
                "Access-Control-Allow-Private-Network: true",
                "Access-Control-Max-Age: 600",
            ])
        headers.extend(["Connection: close", "", ""])
        writer.write("\r\n".join(headers).encode("utf-8") + body)
        await writer.drain()

    async def serve_forever(self) -> None:
        self.engine.recover_interrupted_jobs()
        server = await asyncio.start_server(self.handle_connection, self.host, self.port)
        async with server:
            await server.serve_forever()


if __name__ == "__main__":  # pragma: no cover
    srv = LocalIPCServer()
    print(f"TurboFetch Local IPC listening on http://{srv.host}:{srv.port} (IPC Bearer token configured)")
    asyncio.run(srv.serve_forever())
