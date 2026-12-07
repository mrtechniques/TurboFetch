from __future__ import annotations

import asyncio
import json
import os
import secrets
import uuid
from dataclasses import asdict
from http import HTTPStatus
from pathlib import Path
from typing import Any

from .downloader import TurboFetchEngine, sanitize_filename
from .local_state import LocalStateStore
from .models import DownloadJob, DownloadProfile, DownloadStatus


class LocalIPCServer:
    """
    Localhost-only (127.0.0.1) IPC server bridging Flutter Desktop / Web Dashboard
    to the local Python TurboFetchEngine process.
    """

    def __init__(self, host: str = "127.0.0.1", port: int = 47820, db_path: str = "./turbofetch_local.db") -> None:
        self.host = host
        self.port = port
        self.store = LocalStateStore(db_path)
        self.engine = TurboFetchEngine(self.store)
        self.ipc_token = os.environ.get("TURBOFETCH_IPC_TOKEN") or secrets.token_hex(24)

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

            content_length = int(headers.get("content-length", "0"))
            body_raw = await reader.readexactly(content_length) if content_length > 0 else b""

            if method == "OPTIONS":
                await self._send_json(writer, HTTPStatus.NO_CONTENT, {})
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
                )
                return

            if path == "/jobs" and method == "GET":
                jobs = [asdict(j) for j in self.store.list_jobs()]
                await self._send_json(writer, HTTPStatus.OK, {"jobs": jobs})
                return

            if path == "/jobs" and method == "POST":
                payload = json.loads(body_raw.decode("utf-8") or "{}")
                url = str(payload.get("url", "")).strip()
                if not (url.startswith("http://") or url.startswith("https://")):
                    await self._send_json(writer, HTTPStatus.BAD_REQUEST, {"error": "Invalid URL scheme"})
                    return
                filename = sanitize_filename(str(payload.get("filename") or "download.bin"))
                dest = str(payload.get("destination_dir") or str(Path.home() / "Downloads" / "TurboFetch"))
                profile = DownloadProfile(payload.get("profile", DownloadProfile.MAX_SPEED.value))
                job = DownloadJob(
                    id=str(uuid.uuid4()),
                    url=url,
                    filename=filename,
                    destination_dir=dest,
                    profile=profile,
                    status=DownloadStatus.QUEUED,
                )
                self.engine.start_job(job)
                await self._send_json(writer, HTTPStatus.CREATED, {"job": asdict(job)})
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
                    else:
                        await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Unknown action"})
                        return
                    await self._send_json(writer, HTTPStatus.OK, {"status": "ok", "job_id": job_id, "action": action})
                    return

            await self._send_json(writer, HTTPStatus.NOT_FOUND, {"error": "Not found"})
        finally:
            writer.close()
            await writer.wait_closed()

    async def _send_json(self, writer: asyncio.StreamWriter, status: HTTPStatus, payload: Any) -> None:
        body = b"" if status == HTTPStatus.NO_CONTENT else json.dumps(payload).encode("utf-8")
        headers = [
            f"HTTP/1.1 {status.value} {status.phrase}",
            "Content-Type: application/json",
            f"Content-Length: {len(body)}",
            "Access-Control-Allow-Origin: http://localhost:3000",
            "Access-Control-Allow-Methods: GET, POST, OPTIONS",
            "Access-Control-Allow-Headers: Content-Type, Authorization",
            "Connection: close",
            "",
            "",
        ]
        writer.write("\r\n".join(headers).encode("utf-8") + body)
        await writer.drain()

    async def serve_forever(self) -> None:
        server = await asyncio.start_server(self.handle_connection, self.host, self.port)
        async with server:
            await server.serve_forever()


if __name__ == "__main__":  # pragma: no cover
    asyncio.run(LocalIPCServer().serve_forever())
