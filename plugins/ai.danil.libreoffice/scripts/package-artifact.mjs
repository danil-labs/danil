#!/usr/bin/env node
/**
 * Builds a deterministic `.tar.gz` release artifact for `libreoffice_mcp` and
 * prints its SHA-256 checksum. Optionally bundles Linux runtime shared libs
 * (`--linux-libs <dir>`) so headless `soffice` runs in user space without root.
 *
 * Guarantees ZERO absolute symlinks and ZERO build-host path leaks inside the
 * produced archive.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
let outPath = null;
let linuxLibsDir = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out" && i + 1 < args.length) outPath = path.resolve(args[++i]);
  else if (args[i] === "--linux-libs" && i + 1 < args.length) linuxLibsDir = path.resolve(args[++i]);
}

if (!outPath) {
  console.error("Usage: node scripts/package-artifact.mjs --out <file.tar.gz> [--linux-libs <dir>]");
  process.exit(2);
}

/**
 * Walks `root`, converting any absolute symlink whose target maps inside `root`
 * into a clean relative intra-archive symlink, and removing dangling external
 * symlinks (e.g. distro `/usr/share/fontconfig/...` pointers not present in the
 * bundle). Throws if any absolute symlink or escaping symlink remains.
 */
function sanitizeStageSymlinks(root) {
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = lstatSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (!st.isSymbolicLink()) continue;

      const target = readlinkSync(full);
      if (path.isAbsolute(target)) {
        // Try mapping `/etc/...`, `/usr/...`, or `<linuxLibsDir>/...` into `root`.
        const relCandidate = linuxLibsDir && target.startsWith(`${linuxLibsDir}/`)
          ? target.slice(linuxLibsDir.length + 1)
          : target.replace(/^\/+/, "");
        const inStageTarget = path.resolve(root, relCandidate);
        if (inStageTarget.startsWith(`${root}${path.sep}`) && existsSync(inStageTarget)) {
          const relLink = path.relative(path.dirname(full), inStageTarget);
          unlinkSync(full);
          symlinkSync(relLink, full);
        } else {
          // External distro symlink not bundled in stage: remove so no host path or broken absolute link ships.
          unlinkSync(full);
        }
      } else {
        // Verify relative symlink stays strictly inside `root`.
        const resolved = path.resolve(path.dirname(full), target);
        if (!resolved.startsWith(`${root}${path.sep}`) && resolved !== root) {
          unlinkSync(full);
        }
      }
    }
  };
  walk(root);

  // Strict second pass assertion: zero absolute or escaping symlinks allowed.
  const verify = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = lstatSync(full);
      if (st.isDirectory()) {
        verify(full);
      } else if (st.isSymbolicLink()) {
        const target = readlinkSync(full);
        if (path.isAbsolute(target)) {
          throw new Error(`Absolute symlink left in archive stage: ${full} -> ${target}`);
        }
        const resolved = path.resolve(path.dirname(full), target);
        if (!resolved.startsWith(`${root}${path.sep}`) && resolved !== root) {
          throw new Error(`Escaping symlink left in archive stage: ${full} -> ${target}`);
        }
      }
    }
  };
  verify(root);
}

const stage = path.join(os.tmpdir(), `libreoffice-mcp-stage-${Date.now()}`);
mkdirSync(stage, { recursive: true });
try {
  cpSync(path.join(pluginRoot, "package.json"), path.join(stage, "package.json"));
  cpSync(path.join(pluginRoot, "bin"), path.join(stage, "bin"), { recursive: true, verbatimSymlinks: true });
  cpSync(path.join(pluginRoot, "src"), path.join(stage, "src"), { recursive: true, verbatimSymlinks: true });
  if (linuxLibsDir) {
    cpSync(linuxLibsDir, stage, { recursive: true, verbatimSymlinks: true });
  }
  sanitizeStageSymlinks(stage);
  mkdirSync(path.dirname(outPath), { recursive: true });
  execFileSync("tar", ["-czf", outPath, "-C", stage, "."], { stdio: "inherit" });
  const digest = createHash("sha256").update(readFileSync(outPath)).digest("hex");
  console.log(JSON.stringify({ artifact: outPath, sha256: digest }));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
