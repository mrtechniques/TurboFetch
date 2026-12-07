from __future__ import annotations

import asyncio
import shutil
from pathlib import Path
from typing import Optional


DRM_MARKERS = (
    "#EXT-X-KEY:METHOD=SAMPLE-AES",
    "urn:mpeg:dash:mp4protection",
    "com.widevine.alpha",
    "com.apple.fps",
    "com.microsoft.playready",
)


class MediaProcessingError(RuntimeError):
    pass


def detect_drm_in_manifest(manifest_text: str) -> Optional[str]:
    lowered = manifest_text.lower()
    for marker in DRM_MARKERS:
        if marker.lower() in lowered:
            return marker
    return None


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


async def remux_hls_or_dash(manifest_url: str, output_path: Path, user_agent: str = "TurboFetch/1.0") -> Path:
    """
    Remux non-DRM HLS (.m3u8) or DASH (.mpd) streams into MP4/MKV using FFmpeg.
    Uses exec-style argument arrays (never shell=True).
    """
    if not ffmpeg_available():
        raise MediaProcessingError("FFmpeg binary not found in PATH")

    if not (manifest_url.startswith("https://") or manifest_url.startswith("http://")):
        raise ValueError("Invalid media manifest URL scheme")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-y",
        "-user_agent",
        user_agent,
        "-i",
        manifest_url,
        "-c",
        "copy",
        "-bsf:a",
        "aac_adtstoasc",
        str(output_path),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise MediaProcessingError(f"FFmpeg failed ({proc.returncode}): {stderr.decode(errors='replace')[:400]}")
    return output_path
