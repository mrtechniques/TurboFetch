from __future__ import annotations

import ipaddress
import os
import secrets
import socket
import time
from collections import defaultdict, deque
from typing import Optional
from urllib.parse import urlparse

from fastapi import Header, HTTPException, Request, status

SESSION_SECRET = os.environ.get("TURBOFETCH_SESSION_SECRET") or secrets.token_hex(32)


class RateLimiter:
    def __init__(self, max_requests: int = 120, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        now = time.monotonic()
        bucket = self._buckets[key]
        cutoff = now - self.window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded",
            )
        bucket.append(now)


def is_ip_disallowed(ip_str: str) -> bool:
    addr = ipaddress.ip_address(ip_str)
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def validate_public_http_url(raw_url: str) -> str:
    """
    Validate URL syntax and block SSRF targets (loopback, private, link-local, metadata IPs).
    """
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http and https URLs are permitted")
    if not parsed.hostname:
        raise HTTPException(status_code=400, detail="URL must contain a valid hostname")

    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0", "169.254.169.254"):
        raise HTTPException(status_code=403, detail="Blocked internal or metadata host")

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail=f"DNS resolution failed: {exc}") from exc

    for info in infos:
        resolved_ip = info[4][0]
        if is_ip_disallowed(resolved_ip):
            raise HTTPException(status_code=403, detail="Resolved IP falls inside disallowed private/reserved range")

    return parsed.geturl()


def extract_bearer_token(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Bearer device token")
    return authorization.removeprefix("Bearer ").strip()


def require_client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"
