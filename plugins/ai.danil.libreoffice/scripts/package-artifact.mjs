#!/usr/bin/env node
/**
 * Builds a deterministic `.tar.gz` release artifact for `libreoffice_mcp` and
 * prints its SHA-256 checksum. Optionally bundles Linux runtime shared libs
 * (`--linux-libs <dir>`) so headless `soffice` runs in user space without root.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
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

const stage = path.join(os.tmpdir(), `libreoffice-mcp-stage-${Date.now()}`);
mkdirSync(stage, { recursive: true });
try {
  cpSync(path.join(pluginRoot, "package.json"), path.join(stage, "package.json"));
  cpSync(path.join(pluginRoot, "extension.json"), path.join(stage, "extension.json"));
  cpSync(path.join(pluginRoot, "bin"), path.join(stage, "bin"), { recursive: true });
  cpSync(path.join(pluginRoot, "src"), path.join(stage, "src"), { recursive: true });
  if (linuxLibsDir) {
    cpSync(linuxLibsDir, stage, { recursive: true });
  }
  mkdirSync(path.dirname(outPath), { recursive: true });
  execFileSync("tar", ["-czf", outPath, "-C", stage, "."], { stdio: "inherit" });
  const digest = createHash("sha256").update(readFileSync(outPath)).digest("hex");
  console.log(JSON.stringify({ artifact: outPath, sha256: digest }));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
