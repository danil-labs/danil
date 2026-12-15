#!/usr/bin/env python3
"""Pruebas unitarias y de empaquetado para build-screen-helper-macos.py y su workflow."""

from __future__ import annotations

import base64
import email.message
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request
import urllib.response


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
        "NSAccessibilityUsageDescription": "Cua Driver needs Accessibility for com.trycua.driver",
        "NSScreenCaptureUsageDescription": "Cua Driver needs Screen Recording to capture screen",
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
            add_bytes(
                "CuaDriver.app/Contents/embedded.provisionprofile",
                b"PKCS7 Cua AI, Inc. YCK386LBJ7.com.trycua.driver",
                mode=0o644,
            )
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
            "https://user:pass@github.com/x",
            "https://github.com@evil.invalid/x",
            "https://:443/x",
            "https://@/x",
            "https://github.com:99999/x",
            "https://github.com:0/x",
            "https://github.com:abc/x",
            "https://github.com/a\x7fb",
            "https://github.com/a\nb",
        ]:
            with self.subTest(bad_url=bad_url), self.assertRaises(ValueError):
                helper.validate_https_url(bad_url)

        # URLs HTTPS válidas con o sin puerto explícito.
        self.assertEqual(
            helper.validate_https_url("https://github.com:443/trycua/cua"),
            "https://github.com:443/trycua/cua",
        )

    def test_https_only_opener_and_redirect_handler_block_insecure_hops_before_connect(self):
        opener = helper.build_https_only_opener()
        handler_types = tuple(type(h) for h in opener.handlers)
        self.assertIn(urllib.request.HTTPSHandler, handler_types)
        self.assertIn(helper._HttpsOnlyRedirectHandler, handler_types)
        self.assertNotIn(urllib.request.HTTPHandler, handler_types)
        self.assertNotIn(urllib.request.FTPHandler, handler_types)
        self.assertNotIn(urllib.request.FileHandler, handler_types)

        def make_redirect_response(url: str, code: int, location: str):
            hdrs = email.message.Message()
            hdrs["Location"] = location
            resp = urllib.response.addinfourl(io.BytesIO(b""), hdrs, url, code=code)
            resp.msg = "Found"
            return resp

        # Simula servidor HTTPS que redirige a http, ftp, o cadena https -> http -> https:
        # ninguna conexión debe llegar al salto inseguro.
        for label, redirect_map in [
            (
                "https_to_http",
                {"https://start.invalid/a": (302, "http://downgrade.invalid/b")},
            ),
            (
                "https_to_ftp",
                {"https://start.invalid/a": (302, "ftp://downgrade.invalid/b")},
            ),
            (
                "https_to_http_to_https",
                {
                    "https://start.invalid/a": (302, "http://middle.invalid/b"),
                    "http://middle.invalid/b": (302, "https://final.invalid/c"),
                },
            ),
            (
                "https_to_userinfo",
                {"https://start.invalid/a": (302, "https://user:pass@github.com/b")},
            ),
        ]:
            with self.subTest(case=label):
                requested_urls: list[str] = []

                class _FakeHttpsHandler(urllib.request.BaseHandler):
                    def https_open(self, req):
                        requested_urls.append(req.full_url)
                        code, location = redirect_map[req.full_url]
                        return make_redirect_response(req.full_url, code, location)

                    def http_open(self, req):  # pragma: no cover - jamás debe llamarse
                        requested_urls.append(req.full_url)
                        raise AssertionError(f"Insecure HTTP hop was contacted: {req.full_url}")

                    def ftp_open(self, req):  # pragma: no cover - jamás debe llamarse
                        requested_urls.append(req.full_url)
                        raise AssertionError(f"Insecure FTP hop was contacted: {req.full_url}")

                test_opener = urllib.request.OpenerDirector()
                test_opener.add_handler(_FakeHttpsHandler())
                test_opener.add_handler(helper._HttpsOnlyRedirectHandler())
                test_opener.add_handler(urllib.request.HTTPErrorProcessor())
                test_opener.add_handler(urllib.request.HTTPDefaultErrorHandler())

                with self.assertRaises(ValueError):
                    test_opener.open("https://start.invalid/a", timeout=5)
                # Solo el primer salto HTTPS fue consultado; jamás se abrió el destino inseguro.
                self.assertEqual(requested_urls, ["https://start.invalid/a"])

        # Límite de > 5 redirecciones HTTPS debe fallar cerrado.
        hop_count = {"n": 0}

        class _LoopHttpsHandler(urllib.request.BaseHandler):
            def https_open(self, req):
                hop_count["n"] += 1
                next_url = f"https://hop.invalid/step-{hop_count['n']}"
                return make_redirect_response(req.full_url, 302, next_url)

        loop_opener = urllib.request.OpenerDirector()
        loop_opener.add_handler(_LoopHttpsHandler())
        loop_opener.add_handler(helper._HttpsOnlyRedirectHandler())
        loop_opener.add_handler(urllib.request.HTTPErrorProcessor())
        loop_opener.add_handler(urllib.request.HTTPDefaultErrorHandler())

        with self.assertRaises(urllib.error.HTTPError):
            loop_opener.open("https://hop.invalid/step-0", timeout=5)
        self.assertLessEqual(hop_count["n"], 6)

    def test_download_rejects_http_redirect_and_sha256_tampering(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            dest = root / "upstream.tar.gz"
            expected = hashlib.sha256(b"expected-bytes").hexdigest()

            class _FakeOpener:
                def __init__(self, payload: bytes, final_url: str) -> None:
                    self._payload = payload
                    self._final_url = final_url

                def open(self, request, timeout=120):
                    stream = io.BytesIO(self._payload)
                    stream.url = self._final_url  # type: ignore[attr-defined]
                    return stream

            # Defensa en profundidad: final_url HTTP rechazado.
            with self.assertRaisesRegex(ValueError, "non-HTTPS"):
                helper.download_verified_upstream(
                    "https://example.invalid/archive.tar.gz",
                    expected,
                    dest,
                    opener=_FakeOpener(b"expected-bytes", "http://insecure.invalid/archive.tar.gz"),  # type: ignore[arg-type]
                )
            self.assertFalse(dest.exists())
            self.assertEqual(list(root.iterdir()), [])

            # SHA-256 alterado debe rechazarse antes de promover el archivo.
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                helper.download_verified_upstream(
                    "https://example.invalid/archive.tar.gz",
                    expected,
                    dest,
                    opener=_FakeOpener(b"tampered-bytes", "https://example.invalid/archive.tar.gz"),  # type: ignore[arg-type]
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
            with self.assertRaisesRegex(ValueError, "safety budget"):
                helper.extract_tar_gz_safe(archive, root / "out3", max_stream_bytes=128)

        # _BoundedStream directo y permiso mínimo 0o600 en archivos regulares con modo 0o000.
        raw_gz = io.BytesIO()
        with gzip.GzipFile(fileobj=raw_gz, mode="wb") as gz:
            gz.write(b"Z" * 1024)
        raw_gz.seek(0)
        with gzip.GzipFile(fileobj=raw_gz, mode="rb") as gz:
            bounded = helper._BoundedStream(gz, max_bytes=64)
            with self.assertRaisesRegex(ValueError, "safety budget"):
                bounded.read(128)

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "zero-mode.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                info = tarfile.TarInfo("dir/readable.txt")
                info.mode = 0o000
                info.size = 2
                tar.addfile(info, io.BytesIO(b"hi"))
            out = root / "out"
            helper.extract_tar_gz_safe(archive, out)
            extracted_file = out / "dir" / "readable.txt"
            self.assertEqual(extracted_file.read_bytes(), b"hi")
            mode = extracted_file.lstat().st_mode & 0o777
            self.assertEqual(mode & 0o600, 0o600)
            self.assertEqual(mode & 0o022, 0)

    # 4. Ensamblado del bundle Danil Computer Use.app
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
            self.assertEqual(app.name, "Danil Computer Use.app")

            plist_text = (app / "Contents" / "Info.plist").read_text(encoding="utf-8")
            self.assertNotIn("<!--", plist_text)
            self.assertNotIn("-->", plist_text)
            self.assertEqual(len(helper.FORBIDDEN_PLIST_IDENTITIES), 6)
            for forbidden in helper.FORBIDDEN_PLIST_IDENTITIES:
                self.assertNotIn(forbidden, plist_text.lower())
            self.assertEqual(
                helper.parse_info_plist_bundle_id_strict(plist_text),
                "ai.danil.desktop.computer-use",
            )

            plist_obj = plistlib.loads(plist_text.encode("utf-8"))
            self.assertEqual(plist_obj["CFBundleIdentifier"], "ai.danil.desktop.computer-use")
            self.assertEqual(plist_obj["CFBundleName"], "Danil Computer Use")
            self.assertEqual(plist_obj["CFBundleDisplayName"], "Danil Computer Use")
            self.assertEqual(plist_obj["CFBundleExecutable"], "cua-driver")
            self.assertEqual(plist_obj["CFBundleIconFile"], "icon.icns")
            self.assertEqual(plist_obj["CFBundlePackageType"], "APPL")
            self.assertEqual(plist_obj["CFBundleShortVersionString"], "0.32.0")
            self.assertEqual(plist_obj["CFBundleVersion"], "0.32.0")
            self.assertEqual(plist_obj["LSMinimumSystemVersion"], "13.0")
            self.assertTrue(plist_obj["LSUIElement"])
            # Claves peligrosas no se heredan; descripciones TCC son propias de Danil Computer Use.
            self.assertNotIn("LSEnvironment", plist_obj)
            for usage_key in ("NSScreenCaptureUsageDescription", "NSAccessibilityUsageDescription"):
                usage = plist_obj.get(usage_key, "")
                self.assertIsInstance(usage, str)
                self.assertTrue(usage.strip(), f"{usage_key} must be non-empty")
                self.assertIn("Danil Computer Use", usage)
                for forbidden in helper.FORBIDDEN_PLIST_IDENTITIES:
                    self.assertNotIn(forbidden, usage.lower())

            # Fail-closed si el Info.plist contiene cualquiera de las 6 identidades legadas o de terceros.
            original_plist_bytes = (app / "Contents" / "Info.plist").read_bytes()
            for forbidden in sorted(helper.FORBIDDEN_PLIST_IDENTITIES):
                with self.subTest(forbidden_identity=forbidden):
                    tampered = dict(plist_obj)
                    tampered["NSScreenCaptureUsageDescription"] = f"Danil Computer Use ({forbidden})"
                    (app / "Contents" / "Info.plist").write_bytes(
                        plistlib.dumps(tampered, fmt=plistlib.FMT_XML, sort_keys=True)
                    )
                    with self.assertRaisesRegex(ValueError, "legacy"):
                        helper.validate_bundle_tree(app)
            (app / "Contents" / "Info.plist").write_bytes(original_plist_bytes)
            helper.validate_bundle_tree(app)

            # Ícono de Danil copiado exactamente a Contents/Resources/icon.icns (0644).
            expected_icon = REPO_ROOT / "apps" / "desktop" / "src-tauri" / "icons" / "icon.icns"
            bundled_icon = app / "Contents" / "Resources" / "icon.icns"
            self.assertTrue(bundled_icon.is_file())
            self.assertEqual(bundled_icon.read_bytes(), expected_icon.read_bytes())
            self.assertEqual(stat.S_IMODE(bundled_icon.lstat().st_mode), 0o644)

            # Fail-closed si falta o se vacía Contents/Resources/icon.icns.
            bundled_icon.unlink()
            with self.assertRaisesRegex(ValueError, "icon.icns"):
                helper.validate_bundle_tree(app)
            bundled_icon.write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "icon.icns"):
                helper.validate_bundle_tree(app)
            bundled_icon.write_bytes(expected_icon.read_bytes())
            os.chmod(bundled_icon, 0o644)
            helper.validate_bundle_tree(app)

            # Fail-closed si --icon apunta a ruta inexistente o vacía.
            with self.assertRaisesRegex(ValueError, "icon"):
                helper.assemble_helper_bundle(
                    inputs["app_dir"],
                    inputs["license_path"],
                    inputs["notices_text"],
                    "0.32.0",
                    root / "staged-missing-icon",
                    icon_path=root / "does-not-exist.icns",
                )
            empty_icon = root / "empty.icns"
            empty_icon.write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "empty"):
                helper.assemble_helper_bundle(
                    inputs["app_dir"],
                    inputs["license_path"],
                    inputs["notices_text"],
                    "0.32.0",
                    root / "staged-empty-icon",
                    icon_path=empty_icon,
                )

            # Firma previa, embedded.provisionprofile y basura de macOS eliminadas.
            self.assertFalse((app / "Contents" / "_CodeSignature").exists())
            self.assertFalse((app / "Contents" / "CodeResources").exists())
            self.assertFalse((app / "Contents" / "embedded.provisionprofile").exists())
            self.assertEqual(list(app.rglob("embedded.provisionprofile")), [])
            self.assertFalse((app / "Contents" / "._Info.plist").exists())
            self.assertFalse((app / ".DS_Store").exists())

            # Si aparece un embedded.provisionprofile en el bundle, validate_bundle_tree falla cerrado
            # y remove_existing_code_signatures lo limpia.
            stray_profile = app / "Contents" / "embedded.provisionprofile"
            stray_profile.write_bytes(b"Cua AI, Inc. YCK386LBJ7.com.trycua.driver")
            with self.assertRaisesRegex(ValueError, "embedded.provisionprofile"):
                helper.validate_bundle_tree(app)
            helper.remove_existing_code_signatures(app)
            self.assertEqual(list(app.rglob("embedded.provisionprofile")), [])
            helper.validate_bundle_tree(app)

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
                "<string>ai.danil.desktop.computer-use</string></dict></plist>"
            )
        with self.assertRaises(ValueError):
            helper.parse_info_plist_bundle_id_strict(
                "<plist><dict>"
                "<key>CFBundleIdentifier</key><string>ai.danil.desktop.computer-use</string>"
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

        # Designated Requirement (-R) idéntico al de danil-engine E1 + prefijo '=' para CLI macOS.
        req = helper.build_codesign_requirement("AB12CD34EF")
        self.assertEqual(
            req,
            'anchor apple generic and identifier "ai.danil.desktop.computer-use" '
            "and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ "
            "and certificate leaf[field.1.2.840.113635.100.6.1.13] "
            'and certificate leaf[subject.OU] = "AB12CD34EF"',
        )
        self.assertEqual(helper.codesign_verify_requirement_arg("AB12CD34EF"), f"={req}")
        with self.assertRaises(ValueError):
            helper.build_codesign_requirement("bad-team")

        # codesign -dv válido.
        valid_dv = (
            "Executable=/tmp/Danil Computer Use.app/Contents/MacOS/cua-driver\n"
            "Identifier=ai.danil.desktop.computer-use\n"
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
                "Identifier=ai.danil.desktop.computer-use", "Identifier=com.trycua.driver"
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

            # Si el ejecutable principal no es Mach-O (solo hay una dylib aparte), debe fallar cerrado.
            (app / "Contents" / "MacOS" / "cua-driver").write_bytes(b"#!/bin/sh\necho nope\n")
            helper_lib = app / "Contents" / "MacOS" / "libextra.dylib"
            helper_lib.write_bytes(b"\xcf\xfa\xed\xfe" + b"\x00" * 32)

            def dylib_only_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/bin/file":
                    return ("Mach-O 64-bit dynamically linked shared library arm64", "")
                if cmd[0] == "/usr/bin/lipo" and cmd[1] == "-archs":
                    return ("arm64\n", "")
                raise AssertionError(f"Unexpected command: {cmd}")

            with self.assertRaisesRegex(ValueError, "Main helper executable was not detected"):
                helper.thin_bundle_to_arm64(app, runner=dylib_only_runner)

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

            archive_name = "danil-computer-use-0.32.0-darwin-arm64.tar.gz"
            tar_a = out_a / archive_name
            tar_b = out_b / archive_name
            self.assertTrue(tar_a.is_file())
            self.assertEqual(receipt_a["sha256"], receipt_b["sha256"])
            self.assertEqual(tar_a.read_bytes(), tar_b.read_bytes())

            # SHA256SUMS.txt cuadra exactamente.
            sums_text = (out_a / "SHA256SUMS.txt").read_text(encoding="utf-8")
            self.assertEqual(sums_text, f"{receipt_a['sha256']}  {archive_name}\n")

            # build-receipt.json tiene campos esperados y cero rutas privadas (con --skip-signing, archs=[]).
            receipt_json = json.loads((out_a / "build-receipt.json").read_text(encoding="utf-8"))
            self.assertEqual(receipt_json["version"], "0.32.0")
            self.assertEqual(receipt_json["archive"], archive_name)
            self.assertEqual(receipt_json["bundle_name"], "Danil Computer Use.app")
            self.assertEqual(receipt_json["bundle_id"], "ai.danil.desktop.computer-use")
            self.assertEqual(receipt_json["archs"], [])
            self.assertFalse(receipt_json["signed"])
            self.assertFalse(receipt_json["notarized"])
            self.assertNotIn(str(root), json.dumps(receipt_json))

            # verify_packaged_tar_gz rechaza bit sticky (0o1755).
            sticky_tar = root / "sticky.tar.gz"
            with tarfile.open(sticky_tar, "w:gz") as tar:
                info = tarfile.TarInfo("danil-computer-use-0.32.0-darwin-arm64/LICENSE")
                info.mode = 0o1644
                info.uid = 0
                info.gid = 0
                info.mtime = 0
                info.size = 3
                tar.addfile(info, io.BytesIO(b"MIT"))
            with self.assertRaisesRegex(ValueError, "Non-deterministic mode"):
                helper.verify_packaged_tar_gz(sticky_tar, "0.32.0")

            # verify_packaged_tar_gz falla cerrado si falta Contents/Resources/icon.icns.
            no_icon_tar = root / "no-icon.tar.gz"
            with tarfile.open(tar_a, "r:gz") as src_tar, tarfile.open(no_icon_tar, "w:gz") as dst_tar:
                for member in src_tar.getmembers():
                    if member.name.endswith("/Contents/Resources/icon.icns"):
                        continue
                    extracted_file = src_tar.extractfile(member) if member.isfile() else None
                    dst_tar.addfile(member, extracted_file)
            with self.assertRaisesRegex(ValueError, "icon.icns"):
                helper.verify_packaged_tar_gz(no_icon_tar, "0.32.0")

            # --icon permite sobreescribir el ícono en tests y lo empaqueta exactamente.
            custom_icon = root / "custom.icns"
            custom_icon.write_bytes(b"icns\x00\x00\x00\x10custom-test-icon")
            out_custom = root / "out-custom"
            helper.build_screen_helper(
                version="0.32.0",
                output_dir=out_custom,
                upstream_archive=upstream,
                icon_path=custom_icon,
                skip_signing=True,
                allow_unpinned_upstream_for_tests=True,
            )
            with tarfile.open(out_custom / archive_name, "r:gz") as custom_tar:
                custom_member = custom_tar.extractfile(
                    "danil-computer-use-0.32.0-darwin-arm64/Danil Computer Use.app/Contents/Resources/icon.icns"
                )
                self.assertIsNotNone(custom_member)
                self.assertEqual(custom_member.read(), custom_icon.read_bytes())

            # Inspección directa de miembros tar (incluyendo icon.icns exacto).
            expected_icon_bytes = (
                REPO_ROOT / "apps" / "desktop" / "src-tauri" / "icons" / "icon.icns"
            ).read_bytes()
            with tarfile.open(tar_a, "r:gz") as tar:
                members = tar.getmembers()
                names = [m.name for m in members]
                self.assertIn(
                    "danil-computer-use-0.32.0-darwin-arm64/Danil Computer Use.app/Contents/MacOS/cua-driver",
                    names,
                )
                self.assertIn(
                    "danil-computer-use-0.32.0-darwin-arm64/Danil Computer Use.app/Contents/Info.plist",
                    names,
                )
                icon_member_name = (
                    "danil-computer-use-0.32.0-darwin-arm64/Danil Computer Use.app/Contents/Resources/icon.icns"
                )
                self.assertIn(icon_member_name, names)
                extracted_icon = tar.extractfile(icon_member_name)
                self.assertIsNotNone(extracted_icon)
                self.assertEqual(extracted_icon.read(), expected_icon_bytes)
                self.assertIn("danil-computer-use-0.32.0-darwin-arm64/LICENSE", names)
                self.assertIn(
                    "danil-computer-use-0.32.0-darwin-arm64/THIRD_PARTY_NOTICES.md", names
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
        self.assertEqual(
            wf.get("concurrency"),
            {
                "group": "build-screen-helper-macos-${{ inputs.cua_version }}",
                "cancel-in-progress": False,
            },
        )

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

        # Orden y limpieza del job build: tests antes de credenciales Apple, limpieza con if: always().
        build_steps = jobs["build"]["steps"]
        step_names = [s.get("name", "") for s in build_steps]
        test_idx = next(i for i, n in enumerate(step_names) if "unit tests" in n.lower())
        creds_idx = next(i for i, n in enumerate(step_names) if "apple signing" in n.lower())
        self.assertLess(test_idx, creds_idx, "Unit tests must run before touching Apple secrets")
        cleanup_steps = [s for s in build_steps if "clean up temporary apple api key" in s.get("name", "").lower()]
        self.assertEqual(len(cleanup_steps), 1)
        self.assertEqual(cleanup_steps[0].get("if"), "always()")
        creds_run = build_steps[creds_idx]["run"]
        self.assertIn("^[A-Z0-9]{8,20}$", creds_run)
        self.assertIn("notary_api_key.p8", creds_run)
        self.assertNotIn("AuthKey_${APPLE_API_KEY}", creds_run)
        validate_step = next(s for s in build_steps if s.get("id") == "validate")
        self.assertNotIn("got '$CUA_VERSION'", validate_step["run"])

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
        self.assertIn("danil-computer-use-${CUA_VERSION}-darwin-arm64.tar.gz", publish_run)
        self.assertIn("ai.danil.desktop.computer-use", publish_run)
        self.assertIn("--prerelease", publish_run)
        self.assertIn("--latest=false", publish_run)
        self.assertIn("sha256sum -c SHA256SUMS.txt", publish_run)
        self.assertIn("HTTP/[0-9.]+ 404", publish_run)
        self.assertIn("hmac.compare_digest", publish_run)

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
            inner_dylib = app / "Contents" / "MacOS" / "libhelper.dylib"
            inner_dylib.write_bytes(b"\xcf\xfa\xed\xfe" + b"\x00" * 32)
            fake_p8 = root / "notary_api_key.p8"
            fake_p8.write_text("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n", encoding="utf-8")
            valid_dv = (
                "Identifier=ai.danil.desktop.computer-use\n"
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
                if cmd[0] == "/usr/bin/xcrun" and cmd[1] == "notarytool":
                    return (json.dumps({"id": "sub-123", "status": "Accepted"}), "")
                if cmd[0] == "/usr/sbin/spctl":
                    return ("", f"{app}: accepted\nsource=Notarized Developer ID\n")
                return ("ok", "")

            machos = [app / "Contents" / "MacOS" / "cua-driver", inner_dylib]
            helper.sign_helper_bundle(app, root / "temp.keychain-db", "A" * 40, machos, runner=fake_runner)
            sign_calls = [c for c in calls if c[0] == "/usr/bin/codesign" and "--sign" in c]
            self.assertEqual(len(sign_calls), 2)
            for sc in sign_calls:
                self.assertIn("--timestamp", sc)
                self.assertIn("--options", sc)
                self.assertIn("runtime", sc)
                self.assertNotIn("--entitlements", sc)
            self.assertIn("--identifier", sign_calls[-1])
            self.assertIn("ai.danil.desktop.computer-use", sign_calls[-1])

            calls.clear()
            helper.notarize_and_staple_bundle(
                app,
                team_id="AB12CD34EF",
                api_key_path=str(fake_p8),
                api_key_id="KEY12345",
                api_issuer="00000000-0000-0000-0000-000000000000",
                runner=fake_runner,
            )
            flat = [" ".join(c) for c in calls]
            self.assertTrue(any("/usr/bin/ditto -c -k --keepParent" in line for line in flat))
            self.assertTrue(
                any("notarytool submit" in line and "--wait" in line and "--output-format json" in line for line in flat)
            )
            self.assertTrue(any("stapler staple" in line for line in flat))
            self.assertTrue(any("stapler validate" in line for line in flat))
            self.assertTrue(any("/usr/sbin/spctl --assess --type exec" in line for line in flat))
            # Debe re-verificar codesign --verify --deep --strict, -R =anchor... y entitlements de Mach-O internos tras stapler.
            staple_idx = next(i for i, line in enumerate(flat) if "stapler validate" in line)
            post_staple_cmds = calls[staple_idx + 1 :]
            post_staple = flat[staple_idx + 1 :]
            self.assertTrue(any("codesign --verify --deep --strict --verbose=2" in line for line in post_staple))
            req_cmds = [c for c in post_staple_cmds if c[0] == "/usr/bin/codesign" and "-R" in c]
            self.assertEqual(len(req_cmds), 1)
            r_idx = req_cmds[0].index("-R")
            self.assertTrue(
                req_cmds[0][r_idx + 1].startswith("=anchor apple generic "),
                f"codesign -R argument must start with '=': {req_cmds[0][r_idx + 1]!r}",
            )
            self.assertEqual(req_cmds[0][r_idx + 1], helper.codesign_verify_requirement_arg("AB12CD34EF"))
            self.assertTrue(any("--entitlements - --xml" in line and "libhelper.dylib" in line for line in post_staple))

            # Si existe embedded.provisionprofile en el .app, verify_signed_bundle falla cerrado.
            stray_profile = app / "Contents" / "embedded.provisionprofile"
            stray_profile.write_bytes(b"Cua AI, Inc.")
            try:
                with self.assertRaisesRegex(ValueError, "embedded.provisionprofile"):
                    helper.verify_signed_bundle(app, "AB12CD34EF", runner=fake_runner)
            finally:
                stray_profile.unlink(missing_ok=True)

            # notarytool status != Accepted debe fallar cerrado.
            def rejected_notary_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/bin/xcrun" and cmd[1] == "notarytool":
                    return (json.dumps({"id": "sub-999", "status": "Invalid"}), "")
                return fake_runner(args, label, timeout=timeout)

            with self.assertRaisesRegex(RuntimeError, "Invalid"):
                helper.notarize_and_staple_bundle(
                    app,
                    team_id="AB12CD34EF",
                    api_key_path=str(fake_p8),
                    api_key_id="KEY12345",
                    api_issuer="00000000-0000-0000-0000-000000000000",
                    runner=rejected_notary_runner,
                )

            # spctl sin source=Notarized Developer ID debe fallar cerrado.
            def bad_spctl_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/sbin/spctl":
                    return ("", f"{app}: accepted\nsource=Developer ID\n")
                return fake_runner(args, label, timeout=timeout)

            with self.assertRaisesRegex(RuntimeError, "source=Notarized Developer ID"):
                helper.notarize_and_staple_bundle(
                    app,
                    team_id="AB12CD34EF",
                    api_key_path=str(fake_p8),
                    api_key_id="KEY12345",
                    api_issuer="00000000-0000-0000-0000-000000000000",
                    runner=bad_spctl_runner,
                )

            # Entitlement prohibido en Mach-O interno debe fallar cerrado.
            def bad_inner_entitlement_runner(args, label, *, timeout=120):
                cmd = [str(a) for a in args]
                if cmd[0] == "/usr/bin/codesign" and "--entitlements" in cmd and str(inner_dylib) in cmd:
                    return (
                        "<plist version=\"1.0\"><dict>"
                        "<key>com.apple.security.cs.disable-library-validation</key><true/>"
                        "</dict></plist>",
                        "",
                    )
                return fake_runner(args, label, timeout=timeout)

            with self.assertRaisesRegex(ValueError, "Disallowed helper entitlements"):
                helper.verify_signed_bundle(app, "AB12CD34EF", runner=bad_inner_entitlement_runner)

    def test_resolve_signing_identity_and_temporary_keychain_cleanup(self):
        fp1 = "A" * 40
        fp2 = "B" * 40
        one_match = (
            f'  1) {fp1} "Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V. (AB12CD34EF)"\n'
            "     1 valid identities found\n"
        )
        two_matches = (
            f'  1) {fp1} "Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V. (AB12CD34EF)"\n'
            f'  2) {fp2} "Developer ID Application: Software y Servicios Danil S.A.P.I. de C.V. (AB12CD34EF)"\n'
            "     2 valid identities found\n"
        )

        # 1 coincidencia con whitespace en configured -> recorta y resuelve.
        self.assertEqual(
            helper.resolve_signing_identity(
                Path("/tmp/kc"),
                "  Developer ID Application: Software y Servicios Danil  ",
                "AB12CD34EF",
                runner=lambda args, label, *, timeout=120: (one_match, ""),
            ),
            fp1,
        )
        # 0 coincidencias -> falla.
        with self.assertRaises(ValueError):
            helper.resolve_signing_identity(
                Path("/tmp/kc"),
                "Developer ID Application: Software y Servicios Danil",
                "AB12CD34EF",
                runner=lambda args, label, *, timeout=120: ("0 valid identities found\n", ""),
            )
        # 2 coincidencias -> falla.
        with self.assertRaises(ValueError):
            helper.resolve_signing_identity(
                Path("/tmp/kc"),
                "Developer ID Application: Software y Servicios Danil",
                "AB12CD34EF",
                runner=lambda args, label, *, timeout=120: (two_matches, ""),
            )
        # configured vacío -> falla.
        with self.assertRaises(ValueError):
            helper.resolve_signing_identity(
                Path("/tmp/kc"),
                "   ",
                "AB12CD34EF",
                runner=lambda args, label, *, timeout=120: (one_match, ""),
            )

        # temporary_signing_keychain borra certificate.p12 tras import y limpia keychain en finally ante error.
        recorded: list[list[str]] = []
        cert_existed_after_import = {"checked": False, "exists": None}
        imported_cert_path: dict[str, Path | None] = {"path": None}

        def kc_runner(args, label, *, timeout=120):
            cmd = [str(a) for a in args]
            recorded.append(cmd)
            if cmd[1] == "list-keychains" and "-s" not in cmd:
                return ('    "/Users/ci/Library/Keychains/login.keychain-db"\n', "")
            if cmd[1] == "import":
                imported_cert_path["path"] = Path(cmd[2])
                self.assertTrue(imported_cert_path["path"].is_file())
            if cmd[1] == "set-key-partition-list":
                cert_existed_after_import["checked"] = True
                assert imported_cert_path["path"] is not None
                cert_existed_after_import["exists"] = imported_cert_path["path"].exists()
            if cmd[1] == "find-identity":
                return (one_match, "")
            return ("", "")

        cert_b64 = base64.b64encode(b"fake-p12-bytes").decode("ascii")
        with self.assertRaisesRegex(RuntimeError, "simulated signing error"):
            with helper.temporary_signing_keychain(
                cert_b64,
                "secret-pass",
                "Developer ID Application: Software y Servicios Danil",
                "AB12CD34EF",
                runner=kc_runner,
            ) as (kc, fp):
                self.assertEqual(fp, fp1)
                self.assertTrue(str(kc).endswith("helper-signing.keychain-db"))
                raise RuntimeError("simulated signing error")

        self.assertTrue(cert_existed_after_import["checked"])
        self.assertFalse(cert_existed_after_import["exists"])
        subcommands = [c[1] for c in recorded]
        self.assertIn("create-keychain", subcommands)
        self.assertEqual(subcommands[-2:], ["list-keychains", "delete-keychain"])
        self.assertEqual(
            recorded[-2],
            ["/usr/bin/security", "list-keychains", "-d", "user", "-s", "/Users/ci/Library/Keychains/login.keychain-db"],
        )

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
            self.assertEqual(receipt["bundle_name"], "Danil Computer Use.app")
            self.assertEqual(receipt["bundle_id"], "ai.danil.desktop.computer-use")
            self.assertEqual(receipt["archive"], "danil-computer-use-0.32.0-darwin-arm64.tar.gz")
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
