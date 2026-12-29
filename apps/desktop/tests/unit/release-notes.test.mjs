// Las notas de una versión solo citan los instaladores que tiene. Corre el paso
// real de publish.yml con un `gh` falso que guarda la release en una carpeta.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const monorepo = resolve(fileURLToPath(import.meta.url), "../../../../..");

function stagingScript() {
  const lines = readFileSync(join(monorepo, ".github/workflows/publish.yml"), "utf8").split("\n");
  const from = lines.indexOf("        run: |", lines.indexOf("        id: staging")) + 1;
  const length = lines.slice(from).findIndex((line) => line && !line.startsWith("          "));
  return lines.slice(from, from + length).map((line) => line.slice(10)).join("\n");
}

const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2), store = process.env.FAKE_RELEASE;
const body = path.join(store, "body.md"), assets = path.join(store, "assets");
const value = (name) => args[args.indexOf(name) + 1];
const files = args.filter((arg) => arg.startsWith("release-assets/")).map((arg) => path.basename(arg));
const add = () => fs.appendFileSync(assets, files.map((file) => file + "\\n").join(""));
const [, action] = args;
if (action === "view") {
  if (!fs.existsSync(body)) process.exit(1);
  if (args.includes("body")) process.stdout.write(fs.readFileSync(body, "utf8") + "\\n");
  else if (args.includes("assets")) process.stdout.write(fs.readFileSync(assets, "utf8"));
} else if (action === "create") { fs.writeFileSync(body, value("--notes")); add(); }
else if (action === "upload") add();
else if (action === "edit") fs.writeFileSync(body, fs.readFileSync(value("--notes-file"), "utf8").trimEnd());
else process.exit(2);
`;

function lab(t) {
  const dir = mkdtempSync(join(tmpdir(), "danil-notes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  cpSync(join(monorepo, "apps/desktop/scripts"), join(dir, "apps/desktop/scripts"), { recursive: true });
  const body = join(dir, "body.md");
  return {
    body: () => readFileSync(body, "utf8"),
    exists: () => existsSync(body),
    write: (text) => writeFileSync(body, text),
    publish(files, env = {}) {
      rmSync(join(dir, "release-assets"), { recursive: true, force: true });
      mkdirSync(join(dir, "release-assets"));
      for (const file of files) writeFileSync(join(dir, "release-assets", file), "");
      const result = spawnSync("bash", ["-c", stagingScript()], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_RELEASE: dir, RUNNER_TEMP: dir,
          GITHUB_REPOSITORY: "danil-labs/danil", GITHUB_RUN_ID: "1", GITHUB_STEP_SUMMARY: join(dir, "summary"),
          V: "9.9.9", PLATFORMS: "x", SHA: "abc", NOTE_EN: "English note", NOTE_ES: "Nota en español", DRY_RUN: "false", ...env,
        },
      });
      assert.equal(result.status, 0, result.stderr);
    },
  };
}

const WINDOWS = "Windows: `Danil-Windows-Setup.exe`";
const MAC = "macOS Apple Silicon: `Danil-macOS.dmg`";
const LINUX = "Linux x86_64: `Danil-Linux-x86_64.AppImage`";
const downloads = (body) => body.split("\n").filter((line) => line.includes("`Danil-"));
const posix = { skip: process.platform === "win32" };

test("cada SO que se suma aparece en las notas, y ninguno antes", posix, (t) => {
  const release = lab(t);
  release.publish(["Danil-Linux-x86_64.AppImage", "latest-linux.json"]);
  assert.deepEqual(downloads(release.body()), [LINUX, LINUX]);

  // Una corrección a mano sobrevive cuando llega el siguiente SO.
  release.write(release.body().replace("English note", "Edited by hand"));
  const before = release.body();
  release.publish(["Danil-Windows-Setup.exe"]);
  assert.equal(release.body(), before.replaceAll(LINUX, `${WINDOWS} · ${LINUX}`));

  release.publish(["Danil-macOS.dmg"]);
  assert.deepEqual(downloads(release.body()), Array(2).fill(`${WINDOWS} · ${MAC} · ${LINUX}`));
});

test("con los tres SO juntos salen los tres, y un ensayo no crea nada", posix, (t) => {
  const release = lab(t);
  const all = ["Danil-Linux-x86_64.AppImage", "Danil-Windows-Setup.exe", "Danil-macOS.dmg"];
  release.publish(all, { DRY_RUN: "true" });
  assert.equal(release.exists(), false);
  release.publish(all);
  assert.deepEqual(downloads(release.body()), Array(2).fill(`${WINDOWS} · ${MAC} · ${LINUX}`));
});
