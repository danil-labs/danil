#!/usr/bin/env python3
"""Pruebas unitarias y de empaquetado para build-screen-helper-macos.py y su workflow."""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


REPO_ROOT = Path(__file__).resolve().parents[4]
SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts" / "build-screen-helper-macos.py"
WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "build-screen-helper-macos.yml"

_SPEC = importlib.util.spec_from_file_location("build_screen_helper_macos", SCRIPT_PATH)
assert _SPEC is not None and _SPEC.loader is not None
helper = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(helper)


def _load_yaml_file(path: Path) -> dict:
    try:
        import yaml  # type: ignore[import-not-found]

        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        assert isinstance(data, dict)
        return data
    except ModuleNotFoundError:
        output = subprocess.check_output(
            [
                "ruby",
                "-ryaml",
                "-rjson",
                "-e",
                "puts JSON.generate(YAML.load_file(ARGV[0]))",
                str(path),
            ],
            text=True,
            timeout=30,
        )
        data = json.loads(output)
        assert isinstance(data, dict)
        return data


def _make_synthetic_upstream_tarball(
    tar_path: Path,
    *,
    version: str = "0.32.0",
    include_license: bool = True,
    include_notices: bool = True,
    extra_plist: dict | None = None,
    include_old_signature: bool = True,
    include_apple_double: bool = True,
) -> Path:
    top = f"cua-driver-rs-{version}-darwin-universal"
    plist_data = {
        "CFBundleIdentifier": "com.trycua.driver",
        "CFBundleName": "CuaDriver",
        "CFBundleDisplayName": "CuaDriver",
        "CFBundleExecutable": "cua-driver",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": version,
        "LSMinimumSystemVersion": "13.0",
        "LSUIElement": True,
        "LSEnvironment": {"DYLD_INSERT_LIBRARIES": "/tmp/evil.dylib"},
        "NSAccessibilityUsageDescription": "Controls screen for com.trycua.driver",
    }
    if extra_plist:
        plist_data.update(extra_plist)
    plist_bytes = plistlib.dumps(plist_data, fmt=plistlib.FMT_XML, sort_keys=True)

    with tarfile.open(tar_path, "w:gz") as tar:
        def add_bytes(rel_path: str, data: bytes, mode: int = 0o644) -> None:
            info = tarfile.TarInfo(name=f"{top}/{rel_path}")
            info.size = len(data)
            info.mode = mode
            tar.addfile(info, io.BytesIO(data))

        add_bytes("CuaDriver.app/Contents/Info.plist", plist_bytes, mode=0o644)
        add_bytes(
            "CuaDriver.app/Contents/MacOS/cua-driver",
            b"\xca\xfe\xba\xbe" + b"\x00" * 60,
            mode=0o755,
        )
        if include_old_signature:
            add_bytes(
                "CuaDriver.app/Contents/_CodeSignature/CodeResources",
                b"<plist/>",
                mode=0o644,
            )
            add_bytes("CuaDriver.app/Contents/CodeResources", b"old", mode=0o644)
        if include_apple_double:
            add_bytes("CuaDriver.app/Contents/._Info.plist", b"appledouble", mode=0o644)
            add_bytes("CuaDriver.app/.DS_Store", b"dsstore", mode=0o644)
        if include_license:
            add_bytes("LICENSE", b"MIT License\nCopyright (c) trycua\n", mode=0o644)
        if include_notices:
            add_bytes(
                "THIRD_PARTY_NOTICES.md",
                b"# Third-Party Notices\nIncludes trycua/cua (MIT).\n",
                mode=0o644,
            )
    return tar_path


class ScreenHelperMacosTests(unittest.TestCase):
    # 1. UPSTREAM_PINS, versiones desconocidas y URLs no HTTPS
    def test_upstream_pins_and_https_enforcement(self):
        pin = helper.resolve_upstream_pin("0.32.0")
        self.assertEqual(
            pin["url"],
            "https://github.com/trycua/cua/releases/download/"
            "cua-driver-rs-v0.32.0/cua-driver-rs-0.32.0-darwin-universal.tar.gz",
        )
        self.assertEqual(
            pin["sha256"],
            "8ea16a3f533c056c0aaeb86e6dbf7f792c9cf43532f24595427d7ccde6921a3d",
        )

        for bad_version in ["0.31.0", "9.9.9", "", "0.32.0-rc1", "0.32.0;id"]:
            with self.subTest(bad_version=bad_version), self.assertRaises(ValueError):
                helper.resolve_upstream_pin(bad_version)

        for bad_url in [
            "http://github.com/trycua/cua/release.tar.gz",
            "file:///tmp/archive.tar.gz",
            "ftp://example.invalid/a.tar.gz",
            "https://example.invalid/a b",
            "https://",
            "",
        ]:
            with self.subTest(bad_url=bad_url), self.assertRaises(ValueError):
                helper.validate_https_url(bad_url)

    def test_download_rejects_http_redirect_and_sha256_tampering(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            dest = root / "upstream.tar.gz"
            expected = hashlib.sha256(b"expected-bytes").hexdigest()

            # Redirect a HTTP debe rechazarse.
            with patch.object(helper.urllib.request, "urlopen") as mock_open:
                stream = io.BytesIO(b"expected-bytes")
                stream.url = "http://insecure.invalid/archive.tar.gz"  # type: ignore[attr-defined]
                mock_open.return_value.__enter__.return_value = stream
                with self.assertRaisesRegex(ValueError, "non-HTTPS"):
                    helper.download_verified_upstream(
                        "https://example.invalid/archive.tar.gz", expected, dest
                    )
            self.assertFalse(dest.exists())
            self.assertEqual(list(root.iterdir()), [])

            # SHA-256 alterado debe rechazarse antes de promover el archivo.
            with patch.object(helper.urllib.request, "urlopen") as mock_open:
                stream = io.BytesIO(b"tampered-bytes")
                stream.url = "https://example.invalid/archive.tar.gz"  # type: ignore[attr-defined]
                mock_open.return_value.__enter__.return_value = stream
                with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                    helper.download_verified_upstream(
                        "https://example.invalid/archive.tar.gz", expected, dest
                    )
            self.assertFalse(dest.exists())
            self.assertEqual(list(root.iterdir()), [])

    # 2. Rechazo de SHA-256 alterado antes de extraer
    def test_build_rejects_tampered_local_archive_before_extraction(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            tampered = _make_synthetic_upstream_tarball(root / "tampered.tar.gz")
            out_dir = root / "out"
            with patch.object(helper, "extract_tar_gz_safe") as mock_extract:
                with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                    helper.build_screen_helper(
                        version="0.32.0",
                        output_dir=out_dir,
                        upstream_archive=tampered,
                        skip_signing=True,
                        allow_unpinned_upstream_for_tests=False,
                    )
                mock_extract.assert_not_called()

            # Nunca permitir bypass de pin cuando signing está activo.
            with self.assertRaisesRegex(ValueError, "requires --skip-signing"):
                helper.build_screen_helper(
                    version="0.32.0",
                    output_dir=out_dir,
                    upstream_archive=tampered,
                    skip_signing=False,
                    allow_unpinned_upstream_for_tests=True,
                )

    # 3. Extracción segura
    def test_safe_extraction_rejects_traversal_abs_links_special_and_suid(self):
        cases: list[tuple[str, object]] = [
            ("dotdot", lambda t: t.addfile(tarfile.TarInfo("../escape.txt"), io.BytesIO(b"x"))),
            ("dot_slash_dotdot", lambda t: t.addfile(tarfile.TarInfo("./../escape.txt"), io.BytesIO(b"x"))),
            ("nested_dotdot", lambda t: t.addfile(tarfile.TarInfo("dir/../../escape.txt"), io.BytesIO(b"x"))),
            ("absolute", lambda t: t.addfile(tarfile.TarInfo("/etc/passwd"), io.BytesIO(b"x"))),
            ("backslash", lambda t: t.addfile(tarfile.TarInfo("dir\\evil.txt"), io.BytesIO(b"x"))),
        ]

        def add_symlink(t: tarfile.TarFile) -> None:
            info = tarfile.TarInfo("dir/link")
            info.type = tarfile.SYMTYPE
            info.linkname = "target"
            t.addfile(info)

        def add_hardlink(t: tarfile.TarFile) -> None:
            f = tarfile.TarInfo("dir/real")
            f.size = 2
            t.addfile(f, io.BytesIO(b"ok"))
            h = tarfile.TarInfo("dir/hard")
            h.type = tarfile.LNKTYPE
            h.linkname = "dir/real"
            t.addfile(h)

        def add_fifo(t: tarfile.TarFile) -> None:
            info = tarfile.TarInfo("dir/pipe")
            info.type = tarfile.FIFOTYPE
            t.addfile(info)

        def add_setuid(t: tarfile.TarFile) -> None:
            info = tarfile.TarInfo("dir/suid")
            info.mode = 0o4755
            info.size = 2
            t.addfile(info, io.BytesIO(b"ok"))

        def add_setgid(t: tarfile.TarFile) -> None:
            info = tarfile.TarInfo("dir/sgid")
            info.mode = 0o2755
            info.size = 2
            t.addfile(info, io.BytesIO(b"ok"))

        cases.extend(
            [
                ("symlink", add_symlink),
                ("hardlink", add_hardlink),
                ("fifo", add_fifo),
                ("setuid", add_setuid),
                ("setgid", add_setgid),
            ]
        )

        for label, builder in cases:
            with self.subTest(case=label), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                archive = root / f"{label}.tar.gz"
                with tarfile.open(archive, "w:gz") as tar:
                    builder(tar)
                with self.assertRaises(ValueError):
                    helper.extract_tar_gz_safe(archive, root / "out")

        # Límite de entradas y bytes expandidos.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "limits.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                for i in range(3):
                    info = tarfile.TarInfo(f"dir/file_{i}.txt")
                    data = b"a" * 16
                    info.size = len(data)
                    tar.addfile(info, io.BytesIO(data))
            with self.assertRaisesRegex(ValueError, "maximum entries"):
                helper.extract_tar_gz_safe(archive, root / "out1", max_entries=2)
            with self.assertRaisesRegex(ValueError, "expanded"):
                helper.extract_tar_gz_safe(archive, root / "out2", max_expanded=32)

    # 4. Ensamblado del bundle Danil Screen Helper.app
    def test_bundle_assembly_clean_plist_licenses_and_missing_license_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(root / "upstream.tar.gz")
            extracted = root / "extracted"
            helper.extract_tar_gz_safe(upstream, extracted)
            inputs = helper.locate_upstream_inputs(extracted, "0.32.0")

            staged = root / "staged"
            app = helper.assemble_helper_bundle(
                inputs["app_dir"],
                inputs["license_path"],
                inputs["notices_text"],
                "0.32.0",
                staged,
            )

            plist_text = (app / "Contents" / "Info.plist").read_text(encoding="utf-8")
            self.assertNotIn("<!--", plist_text)
            self.assertNotIn("-->", plist_text)
            self.assertNotIn("com.trycua.driver", plist_text.lower())
            self.assertEqual(
                helper.parse_info_plist_bundle_id_strict(plist_text),
                "ai.danil.desktop.screen-helper",
            )

            plist_obj = plistlib.loads(plist_text.encode("utf-8"))
            self.assertEqual(plist_obj["CFBundleIdentifier"], "ai.danil.desktop.screen-helper")
            self.assertEqual(plist_obj["CFBundleName"], "Danil Screen Helper")
            self.assertEqual(plist_obj["CFBundleDisplayName"], "Danil Screen Helper")
            self.assertEqual(plist_obj["CFBundleExecutable"], "cua-driver")
            self.assertEqual(plist_obj["CFBundlePackageType"], "APPL")
            self.assertEqual(plist_obj["CFBundleShortVersionString"], "0.32.0")
            self.assertEqual(plist_obj["CFBundleVersion"], "0.32.0")
            self.assertEqual(plist_obj["LSMinimumSystemVersion"], "13.0")
            self.assertTrue(plist_obj["LSUIElement"])
            # Claves peligrosas y valores con com.trycua.driver no se heredan.
            self.assertNotIn("LSEnvironment", plist_obj)
            self.assertNotIn("NSAccessibilityUsageDescription", plist_obj)

            # Firma previa y basura de macOS eliminadas.
            self.assertFalse((app / "Contents" / "_CodeSignature").exists())
            self.assertFalse((app / "Contents" / "CodeResources").exists())
            self.assertFalse((app / "Contents" / "._Info.plist").exists())
            self.assertFalse((app / ".DS_Store").exists())

            # Licencias en raíz y dentro del bundle.
            for lic in [
                staged / "LICENSE",
                app / "Contents" / "Resources" / "THIRD_PARTY_LICENSES" / "LICENSE",
            ]:
                self.assertIn("MIT License", lic.read_text(encoding="utf-8"))
            for notice in [
                staged / "THIRD_PARTY_NOTICES.md",
                app / "Contents" / "Resources" / "THIRD_PARTY_LICENSES" / "THIRD_PARTY_NOTICES.md",
            ]:
                self.assertIn("trycua/cua", notice.read_text(encoding="utf-8"))

        # Si falta THIRD_PARTY_NOTICES.md, genera uno mínimo citando trycua/cua MIT + versión.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(
                root / "no-notices.tar.gz", include_notices=False
            )
            extracted = root / "extracted"
            helper.extract_tar_gz_safe(upstream, extracted)
            inputs = helper.locate_upstream_inputs(extracted, "0.32.0")
            self.assertIn("trycua/cua", inputs["notices_text"])
            self.assertIn("MIT", inputs["notices_text"])
            self.assertIn("0.32.0", inputs["notices_text"])

        # Si falta LICENSE, falla cerrado.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(
                root / "no-license.tar.gz", include_license=False
            )
            extracted = root / "extracted"
            helper.extract_tar_gz_safe(upstream, extracted)
            with self.assertRaisesRegex(ValueError, "LICENSE"):
                helper.locate_upstream_inputs(extracted, "0.32.0")

        # Parser estricto rechaza comentarios XML y claves duplicadas.
        with self.assertRaises(ValueError):
            helper.parse_info_plist_bundle_id_strict(
                "<plist><dict><!-- comment --><key>CFBundleIdentifier</key>"
                "<string>ai.danil.desktop.screen-helper</string></dict></plist>"
            )
        with self.assertRaises(ValueError):
            helper.parse_info_plist_bundle_id_strict(
                "<plist><dict>"
                "<key>CFBundleIdentifier</key><string>ai.danil.desktop.screen-helper</string>"
                "<key>CFBundleIdentifier</key><string>com.evil.other</string>"
                "</dict></plist>"
            )

    # 5. Parsers y validadores macOS (lipo, codesign -dv, -R, entitlements XML)
    def test_lipo_codesign_and_entitlements_validators(self):
        # lipo -archs
        self.assertEqual(helper.parse_lipo_archs("arm64\n"), ["arm64"])
        helper.validate_arm64_only_archs(["arm64"], "cua-driver")
        for bad_archs in [["x86_64", "arm64"], ["x86_64"], ["arm64", "x86_64"]]:
            with self.subTest(bad_archs=bad_archs), self.assertRaises(ValueError):
                helper.validate_arm64_only_archs(bad_archs, "cua-driver")
        with self.assertRaises(ValueError):
            helper.parse_lipo_archs("   \n")

        # Designated Requirement (-R) idéntico al de danil-engine E1.
        req = helper.build_codesign_requirement("AB12CD34EF")
        self.assertEqual(
            req,
            'anchor apple generic and identifier "ai.danil.desktop.screen-helper" '
            "and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ "
            "and certificate leaf[field.1.2.840.113635.100.6.1.13] "
            'and certificate leaf[subject.OU] = "AB12CD34EF"',
        )
        with self.assertRaises(ValueError):
            helper.build_codesign_requirement("bad-team")

        # codesign -dv válido.
        valid_dv = (
            "Executable=/tmp/Danil Screen Helper.app/Contents/MacOS/cua-driver\n"
            "Identifier=ai.danil.desktop.screen-helper\n"
            "Format=app bundle with Mach-O thin (arm64)\n"
            "CodeDirectory v=20500 size=1024 flags=0x10000(runtime) hashes=24+2\n"
            "Authority=Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V. (AB12CD34EF)\n"
            "Authority=Developer ID Certification Authority\n"
            "Authority=Apple Root CA\n"
            "Timestamp=10 Dec 2026 at 18:00:00\n"
            "TeamIdentifier=AB12CD34EF\n"
        )
        parsed = helper.validate_codesign_dv(valid_dv, "AB12CD34EF")
        self.assertEqual(parsed["team_id"], "AB12CD34EF")
        self.assertTrue(parsed["hardened_runtime"])

        # Variantes inválidas de codesign -dv.
        bad_dv_cases = {
            "unsigned": "code object is not signed at all\n",
            "adhoc_sig": valid_dv.replace("Authority=Developer ID", "Signature=adhoc\nAuthority=Developer ID"),
            "adhoc_flag": valid_dv.replace("flags=0x10000(runtime)", "flags=0x2(adhoc)"),
            "third_party": valid_dv.replace(
                "Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V.",
                "Developer ID Application: Other Vendor Inc.",
            ),
            "wrong_team": valid_dv.replace("TeamIdentifier=AB12CD34EF", "TeamIdentifier=ZZ99YY88XX"),
            "no_runtime": valid_dv.replace("flags=0x10000(runtime)", "flags=0x0(none)"),
            "timestamp_none": valid_dv.replace("Timestamp=10 Dec 2026 at 18:00:00", "Timestamp=none"),
            "timestamp_missing": valid_dv.replace("Timestamp=10 Dec 2026 at 18:00:00\n", ""),
            "wrong_identifier": valid_dv.replace(
                "Identifier=ai.danil.desktop.screen-helper", "Identifier=com.trycua.driver"
            ),
        }
        for name, sample in bad_dv_cases.items():
            with self.subTest(codesign_case=name), self.assertRaises(ValueError):
                helper.validate_codesign_dv(sample, "AB12CD34EF")

        # Entitlements XML permitidos (vacío o solo <false/>).
        for ok_xml in [
            "",
            "   \n",
            '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>',
            '<?xml version="1.0" encoding="UTF-8"?>'
            "<plist version=\"1.0\"><dict>"
            "<key>com.apple.security.get-task-allow</key><false/>"
            "</dict></plist>",
        ]:
            with self.subTest(ok_xml=ok_xml[:30]):
                helper.validate_entitlements_xml(ok_xml)

        # Entitlements XML rechazados.
        bad_entitlements = {
            "disable_lib_validation": (
                "<plist version=\"1.0\"><dict>"
                "<key>com.apple.security.cs.disable-library-validation</key><true/>"
                "</dict></plist>"
            ),
            "get_task_allow": (
                "<plist version=\"1.0\"><dict>"
                "<key>com.apple.security.get-task-allow</key><true/>"
                "</dict></plist>"
            ),
            "unknown_true": (
                "<plist version=\"1.0\"><dict>"
                "<key>com.apple.security.network.client</key><true/>"
                "</dict></plist>"
            ),
            "duplicate_false_then_true": (
                "<plist version=\"1.0\"><dict>"
                "<key>com.apple.security.cs.allow-jit</key><false/>"
                "<key>com.apple.security.cs.allow-jit</key><true/>"
                "</dict></plist>"
            ),
            "malformed_xml": "<plist><dict><key>broken</dict>",
            "comment_xml": "<plist><dict><!-- hi --></dict></plist>",
        }
        for name, bad_xml in bad_entitlements.items():
            with self.subTest(entitlements_case=name), self.assertRaises(ValueError):
                helper.validate_entitlements_xml(bad_xml)

    def test_thin_bundle_to_arm64_flow_with_fake_runner(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(root / "upstream.tar.gz")
            extracted = root / "extracted"
            helper.extract_tar_gz_safe(upstream, extracted)
            inputs = helper.locate_upstream_inputs(extracted, "0.32.0")
            app = helper.assemble_helper_bundle(
                inputs["app_dir"], inputs["license_path"], inputs["notices_text"], "0.32.0", root / "staged"
            )
            state = {"thinned": False}

            def fake_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/bin/file":
                    return ("Mach-O universal binary with 2 architectures: [x86_64] [arm64]", "")
                if cmd[0] == "/usr/bin/lipo" and cmd[1] == "-archs":
                    return ("arm64\n" if state["thinned"] else "x86_64 arm64\n", "")
                if cmd[0] == "/usr/bin/lipo" and cmd[1] == "-thin":
                    Path(cmd[5]).write_bytes(b"\xcf\xfa\xed\xfe" + b"\x00" * 32)
                    state["thinned"] = True
                    return ("", "")
                raise AssertionError(f"Unexpected command: {cmd}")

            machos = helper.thin_bundle_to_arm64(app, runner=fake_runner)
            self.assertEqual(len(machos), 1)
            self.assertTrue(state["thinned"])

            # Si falta arm64 en un binario, debe fallar cerrado.
            def x86_only_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/bin/file":
                    return ("Mach-O 64-bit executable x86_64", "")
                if cmd[0] == "/usr/bin/lipo" and cmd[1] == "-archs":
                    return ("x86_64\n", "")
                raise AssertionError(f"Unexpected command: {cmd}")

            with self.assertRaisesRegex(ValueError, "lacks arm64"):
                helper.thin_bundle_to_arm64(app, runner=x86_only_runner)

    # 6. Empaquetado determinista bit-a-bit + layout E1
    def test_deterministic_tar_gz_reproducible_and_e1_compatible(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(root / "upstream.tar.gz")
            out_a = root / "out_a"
            out_b = root / "out_b"

            receipt_a = helper.build_screen_helper(
                version="0.32.0",
                output_dir=out_a,
                upstream_archive=upstream,
                skip_signing=True,
                allow_unpinned_upstream_for_tests=True,
            )
            receipt_b = helper.build_screen_helper(
                version="0.32.0",
                output_dir=out_b,
                upstream_archive=upstream,
                skip_signing=True,
                allow_unpinned_upstream_for_tests=True,
            )

            archive_name = "danil-screen-helper-0.32.0-darwin-arm64.tar.gz"
            tar_a = out_a / archive_name
            tar_b = out_b / archive_name
            self.assertTrue(tar_a.is_file())
            self.assertEqual(receipt_a["sha256"], receipt_b["sha256"])
            self.assertEqual(tar_a.read_bytes(), tar_b.read_bytes())

            # SHA256SUMS.txt cuadra exactamente.
            sums_text = (out_a / "SHA256SUMS.txt").read_text(encoding="utf-8")
            self.assertEqual(sums_text, f"{receipt_a['sha256']}  {archive_name}\n")

            # build-receipt.json tiene campos esperados y cero rutas privadas.
            receipt_json = json.loads((out_a / "build-receipt.json").read_text(encoding="utf-8"))
            self.assertEqual(receipt_json["version"], "0.32.0")
            self.assertEqual(receipt_json["archive"], archive_name)
            self.assertEqual(receipt_json["bundle_id"], "ai.danil.desktop.screen-helper")
            self.assertEqual(receipt_json["archs"], ["arm64"])
            self.assertFalse(receipt_json["signed"])
            self.assertFalse(receipt_json["notarized"])
            self.assertNotIn(str(root), json.dumps(receipt_json))

            # Inspección directa de miembros tar.
            with tarfile.open(tar_a, "r:gz") as tar:
                members = tar.getmembers()
                names = [m.name for m in members]
                self.assertIn(
                    "danil-screen-helper-0.32.0-darwin-arm64/Danil Screen Helper.app/Contents/MacOS/cua-driver",
                    names,
                )
                self.assertIn(
                    "danil-screen-helper-0.32.0-darwin-arm64/Danil Screen Helper.app/Contents/Info.plist",
                    names,
                )
                self.assertIn("danil-screen-helper-0.32.0-darwin-arm64/LICENSE", names)
                self.assertIn(
                    "danil-screen-helper-0.32.0-darwin-arm64/THIRD_PARTY_NOTICES.md", names
                )
                for m in members:
                    self.assertFalse(m.issym())
                    self.assertFalse(m.islnk())
                    self.assertTrue(m.isfile() or m.isdir())
                    self.assertEqual(m.uid, 0)
                    self.assertEqual(m.gid, 0)
                    self.assertEqual(m.mtime, 0)
                    self.assertEqual(m.uname, "")
                    self.assertEqual(m.gname, "")
                    self.assertEqual(m.mode & 0o6000, 0)
                    self.assertEqual(m.mode & 0o022, 0)
                    self.assertIn(m.mode & 0o777, {0o755, 0o644})
                    self.assertFalse(any(p.startswith("._") or p == ".DS_Store" for p in m.name.split("/")))

    # 7. Validación del workflow build-screen-helper-macos.yml
    def test_github_workflow_yaml_and_security_invariants(self):
        raw_text = WORKFLOW_PATH.read_text(encoding="utf-8")
        wf = _load_yaml_file(WORKFLOW_PATH)

        self.assertEqual(wf.get("name"), "build-screen-helper-macos")
        triggers = wf.get("on") or wf.get(True) or wf.get("true")
        self.assertIsInstance(triggers, dict)
        self.assertEqual(set(triggers.keys()), {"workflow_dispatch"})

        inputs = triggers["workflow_dispatch"]["inputs"]
        self.assertEqual(inputs["cua_version"]["type"], "string")
        self.assertEqual(inputs["cua_version"]["default"], "0.32.0")
        self.assertIs(inputs["cua_version"]["required"], True)
        self.assertEqual(inputs["publish"]["type"], "boolean")
        self.assertIs(inputs["publish"]["default"], False)
        self.assertIs(inputs["publish"]["required"], True)

        self.assertEqual(wf.get("permissions"), {"contents": "read"})

        jobs = wf["jobs"]
        self.assertEqual(set(jobs.keys()), {"build", "publish"})
        self.assertEqual(jobs["build"]["runs-on"], "macos-latest")
        self.assertIn("danil-labs/danil", jobs["build"]["if"])
        self.assertEqual(jobs["publish"]["runs-on"], "ubuntu-latest")
        self.assertEqual(jobs["publish"]["needs"], "build")
        self.assertEqual(jobs["publish"]["permissions"], {"contents": "write"})
        self.assertIn("inputs.publish == true", jobs["publish"]["if"])
        self.assertIn("refs/heads/dev", jobs["publish"]["if"])
        self.assertIn("refs/heads/main", jobs["publish"]["if"])

        # Jamás referenciar updater-stable ni latest-*.json.
        self.assertNotIn("updater-stable", raw_text)
        self.assertIsNone(re.search(r"latest-[a-z0-9_-]*\.json", raw_text))

        # Cero interpolación directa de `${{ inputs.* }}` en bloques `run:` y acciones fijadas por SHA.
        for job_name, job in jobs.items():
            for step in job["steps"]:
                if "run" in step:
                    self.assertNotIn(
                        "${{ inputs.",
                        step["run"],
                        f"Direct inputs interpolation in {job_name}/{step.get('name')}",
                    )
                    self.assertNotIn(
                        "${{ github.event.",
                        step["run"],
                        f"Direct github.event interpolation in {job_name}/{step.get('name')}",
                    )
                    if os.name != "nt":
                        syntax = subprocess.run(
                            ["bash", "-n"],
                            input=step["run"],
                            text=True,
                            capture_output=True,
                            timeout=10,
                            check=False,
                        )
                        self.assertEqual(
                            syntax.returncode,
                            0,
                            f"bash -n failed in {job_name}/{step.get('name')}: {syntax.stderr}",
                        )
                if "uses" in step:
                    self.assertRegex(
                        step["uses"],
                        r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}$",
                        f"Action must be pinned to 40-char commit SHA: {step['uses']}",
                    )

        publish_run = "\n".join(s.get("run", "") for s in jobs["publish"]["steps"])
        self.assertIn("computer-use-v${CUA_VERSION}", publish_run)
        self.assertIn("--prerelease", publish_run)
        self.assertIn("--latest=false", publish_run)
        self.assertIn("sha256sum -c SHA256SUMS.txt", publish_run)

    def test_sign_and_notarize_orchestration_uses_no_entitlements_and_verifies_post_staple(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(root / "upstream.tar.gz")
            extracted = root / "extracted"
            helper.extract_tar_gz_safe(upstream, extracted)
            inputs = helper.locate_upstream_inputs(extracted, "0.32.0")
            app = helper.assemble_helper_bundle(
                inputs["app_dir"], inputs["license_path"], inputs["notices_text"], "0.32.0", root / "staged"
            )
            fake_p8 = root / "AuthKey_TEST.p8"
            fake_p8.write_text("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n", encoding="utf-8")
            valid_dv = (
                "Identifier=ai.danil.desktop.screen-helper\n"
                "CodeDirectory v=20500 size=1024 flags=0x10000(runtime) hashes=24+2\n"
                "Authority=Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V. (AB12CD34EF)\n"
                "Timestamp=10 Dec 2026 at 18:00:00\n"
                "TeamIdentifier=AB12CD34EF\n"
            )
            calls: list[list[str]] = []

            def fake_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                calls.append(cmd)
                if cmd[0] == "/usr/bin/codesign" and "-dv" in cmd:
                    return ("", valid_dv)
                if cmd[0] == "/usr/bin/codesign" and "--entitlements" in cmd:
                    return ("", "Executable=/tmp/cua-driver\n")
                if cmd[0] == "/usr/bin/file":
                    return ("Mach-O 64-bit executable arm64", "")
                if cmd[0] == "/usr/bin/lipo" and cmd[1] == "-archs":
                    return ("arm64\n", "")
                return ("ok", "")

            machos = [app / "Contents" / "MacOS" / "cua-driver"]
            helper.sign_helper_bundle(app, root / "temp.keychain-db", "A" * 40, machos, runner=fake_runner)
            sign_calls = [c for c in calls if c[0] == "/usr/bin/codesign" and "--sign" in c]
            self.assertEqual(len(sign_calls), 1)
            self.assertIn("--timestamp", sign_calls[0])
            self.assertIn("--options", sign_calls[0])
            self.assertIn("runtime", sign_calls[0])
            self.assertIn("--identifier", sign_calls[0])
            self.assertIn("ai.danil.desktop.screen-helper", sign_calls[0])
            self.assertNotIn("--entitlements", sign_calls[0])

            calls.clear()
            helper.notarize_and_staple_bundle(
                app,
                team_id="AB12CD34EF",
                api_key_path=str(fake_p8),
                api_key_id="KEY123",
                api_issuer="00000000-0000-0000-0000-000000000000",
                runner=fake_runner,
            )
            flat = [" ".join(c) for c in calls]
            self.assertTrue(any("/usr/bin/ditto -c -k --keepParent" in line for line in flat))
            self.assertTrue(any("notarytool submit" in line and "--wait" in line for line in flat))
            self.assertTrue(any("stapler staple" in line for line in flat))
            self.assertTrue(any("stapler validate" in line for line in flat))
            self.assertTrue(any("/usr/sbin/spctl --assess --type exec" in line for line in flat))
            # Debe re-verificar codesign --verify --deep --strict y -R después de stapler.
            staple_idx = next(i for i, line in enumerate(flat) if "stapler validate" in line)
            post_staple = flat[staple_idx + 1 :]
            self.assertTrue(any("codesign --verify --deep --strict --verbose=2" in line for line in post_staple))
            self.assertTrue(any("codesign --verify --deep --strict -R" in line for line in post_staple))

    def test_cli_end_to_end_packaging_and_error_handling(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            upstream = _make_synthetic_upstream_tarball(root / "upstream.tar.gz")
            out_dir = root / "out"

            ok = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT_PATH),
                    "--version",
                    "0.32.0",
                    "--output-dir",
                    str(out_dir),
                    "--upstream-archive",
                    str(upstream),
                    "--skip-signing",
                    "--allow-unpinned-upstream-for-tests",
                ],
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            self.assertEqual(ok.returncode, 0, ok.stderr)
            receipt = json.loads(ok.stdout)
            self.assertEqual(receipt["bundle_id"], "ai.danil.desktop.screen-helper")
            self.assertTrue((out_dir / receipt["archive"]).is_file())
            self.assertTrue((out_dir / "SHA256SUMS.txt").is_file())
            self.assertTrue((out_dir / "build-receipt.json").is_file())

            bad = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT_PATH),
                    "--version",
                    "9.9.9",
                    "--output-dir",
                    str(out_dir),
                    "--skip-signing",
                ],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn("Unknown cua-driver version", bad.stderr)


if __name__ == "__main__":
    unittest.main()
