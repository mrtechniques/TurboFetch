import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from turbofetch_core.models import DuplicateAction, FileCategory
from turbofetch_core.organizer import (
    FileOrganizer,
    OrganizationConfig,
    OrganizationRule,
    apply_naming_pattern,
    compute_sha256,
    inspect_file_signature,
    match_organization_rule,
)


class TestFileOrganizer(unittest.TestCase):
    def test_magic_bytes_and_container_classification_beats_misleading_extension(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            # PDF magic bytes disguised with .bin extension -> Documents
            fake_bin_pdf = root / "payload.bin"
            fake_bin_pdf.write_bytes(b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n")
            self.assertEqual(inspect_file_signature(fake_bin_pdf), FileCategory.DOCUMENTS)

            # PNG magic bytes named .dat -> Images
            png_dat = root / "avatar.dat"
            png_dat.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            self.assertEqual(inspect_file_signature(png_dat), FileCategory.IMAGES)

            # MP4 ftyp header -> Videos
            mp4_file = root / "movie.unknown"
            mp4_file.write_bytes(b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00")
            self.assertEqual(inspect_file_signature(mp4_file), FileCategory.VIDEOS)

            # ID3 MP3 audio header -> Audio
            mp3_file = root / "track.dat"
            mp3_file.write_bytes(b"ID3\x04\x00\x00\x00\x00\x00\x00")
            self.assertEqual(inspect_file_signature(mp3_file), FileCategory.AUDIO)

            # ZIP containing AndroidManifest.xml -> Software (APK)
            apk_zip = root / "release.zip"
            with zipfile.ZipFile(apk_zip, "w") as zf:
                zf.writestr("AndroidManifest.xml", "<manifest/>")
                zf.writestr("classes.dex", b"dex")
            self.assertEqual(inspect_file_signature(apk_zip), FileCategory.SOFTWARE)

            # ZIP containing word/document.xml -> Documents (DOCX)
            docx_zip = root / "report.zip"
            with zipfile.ZipFile(docx_zip, "w") as zf:
                zf.writestr("word/document.xml", "<w:document/>")
            self.assertEqual(inspect_file_signature(docx_zip), FileCategory.DOCUMENTS)

            # Generic ZIP -> Archives
            plain_zip = root / "backup.zip"
            with zipfile.ZipFile(plain_zip, "w") as zf:
                zf.writestr("data.csv", "a,b\n1,2\n")
            self.assertEqual(inspect_file_signature(plain_zip), FileCategory.ARCHIVES)

            # Unrecognized binary bytes + unknown extension -> Other
            unknown = root / "blob.xyz123"
            unknown.write_bytes(b"\x01\x02\xff\x00\xfe\x13\x00\x88")
            self.assertEqual(inspect_file_signature(unknown), FileCategory.OTHER)

    def test_custom_rules_and_naming_pattern_with_traversal_protection(self) -> None:
        rules = [
            OrganizationRule(
                id="r-low",
                name="Generic ISO",
                match_type="extension",
                pattern=".iso",
                target_category="Software",
                target_subfolder="Software/Generic",
                priority=20,
            ),
            OrganizationRule(
                id="r-high",
                name="Ubuntu Official",
                match_type="domain",
                pattern="releases.ubuntu.com",
                target_category="Software",
                target_subfolder="Software/Linux/Ubuntu",
                priority=1,
            ),
        ]
        matched = match_organization_rule(
            rules,
            filename="ubuntu-24.04.iso",
            url="https://releases.ubuntu.com/24.04/ubuntu-24.04.iso",
        )
        self.assertIsNotNone(matched)
        self.assertEqual(matched.id, "r-high")

        dt = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)
        named = apply_naming_pattern(
            "{date}_{domain}_{name}.{ext}",
            filename="../../evil:name?.pdf",
            category="Documents",
            url="https://docs.example.org/files/guide.pdf",
            local_dt=dt,
        )
        self.assertNotIn("..", named)
        self.assertNotIn("/", named)
        self.assertTrue(named.startswith("2026-07-15_docs.example.org_"))
        self.assertTrue(named.endswith(".pdf"))

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "guide.pdf"
            src.write_bytes(b"%PDF-1.7\ncontent")
            org = FileOrganizer(OrganizationConfig(rules=rules))
            cat, target_path, rule_name = org.plan_destination(
                src,
                destination_root=tmp,
                filename="../../etc/passwd.iso",
                url="https://releases.ubuntu.com/24.04/ubuntu.iso",
            )
            self.assertEqual(cat, "Software")
            self.assertEqual(rule_name, "Ubuntu Official")
            self.assertTrue(target_path.is_relative_to(root.resolve()))

    def test_duplicate_policies_and_undo_move(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            docs_dir = root / "Documents"
            docs_dir.mkdir(parents=True, exist_ok=True)
            existing = docs_dir / "manual.pdf"
            existing.write_bytes(b"%PDF-1.7\noriginal")

            organizer = FileOrganizer(
                OrganizationConfig(enabled=True, duplicate_policy=DuplicateAction.ASK)
            )

            # 1. ASK halts before moving
            dl1 = root / "manual.pdf"
            dl1.write_bytes(b"%PDF-1.7\noriginal")
            sha1 = compute_sha256(dl1)
            res_ask = organizer.organize_verified_file(
                dl1,
                destination_root=tmp,
                filename="manual.pdf",
                url="https://example.org/manual.pdf",
                duplicate_policy=DuplicateAction.ASK,
                sha256_hex=sha1,
            )
            self.assertFalse(res_ask.ok)
            self.assertEqual(res_ask.duplicate_action_taken, "ask")
            self.assertTrue(dl1.exists())

            # 2. RENAME appends (1)
            res_rename = organizer.organize_verified_file(
                dl1,
                destination_root=tmp,
                filename="manual.pdf",
                url="https://example.org/manual.pdf",
                duplicate_policy=DuplicateAction.RENAME,
                sha256_hex=sha1,
            )
            self.assertTrue(res_rename.ok)
            self.assertIn("manual (1).pdf", res_rename.final_path)
            self.assertTrue(Path(res_rename.final_path).exists())
            self.assertFalse(dl1.exists())

            # 3. Undo restores original staging location cleanly
            ok_undo, restored_path = FileOrganizer.undo_move(res_rename.final_path, res_rename.original_path)
            self.assertTrue(ok_undo)
            self.assertEqual(restored_path, str(dl1))
            self.assertTrue(dl1.exists())
            self.assertFalse(Path(res_rename.final_path).exists())

            # 4. SKIP keeps existing target
            res_skip = organizer.organize_verified_file(
                dl1,
                destination_root=tmp,
                filename="manual.pdf",
                url="https://example.org/manual.pdf",
                duplicate_policy=DuplicateAction.SKIP,
                sha256_hex=sha1,
            )
            self.assertTrue(res_skip.ok)
            self.assertTrue(res_skip.skipped)
            self.assertEqual(res_skip.final_path, str(existing))

            # 5. REPLACE overwrites cleanly
            dl2 = root / "manual.pdf"
            dl2.write_bytes(b"%PDF-1.7\nupdated_revision")
            res_replace = organizer.organize_verified_file(
                dl2,
                destination_root=tmp,
                filename="manual.pdf",
                url="https://example.org/manual.pdf",
                duplicate_policy=DuplicateAction.REPLACE,
            )
            self.assertTrue(res_replace.ok)
            self.assertEqual(res_replace.duplicate_action_taken, "replace")
            self.assertEqual(existing.read_bytes(), b"%PDF-1.7\nupdated_revision")


if __name__ == "__main__":
    unittest.main()
