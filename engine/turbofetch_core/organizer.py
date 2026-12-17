from __future__ import annotations

import hashlib
import os
import re
import shutil
import time
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from .models import DuplicateAction, FileCategory

CATEGORY_FOLDERS: dict[FileCategory, str] = {
    FileCategory.DOCUMENTS: "Documents",
    FileCategory.IMAGES: "Images",
    FileCategory.VIDEOS: "Videos",
    FileCategory.AUDIO: "Audio",
    FileCategory.SOFTWARE: "Software",
    FileCategory.ARCHIVES: "Archives",
    FileCategory.OTHER: "Other",
}

EXTENSION_CATEGORY_MAP: dict[str, FileCategory] = {
    # Documents
    ".pdf": FileCategory.DOCUMENTS,
    ".doc": FileCategory.DOCUMENTS,
    ".docx": FileCategory.DOCUMENTS,
    ".xls": FileCategory.DOCUMENTS,
    ".xlsx": FileCategory.DOCUMENTS,
    ".ppt": FileCategory.DOCUMENTS,
    ".pptx": FileCategory.DOCUMENTS,
    ".txt": FileCategory.DOCUMENTS,
    ".csv": FileCategory.DOCUMENTS,
    ".rtf": FileCategory.DOCUMENTS,
    ".odt": FileCategory.DOCUMENTS,
    ".md": FileCategory.DOCUMENTS,
    ".epub": FileCategory.DOCUMENTS,
    # Images
    ".jpg": FileCategory.IMAGES,
    ".jpeg": FileCategory.IMAGES,
    ".png": FileCategory.IMAGES,
    ".gif": FileCategory.IMAGES,
    ".webp": FileCategory.IMAGES,
    ".svg": FileCategory.IMAGES,
    ".bmp": FileCategory.IMAGES,
    ".ico": FileCategory.IMAGES,
    ".tiff": FileCategory.IMAGES,
    # Videos
    ".mp4": FileCategory.VIDEOS,
    ".mkv": FileCategory.VIDEOS,
    ".avi": FileCategory.VIDEOS,
    ".mov": FileCategory.VIDEOS,
    ".webm": FileCategory.VIDEOS,
    ".flv": FileCategory.VIDEOS,
    ".m4v": FileCategory.VIDEOS,
    ".ts": FileCategory.VIDEOS,
    ".wmv": FileCategory.VIDEOS,
    # Audio
    ".mp3": FileCategory.AUDIO,
    ".wav": FileCategory.AUDIO,
    ".flac": FileCategory.AUDIO,
    ".aac": FileCategory.AUDIO,
    ".ogg": FileCategory.AUDIO,
    ".m4a": FileCategory.AUDIO,
    ".opus": FileCategory.AUDIO,
    ".wma": FileCategory.AUDIO,
    # Software
    ".exe": FileCategory.SOFTWARE,
    ".msi": FileCategory.SOFTWARE,
    ".apk": FileCategory.SOFTWARE,
    ".deb": FileCategory.SOFTWARE,
    ".rpm": FileCategory.SOFTWARE,
    ".dmg": FileCategory.SOFTWARE,
    ".appimage": FileCategory.SOFTWARE,
    ".iso": FileCategory.SOFTWARE,
    ".pkg": FileCategory.SOFTWARE,
    # Archives
    ".zip": FileCategory.ARCHIVES,
    ".rar": FileCategory.ARCHIVES,
    ".7z": FileCategory.ARCHIVES,
    ".tar": FileCategory.ARCHIVES,
    ".gz": FileCategory.ARCHIVES,
    ".tgz": FileCategory.ARCHIVES,
    ".bz2": FileCategory.ARCHIVES,
    ".xz": FileCategory.ARCHIVES,
    ".zst": FileCategory.ARCHIVES,
}


@dataclass
class OrganizationRule:
    id: str
    name: str
    match_type: str  # 'extension' | 'keyword' | 'domain'
    pattern: str
    target_category: str = "Other"
    target_subfolder: Optional[str] = None
    enabled: bool = True
    priority: int = 10


@dataclass
class OrganizationConfig:
    enabled: bool = True
    naming_pattern: str = "{filename}"
    duplicate_policy: DuplicateAction = DuplicateAction.RENAME
    category_folders: dict[str, str] = field(
        default_factory=lambda: {k.value: v for k, v in CATEGORY_FOLDERS.items()}
    )
    rules: list[OrganizationRule] = field(default_factory=list)


@dataclass
class DuplicateCheckResult:
    is_duplicate: bool
    reason: Optional[str] = None
    matched_path: Optional[str] = None
    matched_job_id: Optional[str] = None
    matched_sha256: Optional[str] = None


@dataclass
class OrganizationOutcome:
    ok: bool
    category: str
    original_path: str
    final_path: str
    duplicate_action_taken: Optional[str] = None
    matched_rule: Optional[str] = None
    skipped: bool = False
    error: Optional[str] = None


def _sanitize_component(component: str, fallback: str = "item") -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", component.strip())
    cleaned = cleaned.strip(". ")
    if cleaned in ("", ".", ".."):
        return fallback
    return cleaned[:160]


def _safe_resolve_under(base_dir: Path, *parts: str) -> Path:
    base = base_dir.expanduser().resolve()
    base.mkdir(parents=True, exist_ok=True)
    safe_parts = [_sanitize_component(p, "item") for p in parts if p and p.strip()]
    if not safe_parts:
        raise ValueError("Resolved target path cannot equal root directory")
    target = base.joinpath(*safe_parts).resolve()
    if not target.is_relative_to(base) or target == base:
        raise ValueError("Blocked unsafe path traversal outside destination root")
    return target


def inspect_file_signature(
    file_path: Path,
    *,
    mime_type: Optional[str] = None,
    filename: Optional[str] = None,
) -> FileCategory:
    """
    Detect true file category from binary magic bytes first, then inspect ZIP container
    contents (APK vs Office OOXML vs generic ZIP), then MIME type, and finally extension.
    """
    head = b""
    try:
        with file_path.open("rb") as fh:
            head = fh.read(512)
    except OSError:
        head = b""

    # 1. Magic byte signatures (prioritized over file extension!)
    if head.startswith(b"%PDF-"):
        return FileCategory.DOCUMENTS
    if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        ext = (Path(filename or file_path.name).suffix or "").lower()
        return FileCategory.SOFTWARE if ext == ".msi" else FileCategory.DOCUMENTS
    if head.startswith(b"{\\rtf"):
        return FileCategory.DOCUMENTS

    # Images
    if (
        head.startswith(b"\x89PNG\r\n\x1a\n")
        or head.startswith(b"\xff\xd8\xff")
        or head.startswith((b"GIF87a", b"GIF89a"))
        or head.startswith(b"BM")
        or (len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP")
    ):
        return FileCategory.IMAGES
    stripped_lower = head.lstrip().lower()
    if stripped_lower.startswith(b"<svg") or b"<svg" in stripped_lower[:256]:
        return FileCategory.IMAGES

    # Videos & Audio
    if head.startswith(b"\x1a\x45\xdf\xa3") or head.startswith(b"FLV\x01"):
        return FileCategory.VIDEOS
    if len(head) >= 12 and head[:4] == b"RIFF":
        kind = head[8:12]
        if kind in (b"AVI ", b"AVIX"):
            return FileCategory.VIDEOS
        if kind == b"WAVE":
            return FileCategory.AUDIO
    if len(head) >= 12 and head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in (b"M4A ", b"M4B "):
            return FileCategory.AUDIO
        return FileCategory.VIDEOS
    if head.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2", b"fLaC")):
        return FileCategory.AUDIO
    if head.startswith(b"OggS"):
        if b"theora" in head.lower() or b"video" in (mime_type or "").lower():
            return FileCategory.VIDEOS
        return FileCategory.AUDIO

    # Software binaries / installers
    if (
        head.startswith(b"MZ")
        or head.startswith(b"\x7fELF")
        or head.startswith((b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe"))
        or head.startswith(b"!<arch>\ndebian-binary")
        or head.startswith(b"\xed\xab\xee\xdb")
    ):
        return FileCategory.SOFTWARE

    # ZIP / APK / Office OOXML container inspection
    if head.startswith((b"PK\x03\x04", b"PK\x05\x06")):
        try:
            with zipfile.ZipFile(file_path, "r") as zf:
                names = zf.namelist()[:200]
                lower_names = {n.lower() for n in names}
                if "androidmanifest.xml" in lower_names or any(n.startswith("res/") for n in lower_names):
                    return FileCategory.SOFTWARE
                if any(n.startswith(("word/", "xl/", "ppt/")) for n in lower_names):
                    return FileCategory.DOCUMENTS
                return FileCategory.ARCHIVES
        except Exception:
            return FileCategory.ARCHIVES

    # Other compressed archives
    if (
        head.startswith(b"Rar!\x1a\x07")
        or head.startswith(b"7z\xbc\xaf\x27\x1c")
        or head.startswith(b"\x1f\x8b\x08")
        or head.startswith(b"BZh")
        or head.startswith(b"\xfd7zXZ\x00")
        or head.startswith(b"\x28\xb5\x2f\xfd")
        or (len(head) > 262 and head[257:262] == b"ustar")
    ):
        return FileCategory.ARCHIVES

    # 2. Check ISO-9660 signature at sector 16 (offset 32769)
    try:
        if file_path.stat().st_size > 32775:
            with file_path.open("rb") as fh:
                fh.seek(32769)
                if fh.read(5) == b"CD001":
                    return FileCategory.SOFTWARE
    except OSError:
        pass

    # 3. MIME type fallback
    ct = (mime_type or "").split(";")[0].strip().lower()
    if ct.startswith("image/"):
        return FileCategory.IMAGES
    if ct.startswith("video/"):
        return FileCategory.VIDEOS
    if ct.startswith("audio/"):
        return FileCategory.AUDIO
    if ct in ("application/pdf", "text/plain", "text/csv", "text/markdown", "application/msword"):
        return FileCategory.DOCUMENTS
    if ct in ("application/x-msdownload", "application/vnd.android.package-archive", "application/x-debian-package"):
        return FileCategory.SOFTWARE
    if ct in ("application/zip", "application/x-tar", "application/gzip", "application/x-7z-compressed", "application/x-rar-compressed"):
        return FileCategory.ARCHIVES

    # 4. Filename extension fallback
    ext = (Path(filename or file_path.name).suffix or "").lower()
    if ext in EXTENSION_CATEGORY_MAP:
        return EXTENSION_CATEGORY_MAP[ext]

    # Plain UTF-8 text heuristic if readable and printable
    if head and all(b in (9, 10, 13) or 32 <= b <= 126 or b >= 128 for b in head[:128]):
        if b"<html" not in stripped_lower and b"<!doctype html" not in stripped_lower:
            return FileCategory.DOCUMENTS

    return FileCategory.OTHER


def match_organization_rule(
    rules: list[OrganizationRule],
    *,
    filename: str,
    url: str,
) -> Optional[OrganizationRule]:
    ext = Path(filename).suffix.lower()
    lower_name = filename.lower()
    domain = (urlparse(url).hostname or "").lower()

    ordered = sorted((r for r in rules if r.enabled), key=lambda r: (r.priority, r.id))
    for rule in ordered:
        pat = rule.pattern.strip().lower()
        if not pat:
            continue
        if rule.match_type == "extension":
            normalized_pat = pat if pat.startswith(".") else f".{pat}"
            if ext == normalized_pat:
                return rule
        elif rule.match_type == "keyword":
            if pat in lower_name:
                return rule
        elif rule.match_type == "domain":
            if domain == pat or domain.endswith(f".{pat}"):
                return rule
    return None


def apply_naming_pattern(
    pattern: str,
    *,
    filename: str,
    category: str,
    url: str,
    local_dt: Optional[datetime] = None,
) -> str:
    dt = local_dt or datetime.now().astimezone()
    p = Path(filename)
    stem = p.stem or "download"
    ext_no_dot = p.suffix.lstrip(".")
    ext_with_dot = p.suffix
    domain = (urlparse(url).hostname or "origin").lower()

    rendered = (pattern or "{filename}").format_map(
        {
            "filename": filename,
            "name": stem,
            "ext": ext_no_dot,
            "category": category,
            "domain": domain,
            "date": dt.strftime("%Y-%m-%d"),
            "year": dt.strftime("%Y"),
            "month": dt.strftime("%m"),
            "day": dt.strftime("%d"),
        }
    )
    rendered_safe = _sanitize_component(rendered, fallback=filename)
    if ext_with_dot and not rendered_safe.lower().endswith(ext_with_dot.lower()):
        rendered_safe = f"{rendered_safe}{ext_with_dot}"
    return rendered_safe


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def detect_duplicate_file(
    candidate_dest: Path,
    *,
    expected_size: Optional[int] = None,
    candidate_sha256: Optional[str] = None,
    known_completed_records: Optional[list[dict[str, object]]] = None,
) -> DuplicateCheckResult:
    if candidate_dest.exists() and candidate_dest.is_file():
        existing_size = candidate_dest.stat().st_size
        existing_sha = compute_sha256(candidate_dest)
        if candidate_sha256 and existing_sha.lower() == candidate_sha256.lower():
            return DuplicateCheckResult(
                is_duplicate=True,
                reason="Identical file with matching SHA-256 already exists at destination",
                matched_path=str(candidate_dest),
                matched_sha256=existing_sha,
            )
        if expected_size is not None and existing_size == expected_size:
            return DuplicateCheckResult(
                is_duplicate=True,
                reason="File with matching name and size already exists at destination",
                matched_path=str(candidate_dest),
                matched_sha256=existing_sha,
            )
        return DuplicateCheckResult(
            is_duplicate=True,
            reason="File with the same filename already exists at destination",
            matched_path=str(candidate_dest),
            matched_sha256=existing_sha,
        )

    if known_completed_records and candidate_sha256:
        for rec in known_completed_records:
            rec_sha = str(rec.get("actual_sha256") or rec.get("sha256") or "").lower()
            if rec_sha and rec_sha == candidate_sha256.lower():
                return DuplicateCheckResult(
                    is_duplicate=True,
                    reason="A completed download with identical SHA-256 checksum already exists",
                    matched_path=str(rec.get("organized_path") or rec.get("destination_dir") or ""),
                    matched_job_id=str(rec.get("job_id") or rec.get("id") or ""),
                    matched_sha256=rec_sha,
                )

    return DuplicateCheckResult(is_duplicate=False)


def next_unique_path(target_path: Path) -> Path:
    stem = target_path.stem
    suffix = target_path.suffix
    parent = target_path.parent
    counter = 1
    while True:
        candidate = parent / f"{stem} ({counter}){suffix}"
        if not candidate.exists():
            return candidate
        counter += 1


def _atomic_move_preserve_on_failure(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.resolve() == dst.resolve():
        return
    try:
        os.replace(src, dst)
        return
    except OSError:
        # Cross-device move: copy to hidden staging temp, fsync, atomic rename, then unlink original
        tmp_dst = dst.with_name(f".{dst.name}.tf_move_{int(time.time() * 1000)}")
        try:
            shutil.copy2(src, tmp_dst)
            with tmp_dst.open("rb") as fh:
                os.fsync(fh.fileno())
            os.replace(tmp_dst, dst)
            src.unlink(missing_ok=True)
        except Exception:
            tmp_dst.unlink(missing_ok=True)
            raise


class FileOrganizer:
    """
    Post-verification automatic file organizer supporting magic-byte classification,
    deterministic custom rules, naming patterns, duplicate conflict handling, safe atomic moves,
    path-traversal confinement, and undo recovery.
    """

    def __init__(self, config: Optional[OrganizationConfig] = None) -> None:
        self.config = config or OrganizationConfig()

    def plan_destination(
        self,
        source_file: Path,
        *,
        destination_root: str,
        filename: str,
        url: str,
        mime_type: Optional[str] = None,
        override_category: Optional[str] = None,
    ) -> tuple[str, Path, Optional[str]]:
        detected_cat = inspect_file_signature(source_file, mime_type=mime_type, filename=filename)
        category_str = override_category or detected_cat.value
        matched_rule = match_organization_rule(self.config.rules, filename=filename, url=url)

        subfolder_parts: list[str] = []
        if matched_rule:
            category_str = matched_rule.target_category or category_str
            folder = matched_rule.target_subfolder or self.config.category_folders.get(category_str, category_str)
            for seg in folder.replace("\\", "/").split("/"):
                if seg.strip():
                    subfolder_parts.append(seg.strip())
        else:
            folder = self.config.category_folders.get(category_str, category_str)
            for seg in folder.replace("\\", "/").split("/"):
                if seg.strip():
                    subfolder_parts.append(seg.strip())

        formatted_name = apply_naming_pattern(
            self.config.naming_pattern,
            filename=filename,
            category=category_str,
            url=url,
        )
        root_path = Path(destination_root).expanduser()
        target_path = _safe_resolve_under(root_path, *subfolder_parts, formatted_name)
        return category_str, target_path, (matched_rule.name if matched_rule else None)

    def organize_verified_file(
        self,
        source_file: Path,
        *,
        destination_root: str,
        filename: str,
        url: str,
        mime_type: Optional[str] = None,
        override_category: Optional[str] = None,
        duplicate_policy: Optional[DuplicateAction] = None,
        sha256_hex: Optional[str] = None,
        known_completed_records: Optional[list[dict[str, object]]] = None,
    ) -> OrganizationOutcome:
        if not source_file.exists():
            return OrganizationOutcome(
                ok=False,
                category="Other",
                original_path=str(source_file),
                final_path=str(source_file),
                error="Verified source file not found before organization",
            )

        category_str, planned_path, rule_name = self.plan_destination(
            source_file,
            destination_root=destination_root,
            filename=filename,
            url=url,
            mime_type=mime_type,
            override_category=override_category,
        )

        if not self.config.enabled:
            return OrganizationOutcome(
                ok=True,
                category=category_str,
                original_path=str(source_file),
                final_path=str(source_file),
                matched_rule=rule_name,
            )

        policy = duplicate_policy or self.config.duplicate_policy
        file_size = source_file.stat().st_size
        dup = detect_duplicate_file(
            planned_path,
            expected_size=file_size,
            candidate_sha256=sha256_hex,
            known_completed_records=known_completed_records,
        )

        final_dest = planned_path
        action_taken: Optional[str] = None

        if dup.is_duplicate:
            if policy == DuplicateAction.ASK:
                return OrganizationOutcome(
                    ok=False,
                    category=category_str,
                    original_path=str(source_file),
                    final_path=str(source_file),
                    matched_rule=rule_name,
                    duplicate_action_taken="ask",
                    error=dup.reason or "Duplicate file detected; waiting for user resolution",
                )
            if policy == DuplicateAction.SKIP:
                return OrganizationOutcome(
                    ok=True,
                    category=category_str,
                    original_path=str(source_file),
                    final_path=str(dup.matched_path or source_file),
                    matched_rule=rule_name,
                    duplicate_action_taken="skip",
                    skipped=True,
                )
            if policy in (DuplicateAction.RENAME, DuplicateAction.KEEP_BOTH):
                final_dest = next_unique_path(planned_path)
                action_taken = policy.value
            elif policy == DuplicateAction.REPLACE:
                action_taken = "replace"

        try:
            _atomic_move_preserve_on_failure(source_file, final_dest)
            return OrganizationOutcome(
                ok=True,
                category=category_str,
                original_path=str(source_file),
                final_path=str(final_dest),
                duplicate_action_taken=action_taken,
                matched_rule=rule_name,
            )
        except Exception as exc:
            return OrganizationOutcome(
                ok=False,
                category=category_str,
                original_path=str(source_file),
                final_path=str(source_file),
                matched_rule=rule_name,
                error=f"Safe move failed (original file preserved): {exc}",
            )

    @staticmethod
    def undo_move(organized_path: str, original_path: str) -> tuple[bool, str]:
        src = Path(organized_path)
        dst = Path(original_path)
        if not src.exists():
            return False, f"Organized file no longer exists at {src}"
        target = next_unique_path(dst) if dst.exists() else dst
        try:
            _atomic_move_preserve_on_failure(src, target)
            return True, str(target)
        except Exception as exc:
            return False, f"Undo move failed: {exc}"
