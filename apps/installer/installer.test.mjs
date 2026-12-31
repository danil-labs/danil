import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { detectPlatform } from "./lib/platform.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("usa la llave y el puntero estable de la app", () => {
  const { updater } = JSON.parse(read("../desktop/src-tauri/tauri.conf.json")).plugins;
  const bin = read("./bin.mjs");
  assert.ok(bin.includes(updater.pubkey));
  assert.ok(bin.includes(updater.endpoints[0].replace("{{target}}", "${target}")));
});

test("cada sistema lee su propio puntero", () => {
  const original = process.platform;
  try {
    for (const [platform, target] of [["win32", "windows"], ["darwin", "darwin"], ["linux", "linux"], ["aix", null]]) {
      Object.defineProperty(process, "platform", { value: platform });
      assert.equal(detectPlatform().target, target);
    }
  } finally {
    Object.defineProperty(process, "platform", { value: original });
  }
});

test("la ayuda nombra el paquete en los dos idiomas", () => {
  for (const LC_ALL of ["es_MX.UTF-8", "en_US.UTF-8"]) {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./bin.mjs", import.meta.url)), "--help"], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL },
    });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /npx @danil-labs\/desktop/);
    assert.doesNotMatch(run.stdout, /terminus/i);
  }
});
