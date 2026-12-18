import argparse
import importlib.util
import io
import json
import os
import shutil
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile


spec = importlib.util.spec_from_file_location("work_tools", Path(__file__).resolve().parents[2] / "scripts/work-tools.py")
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)

macos_spec = importlib.util.spec_from_file_location("work_tools_macos", Path(__file__).resolve().parents[2] / "scripts/work-tools-macos.py")
tools_macos = importlib.util.module_from_spec(macos_spec)
macos_spec.loader.exec_module(tools_macos)


class WorkToolsTests(unittest.TestCase):
    def test_manifest_and_payload_paths_cannot_escape(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ["../tool", "/tmp/tool", "C:/tool", "dir\\tool", ".", "a/../../b"]:
                with self.subTest(name=name), self.assertRaises(ValueError):
                    tools.child(root, name)
            try:
                (root / "link").symlink_to(root.parent, target_is_directory=True)
            except OSError:
                if os.name == "nt":
                    return
                raise
            with self.assertRaises(ValueError):
                tools.child(root, "link/escaped")

    def test_bad_checksum_never_promotes_and_existing_payload_survives(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp) / "payload"
            item = {"archive": "payload", "sha256": "0" * 64, "url": "https://example.invalid/tool"}
            with patch.object(tools.urllib.request, "urlopen") as fetch:
                fetch.return_value.__enter__.return_value = io.BytesIO(b"wrong bytes")
                fetch.return_value.__enter__.return_value.url = item["url"]
                with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                    tools.obtain(item, dest, [], True, [1024])
            self.assertFalse(dest.exists())
            self.assertEqual(list(Path(temp).iterdir()), [])
            dest.write_bytes(b"keep")
            with self.assertRaises(ValueError):
                tools.obtain(item, dest, [], True, [1024])
            self.assertEqual(dest.read_bytes(), b"keep")

    def test_budget_failure_cleans_partial_download(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp) / "payload"
            item = {"archive": "payload", "sha256": "0" * 64, "url": "https://example.invalid/tool"}
            with patch.object(tools.urllib.request, "urlopen") as fetch:
                fetch.return_value.__enter__.return_value = io.BytesIO(b"too large")
                fetch.return_value.__enter__.return_value.url = item["url"]
                with self.assertRaisesRegex(ValueError, "budget"):
                    tools.obtain(item, dest, [], True, [1])
            self.assertEqual(list(Path(temp).iterdir()), [])

    def test_archive_rejects_traversal_links_and_missing_executable(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "tool.tar.gz"
            item = {"format": "tar.gz", "strip_components": 1, "executable": "bin/tool"}
            for name, link in [("../escape", None), ("root/link", "../../escape"), ("root/other", None)]:
                with tarfile.open(path, "w:gz") as archive:
                    info = tarfile.TarInfo(name)
                    if link:
                        info.type = tarfile.SYMTYPE
                        info.linkname = link
                    archive.addfile(info)
                with self.subTest(name=name), self.assertRaises(ValueError):
                    tools.inspect_archive(path, item)
            with tarfile.open(path, "w:gz") as archive:
                info = tarfile.TarInfo("root/bin/tool")
                info.size = 2
                archive.addfile(info, io.BytesIO(b"ok"))
            self.assertEqual(tools.inspect_archive(path, item), 2)

    def lab(self, root, target="x86_64-unknown-linux-gnu"):
        """Pins and a staged tree shaped like a real target, without the real payloads."""
        source = root / "source"
        (source / target).mkdir(parents=True)
        (source / "licenses").mkdir()
        (source / "licenses" / "tool-LICENSE").write_text("MIT")
        entries = [dict(id=id, version="1.0", archive=f"payloads/{id}", sha256="a" * 64, format="raw",
                        executable="tool.exe" if "windows" in target else "tool",
                        url="https://example.invalid/" + id, license="MIT", source="https://example.invalid/src", strip_components=0)
                   for id in ["git", "python", "uv", "ripgrep", "agent-browser"]]
        wheel = dict(archive="documents/wheels/sample.whl", sha256="b" * 64, name="sample", version="1",
                     url="https://example.invalid/sample.whl", license="MIT")
        requirements = f'sample==1 --hash=sha256:{wheel["sha256"]}\n'
        (source / target / "documents-requirements.txt").write_text(requirements)
        pins = dict(schema=1, target=target, entries=entries, documents=dict(
            python="3.13", requirements="documents-requirements.txt", wheels=[wheel],
            requirements_sha256=tools.hashlib.sha256(requirements.encode()).hexdigest()))
        (source / target / "pins.json").write_text(json.dumps(pins))
        navigation = dict(schema=1, target=target, entry=dict(id="browser-navigation", format="zip", strip_components=0,
                          bytes=8, sha256="c" * 64, url="https://example.invalid/chrome", archive="chrome.zip", executable="chrome/browser"))
        (source / target / "browser-navigation.json").write_text(json.dumps(navigation))
        out = root / "out" / target
        tree = out / "staging"
        for entry in entries:
            (tree / entry["id"]).mkdir(parents=True)
            if entry["executable"]:
                (tree / entry["id"] / entry["executable"]).write_text(entry["id"])
        if "windows" in target:
            lib = tree / "python" / "Lib"
            (tree / "python" / "python3.exe").write_text("alias")
        else:
            lib = tree / "python" / "lib" / "python3.13"
            (tree / "python" / "bin").mkdir()
            (tree / "python" / "bin" / "python3.13").write_text("python")
            (tree / "python" / "bin" / "python").symlink_to("python3.13")
        (lib / "site-packages").mkdir(parents=True)
        (lib / "EXTERNALLY-MANAGED").write_text(tools.EXTERNALLY_MANAGED)
        shutil.copyfile(source / target / "browser-navigation.json", out / "browser-navigation.json")
        shutil.copytree(source / "licenses", out / "licenses")
        return source, out, pins

    def sealed(self, root, target="x86_64-unknown-linux-gnu"):
        source, out, pins = self.lab(root, target)
        with patch.object(tools, "RESOURCES", source):
            tools.normalize_modes(out / "staging")
            manifest = tools.seal(out, target, pins, [{"name": "sample", "version": "1"}])
        return source, out, manifest

    def test_sealed_tree_matches_the_interface_and_its_inventory(self):
        with tempfile.TemporaryDirectory() as temp:
            source, out, manifest = self.sealed(Path(temp))
            target = "x86_64-unknown-linux-gnu"
            self.assertEqual((manifest["schema"], manifest["layout"], manifest["inventory"]), (2, "tree", "inventory.json"))
            self.assertEqual([e["id"] for e in manifest["entries"]], ["git", "python", "uv", "ripgrep", "agent-browser"])
            raw = (out / "inventory.json").read_bytes()
            self.assertEqual(manifest["inventory_sha256"], tools.hashlib.sha256(raw).hexdigest())
            inventory = json.loads(raw)
            # Enmienda 1: el motor exige tree == inventory_sha256[:12] y el inventario no lleva su nombre.
            self.assertEqual(manifest["tree"], tools.hashlib.sha256(raw).hexdigest()[:12])
            self.assertEqual(set(inventory), {"schema", "files", "symlinks"})
            self.assertEqual(sorted(p.name for p in out.iterdir()),
                             sorted(["browser-navigation.json", "inventory.json", "licenses", "manifest.json", manifest["tree"]]))
            paths = [row["path"] for row in inventory["files"]]
            self.assertEqual(paths, sorted(paths, key=lambda p: p.encode()))
            self.assertIn({"path": "python/bin/python", "target": "python3.13"}, inventory["symlinks"])
            self.assertEqual({row["mode"] for row in inventory["files"]}, {0o644})
            self.assertEqual(manifest["documents"]["imports"], tools.IMPORTS)
            # Decidido el 2026-10-29: pandas y matplotlib no van en la base.
            self.assertTrue({"pandas", "matplotlib", "numpy"}.isdisjoint(tools.IMPORTS))
            with patch.object(tools, "RESOURCES", source):
                self.assertEqual(tools.verify_output(out, target)["tree"], manifest["tree"])
                tree = out / manifest["tree"]
                (tree / "git" / "tool").write_text("tampered")
                with self.assertRaisesRegex(ValueError, "differs from its inventory"):
                    tools.verify_output(out, target)
                (tree / "git" / "tool").write_text("git")
                (out / "chrome.zip").write_text("forbidden")
                with self.assertRaisesRegex(ValueError, "Unexpected resource"):
                    tools.verify_output(out, target)

    def test_same_inputs_give_the_same_tree(self):
        with tempfile.TemporaryDirectory() as one, tempfile.TemporaryDirectory() as two:
            first = self.sealed(Path(one))[2]
            second = self.sealed(Path(two))[2]
            self.assertEqual(first["tree"], second["tree"])
            self.assertEqual(first["inventory_sha256"], second["inventory_sha256"])

    def test_links_must_stay_inside_and_windows_has_none(self):
        with tempfile.TemporaryDirectory() as temp:
            source, out, pins = self.lab(Path(temp))
            (out / "staging" / "git" / "escape").symlink_to("../../..")
            with patch.object(tools, "RESOURCES", source), self.assertRaises(ValueError):
                tools.seal(out, "x86_64-unknown-linux-gnu", pins, [])
        with tempfile.TemporaryDirectory() as temp:
            target = "x86_64-pc-windows-msvc"
            source, out, pins = self.lab(Path(temp), target)
            (out / "staging" / "git" / "link").symlink_to("tool.exe")
            with patch.object(tools, "RESOURCES", source), self.assertRaisesRegex(ValueError, "symlinks"):
                tools.seal(out, target, pins, [])

    def test_windows_paths_fit_max_path_under_a_long_profile(self):
        with tempfile.TemporaryDirectory() as temp:
            target = "x86_64-pc-windows-msvc"
            source, out, pins = self.lab(Path(temp), target)
            deep = out / "staging" / "python" / "Lib" / "site-packages" / ("p" * 120) / "module.py"
            deep.parent.mkdir(parents=True)
            deep.write_text("")
            with patch.object(tools, "RESOURCES", source), self.assertRaisesRegex(ValueError, "too long"):
                tools.seal(out, target, pins, [])

    def test_hard_links_become_copies_and_strip_applies(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "tool.tar.gz"
            with tarfile.open(path, "w:gz") as archive:
                info = tarfile.TarInfo("root/bin/git")
                info.size, info.mode = 3, 0o755
                archive.addfile(info, io.BytesIO(b"git"))
                link = tarfile.TarInfo("root/libexec/git-core/git-add")
                link.type, link.linkname = tarfile.LNKTYPE, "root/bin/git"
                archive.addfile(link)
            tools.extract(path, {"format": "tar.gz", "strip_components": 1, "executable": "bin/git"}, root / "git")
            copy = root / "git" / "libexec" / "git-core" / "git-add"
            self.assertEqual(copy.read_bytes(), b"git")
            self.assertFalse(copy.is_symlink())

    def test_checked_in_pins_exclude_computer_use_across_all_targets(self):
        targets = sorted(p.name for p in tools.RESOURCES.iterdir() if (p / "pins.json").exists())
        self.assertEqual(targets, ["aarch64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"])
        for target in targets:
            with self.subTest(target=target):
                pins = tools.load_pins(tools.RESOURCES / target, target)
                ids = [entry["id"] for entry in pins["entries"]]
                self.assertEqual(set(ids), {"git", "python", "uv", "ripgrep", "agent-browser"})
                self.assertNotIn("computer-use", ids)

    def test_computer_use_in_pins_or_tree_is_rejected_fail_closed(self):
        self.assertFalse(hasattr(tools, "verify_cua"))
        self.assertFalse(hasattr(tools, "keep_cua"))
        self.assertFalse(hasattr(tools, "CUA_KEEP"))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out, pins = self.lab(root)
            cua_entry = dict(id="computer-use", version="0.32.0", archive="payloads/cua.tar.gz", sha256="d" * 64,
                             format="tar.gz", executable=None, url="https://example.invalid/cua.tar.gz",
                             license="MIT", source="https://example.invalid/cua", strip_components=0)
            bad_pins = {**pins, "entries": pins["entries"] + [cua_entry]}
            (source / "x86_64-unknown-linux-gnu" / "pins.json").write_text(json.dumps(bad_pins))
            with self.assertRaisesRegex(ValueError, "five authorized tools"):
                tools.load_pins(source / "x86_64-unknown-linux-gnu", "x86_64-unknown-linux-gnu")

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out, pins = self.lab(root)
            (out / "staging" / "computer-use").mkdir()
            (out / "staging" / "computer-use" / "cua-driver").write_text("orphan")
            with patch.object(tools, "RESOURCES", source), self.assertRaisesRegex(ValueError, "five authorized tools"):
                tools.seal(out, "x86_64-unknown-linux-gnu", pins, [{"name": "sample", "version": "1"}])

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out, manifest = self.sealed(root)
            orphan = out / manifest["tree"] / "computer-use"
            orphan.mkdir()
            (orphan / "cua-driver").write_text("orphan")
            with patch.object(tools, "RESOURCES", source), self.assertRaisesRegex(ValueError, "five authorized tools"):
                tools.verify_output(out, "x86_64-unknown-linux-gnu")

    def test_macos_signing_never_exempts_computer_use_paths(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = "aarch64-apple-darwin"
            source, out, manifest = self.sealed(root, target)
            tree = out / manifest["tree"]
            signed_paths = []
            verified_paths = []

            class FakeSigner:
                team = "AB12CD34EF"

                def sign(self, path, python):
                    signed_paths.append(path.relative_to(tree).as_posix())
                    path.write_bytes(path.read_bytes() + b"-signed")

            def fake_native_files(tree_root):
                return [(tree_root / "git" / "tool", True), (tree_root / "uv" / "tool", True)]

            def fake_signature(path, executable, team=None):
                rel = path.relative_to(out / tools.load_manifest(out, target)["tree"]).as_posix()
                if team is None and not path.read_bytes().endswith(b"-signed"):
                    raise ValueError("unsigned")
                verified_paths.append((rel, team))

            with patch.object(tools_macos.tools, "RESOURCES", source), \
                 patch.object(tools_macos, "native_files", side_effect=fake_native_files), \
                 patch.object(tools_macos, "signature", side_effect=fake_signature):
                report = tools_macos.sign_tree(out, target, FakeSigner())
            self.assertEqual(report["signed"], 2)
            self.assertEqual(signed_paths, ["git/tool", "uv/tool"])
            self.assertEqual(verified_paths[-2:], [("git/tool", "AB12CD34EF"), ("uv/tool", "AB12CD34EF")])

            # Si alguien inyecta una ruta computer-use/ dentro de native_files, no se exenta de verificación.
            def native_with_cua(tree_root):
                fake_cua = tree_root / "computer-use" / "cua-driver"
                fake_cua.parent.mkdir(parents=True, exist_ok=True)
                fake_cua.write_bytes(b"unsigned-cua")
                return [(tree_root / "git" / "tool", True), (tree_root / "uv" / "tool", True), (fake_cua, True)]

            def reject_only_cua(path, executable, team=None):
                if path.parent.name == "computer-use":
                    raise ValueError("unsigned computer-use rejected")

            with patch.object(tools_macos.tools, "RESOURCES", source), \
                 patch.object(tools_macos.tools, "verify_output", return_value={"tree": report["tree"]}), \
                 patch.object(tools_macos, "native_files", side_effect=native_with_cua), \
                 patch.object(tools_macos, "signature", side_effect=reject_only_cua):
                with self.assertRaisesRegex(ValueError, "unsigned computer-use rejected"):
                    tools_macos.verify_signed(out, target, "AB12CD34EF")

    def test_tauri_overlay_keeps_symlinks_and_lists_linux_resources(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out, manifest = self.sealed(root)
            languages = root / "languages"
            languages.mkdir()
            (languages / "es.json").write_text("{}")
            config = root / "tauri.json"
            with patch.object(tools, "RESOURCES", source), patch.object(tools, "LANGUAGES", languages):
                tools.write_tauri_config(out.parent, ["x86_64-unknown-linux-gnu"], config)
            files = json.loads(config.read_text())["bundle"]["linux"]["appimage"]["files"]
            self.assertIn("/usr/share/Danil/work-tools/x86_64-unknown-linux-gnu", files)
            inventory = json.loads(Path(files["/usr/share/Danil/resources-inventory.json"]).read_text())
            paths = {row["path"] for row in inventory["files"]}
            self.assertIn("lenguas/es.json", paths)
            self.assertIn(f"work-tools/x86_64-unknown-linux-gnu/{manifest['tree']}/git/tool", paths)
            self.assertIn(f"work-tools/x86_64-unknown-linux-gnu/{manifest['tree']}/python/bin/python",
                          {row["path"] for row in inventory["symlinks"]})
            mounted = root / "mounted"
            shutil.copytree(languages, mounted / "lenguas")
            shutil.copytree(out, mounted / "work-tools" / "x86_64-unknown-linux-gnu", symlinks=True)
            shutil.copyfile(files["/usr/share/Danil/resources-inventory.json"], mounted / "resources-inventory.json")
            self.assertEqual(tools.verify_resources_inventory(mounted)["files"], len(inventory["files"]))
            (mounted / "lenguas" / "es.json").write_text("[]")
            with self.assertRaisesRegex(ValueError, "differs from its inventory"):
                tools.verify_resources_inventory(mounted)
            for targets, key in [(["aarch64-apple-darwin"], "macOS"), (["x86_64-pc-windows-msvc"], "resources")]:
                tools.write_tauri_config(out.parent, targets, config)
                self.assertIn(key, json.loads(config.read_text())["bundle"])


if __name__ == "__main__":
    unittest.main()
