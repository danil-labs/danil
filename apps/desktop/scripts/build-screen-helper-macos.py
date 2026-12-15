#!/usr/bin/env python3
"""Construye, adelgaza (arm64), firma, notariza y empaqueta Danil Computer Use.app para macOS.

Contrato 1:1 con `danil-engine` (`environment/computer_use/{mod.rs,macos_diag.rs}`):
- Pinning criptográfico cerrado de `cua-driver-rs` por versión (solo HTTPS + SHA-256).
- Extracción endurecida del tarball upstream (sin `..`, rutas absolutas, symlinks,
  hardlinks, archivos especiales, setuid/setgid ni bombas gzip).
- Bundle limpio `Danil Computer Use.app` (`CFBundleIdentifier = ai.danil.desktop.computer-use`,
  XML `Info.plist` sin comentarios ni rastros de `com.trycua.driver`, ícono de Danil
  `Contents/Resources/icon.icns` y binario `Contents/MacOS/cua-driver` adelgazado a `arm64`-only).
- Firma Developer ID de Danil + Hardened Runtime + cero entitlements permisivos,
  notarización (`notarytool`), grapado (`stapler`) y evaluación (`spctl`).
- Empaquetado determinista `.tar.gz` + `SHA256SUMS.txt` + `build-receipt.json`.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import gzip
import hashlib
import hmac
import io
import json
import os
from pathlib import Path, PurePosixPath
import platform
import plistlib
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET


DANIL_HELPER_DISPLAY_NAME = "Danil Computer Use"
DANIL_HELPER_APP_NAME = "Danil Computer Use.app"
HELPER_APP_NAME = DANIL_HELPER_APP_NAME
LEGACY_HELPER_APP_NAME = "CuaDriver.app"
DANIL_HELPER_BUNDLE_ID = "ai.danil.desktop.computer-use"
HELPER_BUNDLE_ID = DANIL_HELPER_BUNDLE_ID
LEGACY_HELPER_BUNDLE_ID = "com.trycua.driver"
DANIL_HELPER_ARCHIVE_PREFIX = "danil-computer-use"
DANIL_HELPER_ICON_FILENAME = "icon.icns"
DEFAULT_HELPER_ICON_PATH = (
    Path(__file__).resolve().parents[1] / "src-tauri" / "icons" / DANIL_HELPER_ICON_FILENAME
)
DANIL_SIGNING_AUTHORITY_PREFIX = "Developer ID Application: Software y Servicios Danil"
DEFAULT_EXECUTABLE_NAME = "cua-driver"
MACOS_KEEP = (DANIL_HELPER_APP_NAME, "LICENSE", "THIRD_PARTY_NOTICES.md")

# Límites alineados con `danil-engine` E1 (`environment/computer_use/mod.rs`).
MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
MAX_EXPANDED_BYTES = 512 * 1024 * 1024
MAX_ARCHIVE_ENTRIES = 10_000
MAX_DECOMPRESSED_STREAM_BYTES = MAX_EXPANDED_BYTES + 64 * 1024 * 1024
MAX_INFO_PLIST_BYTES = 256 * 1024

# Allowlist cerrada (vacía): cualquier entitlement distinto de `<false/>` falla cerrado.
ALLOWED_HELPER_ENTITLEMENTS: frozenset[str] = frozenset()
FORBIDDEN_ENTITLEMENTS: frozenset[str] = frozenset(
    {
        "com.apple.security.cs.disable-library-validation",
        "com.apple.security.cs.allow-dyld-environment-variables",
        "com.apple.security.cs.allow-unsigned-executable-memory",
        "com.apple.security.cs.disable-executable-page-protection",
        "com.apple.security.cs.allow-jit",
        "com.apple.security.cs.debugger",
        "com.apple.security.get-task-allow",
    }
)

# Claves benignas del `Info.plist` upstream permitidas al re-ensamblar el bundle.
# `NSAccessibilityUsageDescription` y `NSScreenCaptureUsageDescription` se fijan
# explícitamente con copy propio de Danil Computer Use (nunca heredadas del upstream).
BENIGN_UPSTREAM_PLIST_KEYS: frozenset[str] = frozenset(
    {
        "CFBundleDevelopmentRegion",
        "CFBundleInfoDictionaryVersion",
        "CFBundleSupportedPlatforms",
        "LSBackgroundOnly",
        "LSMinimumSystemVersion",
        "LSUIElement",
        "NSHighResolutionCapable",
        "NSPrincipalClass",
        "NSSupportsAutomaticGraphicsSwitching",
    }
)

# Identidades legadas o de terceros prohibidas en `Info.plist` (construidas por partes para evitar literales residuales).
FORBIDDEN_PLIST_IDENTITIES: frozenset[str] = frozenset(
    {
        LEGACY_HELPER_BUNDLE_ID,
        "cua driver",
        " ".join(("danil", "screen", "helper")),
        " ".join(("danil", "cua", "machine", "use")),
        ".".join(("ai", "danil", "desktop", "-".join(("screen", "helper")))),
        ".".join(("ai", "danil", "desktop", "-".join(("cua", "machine", "use")))),
    }
)

EMBEDDED_PROVISIONPROFILE = "embedded.provisionprofile"
DANIL_SCREEN_CAPTURE_USAGE_DESCRIPTION = (
    "Danil Computer Use needs Screen Recording permission to capture your screen "
    "when you enable Computer Use in Danil."
)
DANIL_ACCESSIBILITY_USAGE_DESCRIPTION = (
    "Danil Computer Use needs Accessibility permission to interact with windows "
    "and controls when you enable Computer Use in Danil."
)

# Catálogo cerrado de artefactos upstream permitidos por versión.
UPSTREAM_PINS: dict[str, dict[str, str]] = {
    "0.32.0": {
        "url": (
            "https://github.com/trycua/cua/releases/download/"
            "cua-driver-rs-v0.32.0/cua-driver-rs-0.32.0-darwin-universal.tar.gz"
        ),
        "sha256": "8ea16a3f533c056c0aaeb86e6dbf7f792c9cf43532f24595427d7ccde6921a3d",
    },
}

MACHO_MAGICS: frozenset[bytes] = frozenset(
    {
        b"\xcf\xfa\xed\xfe",
        b"\xfe\xed\xfa\xcf",
        b"\xca\xfe\xba\xbe",
        b"\xbe\xba\xfe\xca",
        b"\xca\xfe\xba\xbf",
        b"\xbf\xba\xfe\xca",
        b"\xce\xfa\xed\xfe",
        b"\xfe\xed\xfa\xce",
    }
)

VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
APPLE_TEAM_ID_RE = re.compile(r"^[A-Z0-9]{10}$")
BUNDLE_ID_RE = re.compile(r"^[A-Za-z0-9.-]+$")
EXECUTABLE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_sha256(path: Path, expected_sha256: str, label: str = "file") -> str:
    if not SHA256_RE.fullmatch(expected_sha256):
        raise ValueError(f"Invalid expected SHA-256 for {label}")
    actual = sha256_file(path)
    if not hmac.compare_digest(actual, expected_sha256):
        raise ValueError(
            f"SHA-256 mismatch for {label}: expected {expected_sha256}, got {actual}"
        )
    return actual


def validate_version(version: str) -> str:
    if not isinstance(version, str) or not VERSION_RE.fullmatch(version):
        raise ValueError(f"Invalid semantic version: {version!r}")
    return version


def validate_https_url(url: str) -> str:
    if not isinstance(url, str) or not url or any(ord(c) <= 32 or ord(c) == 127 for c in url):
        raise ValueError("Invalid URL: empty or contains whitespace/control characters")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https":
        raise ValueError(f"Refusing non-HTTPS URL: {url}")
    if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
        raise ValueError("Refusing URL with userinfo credentials")
    if not parsed.hostname:
        raise ValueError("Refusing URL without hostname")
    try:
        port = parsed.port
    except ValueError as err:
        raise ValueError(f"Refusing URL with invalid port: {err}") from None
    if port is not None and not (1 <= port <= 65535):
        raise ValueError(f"Refusing URL with out-of-range port: {port}")
    return url


def validate_apple_team_id(team_id: str) -> str:
    if not isinstance(team_id, str) or not APPLE_TEAM_ID_RE.fullmatch(team_id):
        raise ValueError("Invalid Apple Team ID (expected 10 uppercase ASCII alphanumeric chars)")
    return team_id


def validate_bundle_id(bundle_id: str) -> bool:
    if not isinstance(bundle_id, str) or not bundle_id or len(bundle_id) > 255:
        return False
    if (
        bundle_id.startswith("-")
        or bundle_id.startswith(".")
        or bundle_id.endswith(".")
        or ".." in bundle_id
    ):
        return False
    return bool(BUNDLE_ID_RE.fullmatch(bundle_id))


def resolve_upstream_pin(version: str) -> dict[str, str]:
    validate_version(version)
    pin = UPSTREAM_PINS.get(version)
    if pin is None:
        known = ", ".join(sorted(UPSTREAM_PINS))
        raise ValueError(f"Unknown cua-driver version {version!r}; pinned versions: {known}")
    url = validate_https_url(pin["url"])
    expected_sha256 = pin["sha256"]
    if not SHA256_RE.fullmatch(expected_sha256):
        raise ValueError(f"Invalid pinned SHA-256 for version {version}")
    return {"version": version, "url": url, "sha256": expected_sha256}


def execute(
    args: list[str | os.PathLike[str]],
    label: str,
    *,
    timeout: int = 120,
) -> tuple[str, str]:
    """Ejecuta un subproceso con plazo fijo sin exponer secretos de los argumentos."""
    try:
        result = subprocess.run(
            [str(a) for a in args],
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"{label}: timeout after {timeout}s") from None
    stdout = result.stdout.decode("utf-8", errors="replace")
    stderr = result.stderr.decode("utf-8", errors="replace")
    if result.returncode != 0:
        tail = (stderr or stdout)[-2000:].strip()
        raise RuntimeError(f"{label} failed (exit {result.returncode}): {tail}")
    return stdout, stderr


class _HttpsOnlyRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Valida cada salto de redirección con `validate_https_url` antes de emitir la petición."""

    max_redirections = 5
    max_repeats = 4

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        validate_https_url(resolved)
        return super().redirect_request(req, fp, code, msg, headers, resolved)


def build_https_only_opener() -> urllib.request.OpenerDirector:
    """Construye un opener estrictamente HTTPS-only (sin HTTPHandler, FTPHandler ni FileHandler)."""
    opener = urllib.request.OpenerDirector()
    opener.add_handler(urllib.request.HTTPSHandler())
    opener.add_handler(_HttpsOnlyRedirectHandler())
    opener.add_handler(urllib.request.HTTPErrorProcessor())
    opener.add_handler(urllib.request.HTTPDefaultErrorHandler())
    return opener


def download_verified_upstream(
    url: str,
    expected_sha256: str,
    destination: Path,
    *,
    max_bytes: int = MAX_DOWNLOAD_BYTES,
    timeout: int = 120,
    opener: urllib.request.OpenerDirector | None = None,
) -> Path:
    """Descarga por HTTPS-only con tope de bytes y verifica SHA-256 antes de promover."""
    validate_https_url(url)
    if not SHA256_RE.fullmatch(expected_sha256):
        raise ValueError("Expected a 64-char lowercase hex SHA-256")
    destination.parent.mkdir(parents=True, exist_ok=True)
    active_opener = opener if opener is not None else build_https_only_opener()

    fd, tmp_name = tempfile.mkstemp(prefix=".upstream-", dir=destination.parent)
    tmp_path = Path(tmp_name)
    try:
        request = urllib.request.Request(
            url,
            headers={"User-Agent": "Danil-computer-use-builder/1"},
        )
        hasher = hashlib.sha256()
        total = 0
        with os.fdopen(fd, "wb") as out:
            with active_opener.open(request, timeout=timeout) as response:
                final_url = getattr(response, "url", url)
                validate_https_url(final_url)
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_bytes:
                        raise ValueError(
                            f"Download exceeds byte limit ({total} > {max_bytes})"
                        )
                    hasher.update(chunk)
                    out.write(chunk)
        actual = hasher.hexdigest()
        if not hmac.compare_digest(actual, expected_sha256):
            raise ValueError(
                f"Upstream archive SHA-256 mismatch: expected {expected_sha256}, got {actual}"
            )
        os.replace(tmp_path, destination)
        return destination
    finally:
        tmp_path.unlink(missing_ok=True)


def validate_archive_rel_path(raw_name: str) -> PurePosixPath:
    """Valida una ruta relativa de entrada tar (rechaza `..`, absolutas, `\\`, `:`, control)."""
    if not isinstance(raw_name, str) or not raw_name:
        raise ValueError(f"Unsafe archive path: {raw_name!r}")
    if "\\" in raw_name or ":" in raw_name or any(ord(c) < 32 for c in raw_name):
        raise ValueError(f"Unsafe archive path: {raw_name!r}")
    if raw_name.startswith("/"):
        raise ValueError(f"Absolute archive path rejected: {raw_name!r}")
    stripped = raw_name
    while stripped.startswith("./"):
        stripped = stripped[2:]
    raw_segments = [seg for seg in stripped.split("/") if seg != ""]
    if not raw_segments:
        raise ValueError(f"Empty archive path: {raw_name!r}")
    for seg in raw_segments:
        if seg in {".", ".."}:
            raise ValueError(f"Path traversal segment rejected: {raw_name!r}")
    path = PurePosixPath(*raw_segments)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Unsafe archive path: {raw_name!r}")
    return path


class _BoundedStream(io.RawIOBase):
    """Envuelve un stream descomprimido para abortar bombas gzip por encima del presupuesto."""

    def __init__(self, inner: io.BufferedIOBase | gzip.GzipFile, max_bytes: int) -> None:
        self._inner = inner
        self._remaining = max_bytes

    def readable(self) -> bool:
        return True

    def read(self, size: int = -1) -> bytes:
        to_read = self._remaining + 1 if size is None or size < 0 else min(size, self._remaining + 1)
        data = self._inner.read(to_read)
        if len(data) > self._remaining:
            raise ValueError("Decompressed archive stream exceeds safety budget")
        self._remaining -= len(data)
        return data


def _ensure_no_symlink_components(root: Path, rel: PurePosixPath) -> None:
    current = root
    for part in rel.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Symlink component detected under extraction root: {rel.as_posix()}")


def extract_tar_gz_safe(
    archive_path: Path,
    destination: Path,
    *,
    max_expanded: int = MAX_EXPANDED_BYTES,
    max_entries: int = MAX_ARCHIVE_ENTRIES,
    max_stream_bytes: int = MAX_DECOMPRESSED_STREAM_BYTES,
) -> list[PurePosixPath]:
    """Extracción endurecida `.tar.gz` alineada con `danil-engine` E1."""
    destination.mkdir(parents=True, exist_ok=True)
    os.chmod(destination, 0o700)
    extracted_paths: list[PurePosixPath] = []
    expanded = 0
    entry_count = 0

    with archive_path.open("rb") as raw_file:
        with gzip.GzipFile(fileobj=raw_file, mode="rb") as gz_stream:
            bounded = _BoundedStream(gz_stream, max_stream_bytes)
            with tarfile.open(fileobj=bounded, mode="r|") as tar:
                while True:
                    member = tar.next()
                    if member is None:
                        break
                    entry_count += 1
                    if entry_count > max_entries:
                        raise ValueError(f"Archive exceeds maximum entries ({max_entries})")
                    if member.isdir() and member.name in {".", "./"}:
                        continue
                    rel = validate_archive_rel_path(member.name)
                    if member.issym():
                        raise ValueError(f"Unsafe archive symlink rejected: {member.name}")
                    if member.islnk():
                        raise ValueError(f"Unsafe archive hardlink rejected: {member.name}")
                    if not member.isfile() and not member.isdir():
                        raise ValueError(f"Unsafe archive special file rejected: {member.name}")
                    if member.mode & 0o6000:
                        raise ValueError(
                            f"Unsafe archive setuid/setgid mode rejected: {member.name} ({oct(member.mode)})"
                        )
                    if member.size < 0 or expanded + member.size > max_expanded:
                        raise ValueError(f"Archive expanded size exceeds limit ({max_expanded} bytes)")

                    target = destination.joinpath(*rel.parts)
                    _ensure_no_symlink_components(destination, rel)
                    if member.isdir():
                        target.mkdir(parents=True, exist_ok=True)
                        os.chmod(target, (member.mode & 0o755) | 0o700)
                        extracted_paths.append(rel)
                        continue

                    target.parent.mkdir(parents=True, exist_ok=True)
                    src = tar.extractfile(member)
                    if src is None:
                        raise ValueError(f"Cannot read archive member: {member.name}")
                    written = 0
                    with src, target.open("wb") as out:
                        while True:
                            chunk = src.read(256 * 1024)
                            if not chunk:
                                break
                            written += len(chunk)
                            expanded += len(chunk)
                            if expanded > max_expanded:
                                raise ValueError(
                                    f"Archive expanded bytes exceed limit ({max_expanded} bytes)"
                                )
                            out.write(chunk)
                    if written != member.size:
                        raise ValueError(
                            f"Truncated archive member {member.name}: {written} != {member.size}"
                        )
                    safe_mode = (member.mode & 0o755) | 0o600
                    os.chmod(target, safe_mode)
                    extracted_paths.append(rel)

    if not extracted_paths:
        raise ValueError("Archive contains no extractable entries")
    return extracted_paths


def default_third_party_notices(version: str) -> str:
    validate_version(version)
    return (
        "# Third-Party Notices\n\n"
        "This package redistributes the `cua-driver` binary from `trycua/cua`.\n\n"
        f"- Project: trycua/cua (cua-driver-rs {version})\n"
        "- Upstream: https://github.com/trycua/cua\n"
        "- License: MIT (see LICENSE in this package)\n"
    )


def locate_upstream_inputs(extracted_root: Path, version: str) -> dict[str, Path | str]:
    """Localiza `CuaDriver.app`, `LICENSE` (obligatorio) y `THIRD_PARTY_NOTICES.md`."""
    candidates: list[Path] = []
    if (extracted_root / LEGACY_HELPER_APP_NAME).exists():
        candidates.append(extracted_root)
    else:
        for entry in sorted(extracted_root.iterdir()):
            if entry.is_dir() and not entry.is_symlink() and entry.name != "__MACOSX" and not entry.name.startswith("."):
                if (entry / LEGACY_HELPER_APP_NAME).exists():
                    candidates.append(entry)

    if len(candidates) != 1:
        raise ValueError(
            f"Expected exactly one directory containing {LEGACY_HELPER_APP_NAME}, found {len(candidates)}"
        )

    source_dir = candidates[0]
    app_dir = source_dir / LEGACY_HELPER_APP_NAME
    if app_dir.is_symlink() or not app_dir.is_dir():
        raise ValueError(f"{LEGACY_HELPER_APP_NAME} must be a regular directory")

    license_path = source_dir / "LICENSE"
    if license_path.is_symlink() or not license_path.is_file() or license_path.stat().st_size == 0:
        raise ValueError("Upstream archive is missing a non-empty MIT LICENSE file")

    notices_path = source_dir / "THIRD_PARTY_NOTICES.md"
    if notices_path.is_file() and not notices_path.is_symlink() and notices_path.stat().st_size > 0:
        notices_text = notices_path.read_text(encoding="utf-8")
    else:
        notices_text = default_third_party_notices(version)

    return {
        "source_dir": source_dir,
        "app_dir": app_dir,
        "license_path": license_path,
        "notices_text": notices_text,
    }


def _contains_forbidden_string(value: object, needle_lower: str) -> bool:
    if isinstance(value, str):
        return needle_lower in value.lower()
    if isinstance(value, list):
        return any(_contains_forbidden_string(item, needle_lower) for item in value)
    if isinstance(value, dict):
        return any(
            _contains_forbidden_string(k, needle_lower)
            or _contains_forbidden_string(v, needle_lower)
            for k, v in value.items()
        )
    return False


def parse_info_plist_bundle_id_strict(plist_xml: str) -> str:
    """Valida XML `Info.plist` con el mismo rigor que `danil-engine/macos_diag.rs`."""
    if not isinstance(plist_xml, str) or not plist_xml.strip():
        raise ValueError("Info.plist XML is empty")
    if len(plist_xml.encode("utf-8")) > MAX_INFO_PLIST_BYTES:
        raise ValueError("Info.plist exceeds maximum allowed bytes")
    if "<!--" in plist_xml or "-->" in plist_xml:
        raise ValueError("Info.plist must not contain XML comments")
    if "<!ENTITY" in plist_xml.upper():
        raise ValueError("Info.plist must not declare XML entities")

    try:
        root = ET.fromstring(plist_xml)
    except ET.ParseError as err:
        raise ValueError(f"Malformed Info.plist XML: {err}") from None

    if root.tag != "plist":
        raise ValueError(f"Unexpected Info.plist root tag: {root.tag}")
    children = list(root)
    if len(children) != 1 or children[0].tag != "dict":
        raise ValueError("Expected a single root <dict> in Info.plist")

    dict_children = list(children[0])
    if len(dict_children) % 2 != 0:
        raise ValueError("Unbalanced <key>/<value> pairs in Info.plist")

    found_bundle_ids: list[str] = []
    for idx in range(0, len(dict_children), 2):
        key_el = dict_children[idx]
        val_el = dict_children[idx + 1]
        if key_el.tag != "key":
            raise ValueError(f"Expected <key> in Info.plist <dict>, got <{key_el.tag}>")
        key_name = (key_el.text or "").strip()
        if key_name == "CFBundleIdentifier":
            if val_el.tag != "string":
                raise ValueError("CFBundleIdentifier must be a <string>")
            candidate = (val_el.text or "").strip()
            if not validate_bundle_id(candidate):
                raise ValueError(f"Invalid CFBundleIdentifier: {candidate!r}")
            found_bundle_ids.append(candidate)

    if len(found_bundle_ids) != 1:
        raise ValueError(f"Expected exactly one CFBundleIdentifier, found {len(found_bundle_ids)}")
    return found_bundle_ids[0]


def build_clean_info_plist(
    upstream_plist_bytes: bytes | None,
    version: str,
    executable_name: str = DEFAULT_EXECUTABLE_NAME,
) -> bytes:
    """Construye un `Info.plist` XML limpio, sin comentarios ni rastros de `com.trycua.driver`."""
    validate_version(version)
    if not EXECUTABLE_NAME_RE.fullmatch(executable_name) or executable_name in {".", ".."}:
        raise ValueError(f"Invalid CFBundleExecutable: {executable_name!r}")

    upstream_data: dict[str, object] = {}
    if upstream_plist_bytes is not None:
        if len(upstream_plist_bytes) > MAX_INFO_PLIST_BYTES:
            raise ValueError("Upstream Info.plist exceeds maximum allowed size")
        loaded = plistlib.loads(upstream_plist_bytes)
        if not isinstance(loaded, dict):
            raise ValueError("Upstream Info.plist root must be a dictionary")
        upstream_data = loaded

    upstream_exec = upstream_data.get("CFBundleExecutable")
    if upstream_exec is not None:
        if not isinstance(upstream_exec, str) or not EXECUTABLE_NAME_RE.fullmatch(upstream_exec):
            raise ValueError(f"Invalid upstream CFBundleExecutable: {upstream_exec!r}")
        if upstream_exec != DEFAULT_EXECUTABLE_NAME:
            raise ValueError(
                f"Unexpected upstream CFBundleExecutable {upstream_exec!r}; "
                f"expected {DEFAULT_EXECUTABLE_NAME!r} for danil-engine compatibility"
            )
        executable_name = upstream_exec

    clean: dict[str, object] = {}
    for key in sorted(BENIGN_UPSTREAM_PLIST_KEYS):
        if key in upstream_data:
            value = upstream_data[key]
            if not any(_contains_forbidden_string(value, forbidden) for forbidden in FORBIDDEN_PLIST_IDENTITIES):
                clean[key] = value

    clean.setdefault("CFBundleInfoDictionaryVersion", "6.0")
    clean.update(
        {
            "CFBundleDisplayName": DANIL_HELPER_DISPLAY_NAME,
            "CFBundleExecutable": executable_name,
            "CFBundleIconFile": DANIL_HELPER_ICON_FILENAME,
            "CFBundleIdentifier": DANIL_HELPER_BUNDLE_ID,
            "CFBundleName": DANIL_HELPER_DISPLAY_NAME,
            "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": version,
            "CFBundleVersion": version,
            "NSAccessibilityUsageDescription": DANIL_ACCESSIBILITY_USAGE_DESCRIPTION,
            "NSScreenCaptureUsageDescription": DANIL_SCREEN_CAPTURE_USAGE_DESCRIPTION,
        }
    )

    xml_bytes = plistlib.dumps(clean, fmt=plistlib.FMT_XML, sort_keys=True)
    xml_text = xml_bytes.decode("utf-8")
    lower_xml = xml_text.lower()
    if any(forbidden in lower_xml for forbidden in FORBIDDEN_PLIST_IDENTITIES):
        raise ValueError("Generated Info.plist still contains legacy identity")
    parsed_id = parse_info_plist_bundle_id_strict(xml_text)
    if parsed_id != DANIL_HELPER_BUNDLE_ID:
        raise ValueError(f"Generated Info.plist bundle ID mismatch: {parsed_id!r}")
    return xml_bytes


def _is_ignored_macos_junk(name: str) -> bool:
    return name == ".DS_Store" or name.startswith("._")


def assemble_helper_bundle(
    upstream_app: Path,
    license_path: Path,
    notices_text: str,
    version: str,
    staging_root: Path,
    *,
    icon_path: Path | None = None,
) -> Path:
    """Ensambla `Danil Computer Use.app` limpio con ícono de Danil, licencias embebidas y raíz del paquete."""
    validate_version(version)
    if staging_root.exists():
        shutil.rmtree(staging_root)
    staging_root.mkdir(parents=True, exist_ok=True)

    upstream_contents = upstream_app / "Contents"
    if upstream_contents.is_symlink() or not upstream_contents.is_dir():
        raise ValueError(f"Upstream bundle lacks Contents directory: {upstream_app}")

    upstream_plist_path = upstream_contents / "Info.plist"
    upstream_plist_bytes = (
        upstream_plist_path.read_bytes() if upstream_plist_path.is_file() and not upstream_plist_path.is_symlink() else None
    )
    clean_plist_bytes = build_clean_info_plist(upstream_plist_bytes, version)

    target_app = staging_root / DANIL_HELPER_APP_NAME
    target_contents = target_app / "Contents"
    target_contents.mkdir(parents=True, exist_ok=True)

    for current, dirnames, filenames in os.walk(upstream_contents):
        current_path = Path(current)
        rel_dir = current_path.relative_to(upstream_contents)

        # Excluir firmas previas (`_CodeSignature`) y archivos ocultos de macOS.
        kept_dirs: list[str] = []
        for dirname in sorted(dirnames):
            src_dir = current_path / dirname
            if src_dir.is_symlink():
                raise ValueError(f"Symlink directory rejected inside upstream bundle: {src_dir.name}")
            if dirname == "_CodeSignature" or _is_ignored_macos_junk(dirname):
                continue
            kept_dirs.append(dirname)
            dst_dir = target_contents / rel_dir / dirname
            dst_dir.mkdir(parents=True, exist_ok=True)
            os.chmod(dst_dir, 0o755)
        dirnames[:] = kept_dirs

        for filename in sorted(filenames):
            src_file = current_path / filename
            if src_file.is_symlink():
                raise ValueError(f"Symlink file rejected inside upstream bundle: {filename}")
            if _is_ignored_macos_junk(filename) or filename == EMBEDDED_PROVISIONPROFILE:
                continue
            if rel_dir == Path(".") and filename in {"Info.plist", "CodeResources"}:
                continue
            info = src_file.lstat()
            if not stat.S_ISREG(info.st_mode):
                raise ValueError(f"Unsupported non-regular file inside upstream bundle: {filename}")
            dst_file = target_contents / rel_dir / filename
            dst_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src_file, dst_file)
            is_exec = bool(info.st_mode & 0o111) or rel_dir == Path("MacOS")
            os.chmod(dst_file, 0o755 if is_exec else 0o644)

    # Escribir Info.plist XML limpio.
    info_plist_dst = target_contents / "Info.plist"
    info_plist_dst.write_bytes(clean_plist_bytes)
    os.chmod(info_plist_dst, 0o644)

    # Verificar ejecutable esperado y fijar permisos `0755`.
    executable_dst = target_contents / "MacOS" / DEFAULT_EXECUTABLE_NAME
    if executable_dst.is_symlink() or not executable_dst.is_file():
        raise ValueError(f"Missing required executable: {DANIL_HELPER_APP_NAME}/Contents/MacOS/{DEFAULT_EXECUTABLE_NAME}")
    os.chmod(executable_dst, 0o755)

    # Copiar ícono de Danil (`Contents/Resources/icon.icns`, modo `0644`).
    resolved_icon = DEFAULT_HELPER_ICON_PATH if icon_path is None else Path(icon_path)
    if resolved_icon.is_symlink() or not resolved_icon.is_file():
        raise ValueError(f"Missing required helper icon file: {resolved_icon}")
    icon_bytes = resolved_icon.read_bytes()
    if not icon_bytes:
        raise ValueError(f"Helper icon file is empty: {resolved_icon}")
    resources_dir = target_contents / "Resources"
    resources_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(resources_dir, 0o755)
    icon_dst = resources_dir / DANIL_HELPER_ICON_FILENAME
    icon_dst.write_bytes(icon_bytes)
    os.chmod(icon_dst, 0o644)

    # Copiar LICENSE y THIRD_PARTY_NOTICES.md dentro del bundle y en la raíz del paquete.
    licenses_dir = resources_dir / "THIRD_PARTY_LICENSES"
    licenses_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(licenses_dir, 0o755)

    license_bytes = license_path.read_bytes()
    if not license_bytes.strip():
        raise ValueError("LICENSE file is empty")
    notices_bytes = notices_text.encode("utf-8")
    if not notices_bytes.strip():
        raise ValueError("THIRD_PARTY_NOTICES.md content is empty")

    for dest_dir in (licenses_dir, staging_root):
        lic_out = dest_dir / "LICENSE"
        not_out = dest_dir / "THIRD_PARTY_NOTICES.md"
        lic_out.write_bytes(license_bytes)
        not_out.write_bytes(notices_bytes)
        os.chmod(lic_out, 0o644)
        os.chmod(not_out, 0o644)

    validate_bundle_tree(target_app)
    return target_app


def validate_bundle_tree(app_bundle: Path) -> None:
    """Comprueba invariantes estructurales del bundle: 0 symlinks, 0 `._*`, plist y ejecutable."""
    if app_bundle.is_symlink() or not app_bundle.is_dir():
        raise ValueError(f"Bundle is not a regular directory: {app_bundle}")

    for current, dirnames, filenames in os.walk(app_bundle):
        current_path = Path(current)
        for name in dirnames + filenames:
            entry = current_path / name
            if entry.is_symlink():
                raise ValueError(f"Bundle contains forbidden symlink: {entry.relative_to(app_bundle)}")
            if _is_ignored_macos_junk(name):
                raise ValueError(f"Bundle contains forbidden macOS metadata file: {entry.relative_to(app_bundle)}")
            if name == EMBEDDED_PROVISIONPROFILE:
                raise ValueError(f"Bundle contains forbidden {EMBEDDED_PROVISIONPROFILE}: {entry.relative_to(app_bundle)}")
            mode = entry.lstat().st_mode
            if not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                raise ValueError(f"Bundle contains non-regular entry: {entry.relative_to(app_bundle)}")

    if list(app_bundle.rglob(EMBEDDED_PROVISIONPROFILE)):
        raise ValueError(f"Bundle contains forbidden {EMBEDDED_PROVISIONPROFILE}")

    plist_path = app_bundle / "Contents" / "Info.plist"
    if not plist_path.is_file():
        raise ValueError("Bundle lacks Contents/Info.plist")
    plist_text = plist_path.read_text(encoding="utf-8")
    lower_plist = plist_text.lower()
    if any(forbidden in lower_plist for forbidden in FORBIDDEN_PLIST_IDENTITIES):
        raise ValueError("Bundle Info.plist contains legacy identity reference")
    bundle_id = parse_info_plist_bundle_id_strict(plist_text)
    if bundle_id != DANIL_HELPER_BUNDLE_ID:
        raise ValueError(f"Bundle CFBundleIdentifier mismatch: {bundle_id!r}")
    plist_obj = plistlib.loads(plist_text.encode("utf-8"))
    if plist_obj.get("CFBundleName") != DANIL_HELPER_DISPLAY_NAME:
        raise ValueError(f"Unexpected CFBundleName: {plist_obj.get('CFBundleName')!r}")
    if plist_obj.get("CFBundleDisplayName") != DANIL_HELPER_DISPLAY_NAME:
        raise ValueError(f"Unexpected CFBundleDisplayName: {plist_obj.get('CFBundleDisplayName')!r}")
    if plist_obj.get("CFBundleExecutable") != DEFAULT_EXECUTABLE_NAME:
        raise ValueError(f"Unexpected CFBundleExecutable: {plist_obj.get('CFBundleExecutable')!r}")
    if plist_obj.get("CFBundleIconFile") != DANIL_HELPER_ICON_FILENAME:
        raise ValueError(f"Unexpected CFBundleIconFile: {plist_obj.get('CFBundleIconFile')!r}")
    for usage_key in ("NSScreenCaptureUsageDescription", "NSAccessibilityUsageDescription"):
        usage_val = plist_obj.get(usage_key)
        if (
            not isinstance(usage_val, str)
            or not usage_val.strip()
            or DANIL_HELPER_DISPLAY_NAME not in usage_val
            or any(forbidden in usage_val.lower() for forbidden in FORBIDDEN_PLIST_IDENTITIES)
        ):
            raise ValueError(f"Invalid or legacy {usage_key} in Info.plist")

    executable = app_bundle / "Contents" / "MacOS" / DEFAULT_EXECUTABLE_NAME
    if not executable.is_file() or executable.is_symlink():
        raise ValueError("Bundle lacks Contents/MacOS/cua-driver")
    if (executable.lstat().st_mode & 0o111) == 0:
        raise ValueError("Bundle executable lacks execute permission")

    icon_file = app_bundle / "Contents" / "Resources" / DANIL_HELPER_ICON_FILENAME
    if icon_file.is_symlink() or not icon_file.is_file() or icon_file.stat().st_size == 0:
        raise ValueError(f"Bundle lacks non-empty Contents/Resources/{DANIL_HELPER_ICON_FILENAME}")

    for req_file in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        embedded = app_bundle / "Contents" / "Resources" / "THIRD_PARTY_LICENSES" / req_file
        if not embedded.is_file() or embedded.stat().st_size == 0:
            raise ValueError(f"Bundle lacks embedded third-party file: {req_file}")


def is_macho_file(path: Path) -> bool:
    if path.is_symlink() or not path.is_file():
        return False
    with path.open("rb") as stream:
        magic = stream.read(4)
    return magic in MACHO_MAGICS


def find_macho_binaries(bundle_root: Path, *, runner=execute) -> list[Path]:
    """Detecta todos los Mach-O del bundle mediante magic bytes + `/usr/bin/file -b`."""
    found: list[Path] = []
    for path in sorted(bundle_root.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Unexpected symlink while scanning Mach-O binaries: {path.name}")
        if not is_macho_file(path):
            continue
        stdout, stderr = runner(["/usr/bin/file", "-b", path], "inspect Mach-O")
        desc = stdout + stderr
        if "Mach-O" in desc and any(
            token in desc for token in ("executable", "shared library", "bundle", "universal binary")
        ):
            found.append(path)
    return found


def parse_lipo_archs(output: str) -> list[str]:
    archs = [token.strip() for token in output.split() if token.strip()]
    if not archs:
        raise ValueError("Empty architecture output from lipo -archs")
    return archs


def validate_arm64_only_archs(archs: list[str], label: str = "binary") -> None:
    if archs != ["arm64"]:
        raise ValueError(f"Expected arm64-only Mach-O for {label}, got: {' '.join(archs)}")


def remove_existing_code_signatures(app_bundle: Path) -> None:
    for sig_dir in sorted(app_bundle.rglob("_CodeSignature"), reverse=True):
        if sig_dir.is_dir() and not sig_dir.is_symlink():
            shutil.rmtree(sig_dir)
    for profile in sorted(app_bundle.rglob(EMBEDDED_PROVISIONPROFILE), reverse=True):
        if profile.is_symlink() or profile.is_file():
            profile.unlink()
    code_resources = app_bundle / "Contents" / "CodeResources"
    if code_resources.is_symlink() or code_resources.is_file():
        code_resources.unlink()


def thin_bundle_to_arm64(app_bundle: Path, *, runner=execute) -> list[Path]:
    """Adelgaza cada binario/librería Mach-O del bundle a `arm64`-only y valida con `lipo -archs`."""
    remove_existing_code_signatures(app_bundle)
    machos = find_macho_binaries(app_bundle, runner=runner)
    if not machos:
        raise ValueError("No Mach-O binaries found inside bundle")
    main_exec = (app_bundle / "Contents" / "MacOS" / DEFAULT_EXECUTABLE_NAME).resolve()
    if main_exec not in {m.resolve() for m in machos}:
        raise ValueError(
            f"Main helper executable was not detected as a Mach-O binary: {DEFAULT_EXECUTABLE_NAME}"
        )

    for binary in machos:
        stdout, _ = runner(["/usr/bin/lipo", "-archs", binary], "inspect Mach-O architectures")
        archs = parse_lipo_archs(stdout)
        if archs == ["arm64"]:
            continue
        if "arm64" not in archs:
            raise ValueError(
                f"Mach-O binary lacks arm64 slice ({binary.name}): {' '.join(archs)}"
            )
        original_mode = stat.S_IMODE(binary.lstat().st_mode)
        fd, tmp_name = tempfile.mkstemp(prefix=".lipo-thin-", dir=binary.parent)
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            runner(
                ["/usr/bin/lipo", "-thin", "arm64", binary, "-output", tmp_path],
                "thin Mach-O to arm64",
            )
            os.chmod(tmp_path, 0o755 if (original_mode & 0o111) else 0o644)
            os.replace(tmp_path, binary)
        finally:
            tmp_path.unlink(missing_ok=True)

    # Re-verificar todos los Mach-O tras adelgazar.
    for binary in machos:
        stdout, _ = runner(["/usr/bin/lipo", "-archs", binary], "verify arm64-only Mach-O")
        validate_arm64_only_archs(parse_lipo_archs(stdout), binary.relative_to(app_bundle).as_posix())
    return machos


def build_codesign_requirement(team_id: str) -> str:
    """Requisito designado (`codesign --verify -R`) idéntico al de `danil-engine` E1."""
    validated_team = validate_apple_team_id(team_id)
    return (
        f'anchor apple generic and identifier "{DANIL_HELPER_BUNDLE_ID}" '
        f"and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ "
        f"and certificate leaf[field.1.2.840.113635.100.6.1.13] "
        f'and certificate leaf[subject.OU] = "{validated_team}"'
    )


def codesign_verify_requirement_arg(team_id: str) -> str:
    """Argumento `-R` con prefijo `=` requerido por macOS `codesign --verify` para expresiones inline."""
    return f"={build_codesign_requirement(team_id)}"


def parse_codesign_dv(output: str) -> dict[str, object]:
    """Parsea la salida de `/usr/bin/codesign -dv --verbose=4 <app>`."""
    info: dict[str, object] = {
        "unsigned": False,
        "identifier": None,
        "authorities": [],
        "team_id": None,
        "timestamp": None,
        "adhoc": False,
        "hardened_runtime": False,
    }
    if "code object is not signed at all" in output:
        info["unsigned"] = True
        return info

    authorities: list[str] = []
    for raw_line in output.splitlines():
        line = raw_line.strip()
        if line.startswith("Identifier="):
            val = line.removeprefix("Identifier=").strip()
            if val and info["identifier"] is None:
                info["identifier"] = val
        elif line.startswith("Authority="):
            val = line.removeprefix("Authority=").strip()
            if val:
                authorities.append(val)
        elif line.startswith("TeamIdentifier="):
            val = line.removeprefix("TeamIdentifier=").strip()
            if val and val != "not set" and info["team_id"] is None:
                info["team_id"] = val
        elif line.startswith("Timestamp="):
            val = line.removeprefix("Timestamp=").strip()
            if info["timestamp"] is None:
                info["timestamp"] = val
        elif line.startswith("Signature="):
            val = line.removeprefix("Signature=").strip()
            if val.lower() == "adhoc":
                info["adhoc"] = True
        elif line.startswith("CodeDirectory "):
            idx = line.find("flags=")
            if idx != -1:
                token = line[idx + len("flags=") :].split(maxsplit=1)[0]
                open_paren = token.find("(")
                close_paren = token.find(")")
                if 0 <= open_paren < close_paren:
                    flags = [f.strip() for f in token[open_paren + 1 : close_paren].split(",")]
                    if "runtime" in flags:
                        info["hardened_runtime"] = True
                    if "adhoc" in flags:
                        info["adhoc"] = True

    info["authorities"] = authorities
    return info


def validate_codesign_dv(
    output: str,
    expected_team_id: str,
    expected_identifier: str = DANIL_HELPER_BUNDLE_ID,
) -> dict[str, object]:
    """Valida firma Developer ID de Danil, Team ID, Timestamp seguro, Hardened Runtime e Identifier."""
    validated_team = validate_apple_team_id(expected_team_id)
    parsed = parse_codesign_dv(output)
    if parsed["unsigned"]:
        raise ValueError("Bundle is unsigned")
    if parsed["adhoc"]:
        raise ValueError("Ad-hoc signature rejected")
    if parsed["identifier"] != expected_identifier:
        raise ValueError(
            f"CodeDirectory identifier mismatch: expected {expected_identifier!r}, got {parsed['identifier']!r}"
        )
    authorities = parsed["authorities"]
    if not isinstance(authorities, list) or not authorities:
        raise ValueError("Missing Authority in codesign output")
    leaf_authority = authorities[0]
    if not isinstance(leaf_authority, str) or not leaf_authority.startswith(DANIL_SIGNING_AUTHORITY_PREFIX):
        raise ValueError(f"Untrusted signing authority: {leaf_authority!r}")
    if parsed["team_id"] != validated_team:
        raise ValueError(
            f"TeamIdentifier mismatch: expected {validated_team!r}, got {parsed['team_id']!r}"
        )
    timestamp = parsed["timestamp"]
    if not isinstance(timestamp, str) or not timestamp or timestamp.lower() == "none":
        raise ValueError("Secure timestamp is missing (Timestamp=none or absent)")
    if not parsed["hardened_runtime"]:
        raise ValueError("Hardened runtime flag is missing from CodeDirectory")
    return parsed


def validate_entitlements_xml(entitlements_xml: str) -> None:
    """Valida entitlements XML (`codesign -d --entitlements - --xml`) con allowlist cerrada vacía."""
    if not isinstance(entitlements_xml, str):
        raise ValueError("Entitlements payload must be text")
    if not entitlements_xml.strip():
        return
    if "<!--" in entitlements_xml or "-->" in entitlements_xml:
        # Rechazar comentarios malformados o no cerrados; tampoco esperamos comentarios en entitlements.
        raise ValueError("Malformed or unexpected XML comment in entitlements plist")
    if "<!ENTITY" in entitlements_xml.upper():
        raise ValueError("XML entity declarations are forbidden in entitlements plist")

    try:
        root = ET.fromstring(entitlements_xml)
    except ET.ParseError as err:
        raise ValueError(f"Malformed entitlements XML: {err}") from None

    if root.tag == "plist":
        children = list(root)
        if len(children) != 1 or children[0].tag != "dict":
            raise ValueError("Expected single <dict> inside <plist> entitlements")
        dict_el = children[0]
    elif root.tag == "dict":
        dict_el = root
    else:
        raise ValueError(f"Unexpected entitlements root element: <{root.tag}>")

    items = list(dict_el)
    if len(items) % 2 != 0:
        raise ValueError("Unbalanced <key>/<value> entries in entitlements <dict>")

    disallowed: list[str] = []
    for idx in range(0, len(items), 2):
        key_el = items[idx]
        val_el = items[idx + 1]
        if key_el.tag != "key":
            raise ValueError(f"Expected <key> in entitlements <dict>, got <{key_el.tag}>")
        key_name = (key_el.text or "").strip()
        if not key_name:
            raise ValueError("Empty entitlement key in plist")
        if val_el.tag == "false" and len(val_el) == 0 and not (val_el.text or "").strip():
            continue
        if key_name in FORBIDDEN_ENTITLEMENTS or key_name not in ALLOWED_HELPER_ENTITLEMENTS:
            if key_name not in disallowed:
                disallowed.append(key_name)

    if disallowed:
        raise ValueError(f"Disallowed helper entitlements present: {', '.join(disallowed)}")


def resolve_signing_identity(
    keychain: Path,
    configured: str,
    team_id: str,
    *,
    runner=execute,
) -> str:
    validated_team = validate_apple_team_id(team_id)
    configured = configured.strip()
    if not configured:
        raise ValueError("Configured signing identity must be non-empty")
    stdout, stderr = runner(
        ["/usr/bin/security", "find-identity", "-v", "-p", "codesigning", keychain],
        "resolve imported signing identity",
    )
    listing = stdout + stderr
    candidates: list[str] = []
    for fingerprint, name in re.findall(r'\d+\)\s+([0-9A-Fa-f]{40})\s+"([^"]+)"', listing):
        if (
            name.startswith(DANIL_SIGNING_AUTHORITY_PREFIX)
            and name.endswith(f"({validated_team})")
            and (configured in name or configured.lower() == fingerprint.lower())
        ):
            candidates.append(fingerprint)
    if len(candidates) != 1:
        raise ValueError(
            "Expected exactly one valid Danil Developer ID identity matching configured identity and team"
        )
    return candidates[0]


@contextlib.contextmanager
def temporary_signing_keychain(
    cert_b64: str,
    cert_password: str,
    configured_identity: str,
    team_id: str,
    *,
    runner=execute,
):
    """Importa el certificado Developer ID en un keychain efímero (`umask 077`) y lo destruye al salir."""
    validated_team = validate_apple_team_id(team_id)
    if not cert_b64 or not cert_password or not configured_identity:
        raise ValueError("Apple signing certificate, password and identity are required")

    old_umask = os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(prefix="danil-signing-keychain-") as temporary:
            root = Path(temporary)
            keychain = root / "helper-signing.keychain-db"
            certificate = root / "certificate.p12"
            kc_password = secrets.token_hex(32)
            cert_bytes = base64.b64decode("".join(cert_b64.split()), validate=True)
            certificate.write_bytes(cert_bytes)
            os.chmod(certificate, 0o600)

            stdout, stderr = runner(
                ["/usr/bin/security", "list-keychains", "-d", "user"],
                "read signing keychain search list",
            )
            previous = re.findall(r'"([^"]+)"', stdout + stderr)
            created = False
            try:
                runner(
                    ["/usr/bin/security", "create-keychain", "-p", kc_password, keychain],
                    "create temporary signing keychain",
                )
                created = True
                runner(
                    ["/usr/bin/security", "set-keychain-settings", "-lut", "21600", keychain],
                    "configure temporary signing keychain",
                )
                runner(
                    ["/usr/bin/security", "unlock-keychain", "-p", kc_password, keychain],
                    "unlock temporary signing keychain",
                )
                cert_format = "pemseq" if cert_bytes.lstrip().startswith(b"-----BEGIN ") else "pkcs12"
                try:
                    runner(
                        [
                            "/usr/bin/security",
                            "import",
                            certificate,
                            "-f",
                            cert_format,
                            "-t",
                            "agg",
                            "-k",
                            keychain,
                            "-P",
                            cert_password,
                            "-T",
                            "/usr/bin/codesign",
                        ],
                        "import signing certificate",
                    )
                finally:
                    certificate.unlink(missing_ok=True)
                runner(
                    [
                        "/usr/bin/security",
                        "set-key-partition-list",
                        "-S",
                        "apple-tool:,apple:,codesign:",
                        "-s",
                        "-k",
                        kc_password,
                        keychain,
                    ],
                    "authorize codesign keychain partition",
                )
                runner(
                    ["/usr/bin/security", "list-keychains", "-d", "user", "-s", *previous, keychain],
                    "register temporary signing keychain",
                )
                fingerprint = resolve_signing_identity(
                    keychain, configured_identity, validated_team, runner=runner
                )
                yield keychain, fingerprint
            finally:
                if created:
                    try:
                        runner(
                            ["/usr/bin/security", "list-keychains", "-d", "user", "-s", *previous],
                            "restore signing keychain search list",
                        )
                    finally:
                        runner(
                            ["/usr/bin/security", "delete-keychain", keychain],
                            "delete temporary signing keychain",
                        )
    finally:
        os.umask(old_umask)


def _codesign_with_retries(command: list[str | os.PathLike[str]], label: str, *, runner=execute) -> None:
    for attempt in range(3):
        try:
            runner(command, label, timeout=180)
            return
        except RuntimeError:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def sign_helper_bundle(
    app_bundle: Path,
    keychain: Path,
    identity: str,
    machos: list[Path],
    *,
    runner=execute,
) -> None:
    """Firma Mach-O internos de dentro hacia fuera y luego el bundle con Hardened Runtime sin entitlements."""
    main_exec = (app_bundle / "Contents" / "MacOS" / DEFAULT_EXECUTABLE_NAME).resolve()
    inner_machos = sorted(
        [m for m in machos if m.resolve() != main_exec],
        key=lambda p: (-len(p.parts), p.as_posix()),
    )
    for inner in inner_machos:
        _codesign_with_retries(
            [
                "/usr/bin/codesign",
                "--force",
                "--sign",
                identity,
                "--timestamp",
                "--options",
                "runtime",
                "--keychain",
                keychain,
                inner,
            ],
            f"sign inner Mach-O ({inner.name})",
            runner=runner,
        )

    _codesign_with_retries(
        [
            "/usr/bin/codesign",
            "--force",
            "--sign",
            identity,
            "--timestamp",
            "--options",
            "runtime",
            "--keychain",
            keychain,
            "--identifier",
            DANIL_HELPER_BUNDLE_ID,
            app_bundle,
        ],
        "sign Danil Computer Use.app",
        runner=runner,
    )


def verify_signed_bundle(app_bundle: Path, team_id: str, *, runner=execute) -> dict[str, object]:
    """Verifica firma profunda, Designated Requirement `-R`, `-dv`, entitlements vacíos y `arm64`-only."""
    validated_team = validate_apple_team_id(team_id)
    if list(app_bundle.rglob(EMBEDDED_PROVISIONPROFILE)):
        raise ValueError(f"Signed bundle contains forbidden {EMBEDDED_PROVISIONPROFILE}")
    runner(
        ["/usr/bin/codesign", "--verify", "--deep", "--strict", "--verbose=2", app_bundle],
        "verify codesign deep strict",
    )
    requirement_arg = codesign_verify_requirement_arg(validated_team)
    runner(
        ["/usr/bin/codesign", "--verify", "--deep", "--strict", "-R", requirement_arg, app_bundle],
        "verify codesign designated requirement",
    )
    dv_stdout, dv_stderr = runner(
        ["/usr/bin/codesign", "-dv", "--verbose=4", app_bundle],
        "inspect codesign metadata",
    )
    parsed_dv = validate_codesign_dv(dv_stdout + dv_stderr, validated_team)

    ent_stdout, _ = runner(
        ["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", app_bundle],
        "inspect codesign entitlements",
    )
    validate_entitlements_xml(ent_stdout)

    machos = find_macho_binaries(app_bundle, runner=runner)
    if not machos:
        raise ValueError("No Mach-O binaries found during signature verification")
    main_exec = (app_bundle / "Contents" / "MacOS" / DEFAULT_EXECUTABLE_NAME).resolve()
    if main_exec not in {m.resolve() for m in machos}:
        raise ValueError(
            f"Main helper executable was not detected as a Mach-O binary: {DEFAULT_EXECUTABLE_NAME}"
        )
    for binary in machos:
        lipo_stdout, _ = runner(["/usr/bin/lipo", "-archs", binary], "verify arm64-only slice")
        validate_arm64_only_archs(parse_lipo_archs(lipo_stdout), binary.relative_to(app_bundle).as_posix())
        if binary.resolve() != main_exec:
            inner_ent_stdout, _ = runner(
                ["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", binary],
                f"inspect inner Mach-O entitlements ({binary.name})",
            )
            validate_entitlements_xml(inner_ent_stdout)

    return parsed_dv


def notarize_and_staple_bundle(
    app_bundle: Path,
    team_id: str,
    api_key_path: str,
    api_key_id: str,
    api_issuer: str,
    *,
    runner=execute,
) -> None:
    """Notariza con `notarytool`, grapa ticket con `stapler`, evalúa `spctl` y re-verifica `codesign`."""
    if not api_key_path or not Path(api_key_path).is_file():
        raise ValueError("APPLE_API_KEY_PATH must point to an existing .p8 file")
    if not api_key_id or not api_issuer:
        raise ValueError("APPLE_API_KEY and APPLE_API_ISSUER are required for notarization")

    with tempfile.TemporaryDirectory(prefix="danil-notarize-") as temp_dir:
        submission_zip = Path(temp_dir) / "Danil-Computer-Use.zip"
        runner(
            ["/usr/bin/ditto", "-c", "-k", "--keepParent", app_bundle, submission_zip],
            "zip bundle for notarization",
            timeout=180,
        )
        submit_stdout, _ = runner(
            [
                "/usr/bin/xcrun",
                "notarytool",
                "submit",
                submission_zip,
                "--key",
                api_key_path,
                "--key-id",
                api_key_id,
                "--issuer",
                api_issuer,
                "--wait",
                "--output-format",
                "json",
            ],
            "notarize Danil Computer Use.app",
            timeout=1800,
        )
        try:
            payload = json.loads(submit_stdout)
        except json.JSONDecodeError as err:
            raise RuntimeError(f"Malformed JSON output from notarytool submit: {err}") from None
        if not isinstance(payload, dict) or payload.get("status") != "Accepted":
            status = payload.get("status") if isinstance(payload, dict) else None
            sub_id = payload.get("id") if isinstance(payload, dict) else None
            raise RuntimeError(
                f"Apple notarization not accepted (status={status!r}, id={sub_id!r})"
            )

    runner(["/usr/bin/xcrun", "stapler", "staple", app_bundle], "staple notarization ticket", timeout=120)
    runner(["/usr/bin/xcrun", "stapler", "validate", app_bundle], "validate stapled ticket", timeout=120)
    spctl_stdout, spctl_stderr = runner(
        ["/usr/sbin/spctl", "--assess", "--type", "exec", "--verbose=4", app_bundle],
        "assess bundle with Gatekeeper (spctl)",
        timeout=120,
    )
    spctl_output = spctl_stdout + spctl_stderr
    if "source=Notarized Developer ID" not in spctl_output:
        raise RuntimeError(
            "Gatekeeper spctl assessment did not report source=Notarized Developer ID"
        )
    verify_signed_bundle(app_bundle, team_id, runner=runner)


def create_deterministic_tar_gz(
    staged_root: Path,
    top_dir_name: str,
    output_tar_gz: Path,
) -> Path:
    """Crea un `.tar.gz` bit-a-bit determinista compatible con `danil-engine` E1."""
    validate_archive_rel_path(top_dir_name)
    if "/" in top_dir_name:
        raise ValueError(f"top_dir_name must be a single directory name: {top_dir_name!r}")

    entries: list[tuple[str, Path, bool, int]] = []
    for current, dirnames, filenames in os.walk(staged_root):
        current_path = Path(current)
        dirnames.sort()
        filenames.sort()
        for name in dirnames:
            path = current_path / name
            if path.is_symlink():
                raise ValueError(f"Refusing to package symlink directory: {path}")
            if _is_ignored_macos_junk(name):
                raise ValueError(f"Refusing to package macOS metadata directory: {name}")
            rel = path.relative_to(staged_root).as_posix()
            validate_archive_rel_path(rel)
            entries.append((f"{top_dir_name}/{rel}", path, True, 0o755))
        for name in filenames:
            path = current_path / name
            if path.is_symlink():
                raise ValueError(f"Refusing to package symlink file: {path}")
            if _is_ignored_macos_junk(name):
                raise ValueError(f"Refusing to package macOS metadata file: {name}")
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode):
                raise ValueError(f"Refusing to package non-regular file: {path}")
            rel = path.relative_to(staged_root).as_posix()
            validate_archive_rel_path(rel)
            mode = 0o755 if (info.st_mode & 0o111) else 0o644
            entries.append((f"{top_dir_name}/{rel}", path, False, mode))

    entries.sort(key=lambda row: row[0].encode("utf-8"))
    output_tar_gz.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".package-", dir=output_tar_gz.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as raw_out:
            with gzip.GzipFile(filename="", mode="wb", fileobj=raw_out, mtime=0, compresslevel=9) as gz_out:
                with tarfile.open(fileobj=gz_out, mode="w", format=tarfile.GNU_FORMAT) as tar:
                    root_info = tarfile.TarInfo(name=top_dir_name)
                    root_info.type = tarfile.DIRTYPE
                    root_info.mode = 0o755
                    root_info.uid = 0
                    root_info.gid = 0
                    root_info.uname = ""
                    root_info.gname = ""
                    root_info.mtime = 0
                    tar.addfile(root_info)

                    for arcname, disk_path, is_dir, mode in entries:
                        tinfo = tarfile.TarInfo(name=arcname)
                        tinfo.uid = 0
                        tinfo.gid = 0
                        tinfo.uname = ""
                        tinfo.gname = ""
                        tinfo.mtime = 0
                        tinfo.mode = mode
                        if is_dir:
                            tinfo.type = tarfile.DIRTYPE
                            tar.addfile(tinfo)
                        else:
                            tinfo.type = tarfile.REGTYPE
                            tinfo.size = disk_path.stat().st_size
                            with disk_path.open("rb") as inp:
                                tar.addfile(tinfo, inp)
        os.replace(tmp_path, output_tar_gz)
        return output_tar_gz
    finally:
        tmp_path.unlink(missing_ok=True)


def verify_packaged_tar_gz(archive_path: Path, version: str) -> dict[str, object]:
    """Auto-verifica el `.tar.gz` generado simulando `extract_archive_safe` + `prepare_extracted_with_keep`."""
    validate_version(version)
    expected_top = f"{DANIL_HELPER_ARCHIVE_PREFIX}-{version}-darwin-arm64"
    entry_names: list[str] = []

    with tarfile.open(archive_path, "r:gz") as tar:
        for member in tar.getmembers():
            rel = validate_archive_rel_path(member.name)
            if rel.parts[0] != expected_top:
                raise ValueError(
                    f"Archive entry outside expected top directory {expected_top!r}: {member.name}"
                )
            if any(_is_ignored_macos_junk(part) for part in rel.parts):
                raise ValueError(f"Archive contains forbidden macOS metadata entry: {member.name}")
            if EMBEDDED_PROVISIONPROFILE in rel.parts:
                raise ValueError(f"Archive contains forbidden {EMBEDDED_PROVISIONPROFILE}: {member.name}")
            if member.issym() or member.islnk() or not (member.isfile() or member.isdir()):
                raise ValueError(f"Archive contains disallowed member type: {member.name}")
            if member.mode & 0o6000:
                raise ValueError(f"Archive member has setuid/setgid bits: {member.name}")
            if member.mode & 0o022:
                raise ValueError(f"Archive member is group/world writable: {member.name} ({oct(member.mode)})")
            if member.mode not in {0o755, 0o644}:
                raise ValueError(f"Non-deterministic mode on {member.name}: {oct(member.mode)}")
            if member.uid != 0 or member.gid != 0 or member.mtime != 0 or member.uname != "" or member.gname != "":
                raise ValueError(f"Non-deterministic tar header metadata on {member.name}")
            entry_names.append(rel.as_posix())

    expected_icon_entry = (
        f"{expected_top}/{DANIL_HELPER_APP_NAME}/Contents/Resources/{DANIL_HELPER_ICON_FILENAME}"
    )
    if expected_icon_entry not in entry_names:
        raise ValueError(f"Archive lacks required icon entry: {expected_icon_entry}")

    with tempfile.TemporaryDirectory(prefix="danil-verify-package-") as temp_dir:
        temp_root = Path(temp_dir)
        unpacked = temp_root / "unpacked"
        final_dest = temp_root / "dest"
        final_dest.mkdir()
        extract_tar_gz_safe(archive_path, unpacked)

        # Simula `danil-engine` E1 `prepare_extracted_with_keep(..., MACOS_KEEP)`.
        subdirs = sorted(
            p for p in unpacked.iterdir() if p.is_dir() and not p.is_symlink() and p.name != "__MACOSX" and not p.name.startswith(".")
        )
        source = next((d for d in subdirs if any((d / k).exists() for k in MACOS_KEEP)), None)
        if source is None or source.name != expected_top:
            raise ValueError(f"prepare_extracted would not locate {expected_top}")
        for name in MACOS_KEEP:
            candidate = source / name
            if candidate.exists():
                candidate.rename(final_dest / name)

        validate_bundle_tree(final_dest / DANIL_HELPER_APP_NAME)
        for root_file in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
            fp = final_dest / root_file
            if not fp.is_file() or fp.stat().st_size == 0:
                raise ValueError(f"Prepared root missing required file: {root_file}")

    return {
        "entries": len(entry_names),
        "top_dir": expected_top,
    }


def write_release_outputs(
    output_dir: Path,
    version: str,
    archive_path: Path,
    *,
    signed: bool,
    notarized: bool,
    archs: list[str],
) -> dict[str, object]:
    """Emite `SHA256SUMS.txt` y `build-receipt.json` junto al tarball."""
    archive_sha256 = sha256_file(archive_path)
    archive_name = archive_path.name
    sums_path = output_dir / "SHA256SUMS.txt"
    sums_path.write_text(f"{archive_sha256}  {archive_name}\n", encoding="utf-8")

    receipt: dict[str, object] = {
        "schema": 1,
        "version": version,
        "archive": archive_name,
        "size_bytes": archive_path.stat().st_size,
        "sha256": archive_sha256,
        "bundle_name": DANIL_HELPER_APP_NAME,
        "bundle_id": DANIL_HELPER_BUNDLE_ID,
        "executable": f"Contents/MacOS/{DEFAULT_EXECUTABLE_NAME}",
        "archs": archs,
        "signed": signed,
        "notarized": notarized,
    }
    receipt_path = output_dir / "build-receipt.json"
    receipt_path.write_text(json.dumps(receipt, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    return receipt


def build_screen_helper(
    *,
    version: str,
    output_dir: Path,
    upstream_archive: Path | None = None,
    icon_path: Path | None = None,
    allow_unpinned_upstream_for_tests: bool = False,
    skip_signing: bool = False,
    skip_notarization: bool = False,
) -> dict[str, object]:
    """Orquesta descarga/verificación, extracción segura, ensamblado, firma, notarización y empaquetado."""
    pin = resolve_upstream_pin(version)
    if allow_unpinned_upstream_for_tests and not skip_signing:
        raise ValueError("--allow-unpinned-upstream-for-tests requires --skip-signing")
    if not skip_signing and platform.system() != "Darwin":
        raise ValueError("Thinning, Developer ID signing and notarization require macOS (Darwin)")

    output_dir = output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    top_dir_name = f"{DANIL_HELPER_ARCHIVE_PREFIX}-{version}-darwin-arm64"
    archive_path = output_dir / f"{top_dir_name}.tar.gz"

    with tempfile.TemporaryDirectory(prefix="danil-computer-use-build-") as work_dir_str:
        work_dir = Path(work_dir_str)
        if upstream_archive is not None:
            archive_input = upstream_archive.resolve()
            if not archive_input.is_file():
                raise ValueError(f"Upstream archive not found: {archive_input}")
            if not allow_unpinned_upstream_for_tests:
                verify_sha256(archive_input, pin["sha256"], label=archive_input.name)
        else:
            archive_input = work_dir / f"cua-driver-rs-{version}-darwin-universal.tar.gz"
            download_verified_upstream(pin["url"], pin["sha256"], archive_input)

        extracted_dir = work_dir / "extracted"
        extract_tar_gz_safe(archive_input, extracted_dir)
        inputs = locate_upstream_inputs(extracted_dir, version)

        staged_dir = work_dir / "staged"
        app_bundle = assemble_helper_bundle(
            upstream_app=inputs["app_dir"],  # type: ignore[arg-type]
            license_path=inputs["license_path"],  # type: ignore[arg-type]
            notices_text=inputs["notices_text"],  # type: ignore[arg-type]
            version=version,
            staging_root=staged_dir,
            icon_path=icon_path,
        )

        signed = False
        notarized = False
        archs: list[str] = []

        if not skip_signing:
            team_id = validate_apple_team_id(os.environ.get("APPLE_TEAM_ID", ""))
            signing_identity = os.environ.get("APPLE_SIGNING_IDENTITY", "")
            cert_b64 = os.environ.get("APPLE_CERTIFICATE", "")
            cert_password = os.environ.get("APPLE_CERTIFICATE_PASSWORD", "")

            machos = thin_bundle_to_arm64(app_bundle)
            with temporary_signing_keychain(cert_b64, cert_password, signing_identity, team_id) as (
                keychain,
                fingerprint,
            ):
                sign_helper_bundle(app_bundle, keychain, fingerprint, machos)
            verify_signed_bundle(app_bundle, team_id)
            archs = ["arm64"]
            signed = True

            if not skip_notarization:
                notarize_and_staple_bundle(
                    app_bundle,
                    team_id=team_id,
                    api_key_path=os.environ.get("APPLE_API_KEY_PATH", ""),
                    api_key_id=os.environ.get("APPLE_API_KEY", ""),
                    api_issuer=os.environ.get("APPLE_API_ISSUER", ""),
                )
                notarized = True

        create_deterministic_tar_gz(staged_dir, top_dir_name, archive_path)
        verify_packaged_tar_gz(archive_path, version)

    return write_release_outputs(
        output_dir,
        version,
        archive_path,
        signed=signed,
        notarized=notarized,
        archs=archs,
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--version",
        default="0.32.0",
        help="Pinned cua-driver version to build (default: 0.32.0)",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        required=True,
        help="Output directory for .tar.gz, SHA256SUMS.txt and build-receipt.json",
    )
    parser.add_argument(
        "--upstream-archive",
        type=Path,
        default=None,
        help="Optional local upstream .tar.gz (verified against UPSTREAM_PINS SHA-256)",
    )
    parser.add_argument(
        "--icon",
        type=Path,
        default=None,
        help="Optional path to icon.icns (defaults to apps/desktop/src-tauri/icons/icon.icns)",
    )
    parser.add_argument(
        "--skip-signing",
        action="store_true",
        help="Skip macOS thinning, signing and notarization (packaging tests only)",
    )
    parser.add_argument(
        "--skip-notarization",
        action="store_true",
        help="Sign and verify on macOS without Apple notarization submission",
    )
    parser.add_argument(
        "--allow-unpinned-upstream-for-tests",
        action="store_true",
        help="Skip pinned SHA-256 check for synthetic test archives (requires --skip-signing)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    receipt = build_screen_helper(
        version=args.version,
        output_dir=args.output_dir,
        upstream_archive=args.upstream_archive,
        icon_path=args.icon,
        allow_unpinned_upstream_for_tests=args.allow_unpinned_upstream_for_tests,
        skip_signing=args.skip_signing,
        skip_notarization=args.skip_notarization,
    )
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, RuntimeError, OSError, tarfile.TarError, plistlib.InvalidFileException) as err:
        print(f"build-screen-helper-macos: {err}", file=sys.stderr)
        sys.exit(1)
