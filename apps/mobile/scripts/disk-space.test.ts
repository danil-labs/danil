/**
 * El disco de la máquina en el teléfono (plan «disco lleno» E4): el nivel
 * opcional `storage.level` (E2.4) y el fallo `disk_full` (E2.1), simulados con
 * la forma del plan porque el motor todavía no los publica.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DISK_FULL_KEY, STORAGE_NOTICE_KEYS, storageNotice, word } from "@terminus/design";
import type { Host } from "../src/lib/hosts.ts";
import { failureKey } from "../src/lib/failureNotice.ts";
import { readFileSync } from "node:fs";
import { byteSize, noteStorage, readStorageLevels, storageAlerts, watchStorage } from "../src/lib/storage.ts";

const GB = 1e9;
const DISK = { id: "/", label: "/", total_bytes: 500 * GB, free_bytes: 400 * GB, available_bytes: 400 * GB, terminus_bytes: null, attribution: "unknown" };

/** Una máquina que contesta `list_workspaces` con estos recursos; `null` rechaza la llamada. */
function host(id: string, power: () => string, resources: () => unknown, cachedAt: () => number | null = () => null) {
  const calls: string[] = [];
  const h = {
    id, power, linked: null, calls,
    call: async (command: string) => {
      calls.push(command);
      const r = resources();
      if (r === null) throw new Error("relay_timeout");
      return { value: { workspaces: [], machine_resources: r }, cachedAt: cachedAt() };
    },
  };
  return h as unknown as Host & { calls: string[] };
}

test("the level of each machine on is read; off, an old engine or a copy clear it; a failed read keeps the last", async () => {
  let vm: unknown = { measured_at: 1, storage: [DISK], storage_status: { level: "warn", used_bytes: 42 * GB, quota_bytes: 50 * GB, source: "quota" } };
  let power = "on";
  let cached: number | null = null;
  const a = host("vm", () => power, () => vm, () => cached);
  const old = host("old", () => "on", () => ({ measured_at: 1, storage: [DISK] }));
  await readStorageLevels([a, old]);
  assert.deepEqual(storageAlerts().vm, { level: "warn", usedBytes: 42 * GB, quotaBytes: 50 * GB, source: "quota" });
  assert.equal(storageAlerts().old, undefined, "an engine without the field says nothing");

  vm = null;
  await readStorageLevels([a]);
  assert.equal(storageAlerts().vm?.level, "warn", "an engine that does not answer keeps its last level");

  vm = { measured_at: 2, storage: { level: "full" } };
  await readStorageLevels([a]);
  assert.equal(storageAlerts().vm?.level, "full", "an engine that replaced the disks list still reads");

  cached = 5;
  await readStorageLevels([a]);
  assert.equal(storageAlerts().vm, undefined, "a relay copy of an off machine is not a notice");

  cached = null;
  vm = { measured_at: 3, storage_status: { level: "critical" } };
  await readStorageLevels([a]);
  power = "off";
  const before = a.calls.length;
  await readStorageLevels([a]);
  assert.equal(storageAlerts().vm, undefined, "off: forgotten");
  assert.equal(a.calls.length, before, "and an off machine is never called, so it never wakes");
});

test("listeners hear a change once and nothing when the level did not change", () => {
  let heard = 0;
  const stop = watchStorage(() => heard++);
  noteStorage("m", { storage_status: { level: "warn", used_bytes: 1, quota_bytes: 2 } });
  noteStorage("m", { storage_status: { level: "warn", used_bytes: 1, quota_bytes: 2 } });
  assert.equal(heard, 1);
  noteStorage("m", { storage_status: { level: "critical", used_bytes: 1, quota_bytes: 2 } });
  noteStorage("m", null);
  noteStorage("m", null);
  assert.equal(heard, 3);
  stop();
  noteStorage("m", { storage_status: { level: "full" } });
  assert.equal(heard, 3);
  noteStorage("m", null);
});

test("the notice reads like the desktop: same words, figures with the phone formatter", () => {
  assert.equal(byteSize(42 * GB, "es"), "42 GB");
  assert.equal(byteSize(1.55 * GB, "en"), "1.6 GB");
  assert.equal(byteSize(512, "es"), "512 B");
  const warn = storageNotice({ level: "warn", usedBytes: 42 * GB, quotaBytes: 50 * GB, source: "quota" })!;
  assert.equal(word("es", warn.key as never, { used: byteSize(warn.usage!.used, "es"), quota: byteSize(warn.usage!.quota, "es") }), "Tu máquina se está quedando sin espacio: 42 GB de 50 GB");
  assert.equal(word("en", "shell.machines.storage.critical_plain"), "Your machine is almost out of space.");
  assert.equal(word("es", STORAGE_NOTICE_KEYS.full), "Tu máquina no tiene espacio. Estamos liberando espacio.");
});

test("disk_full errors map to the catalog phrase on every send path", () => {
  for (const e of [
    { code: "disk_full", detail: { path: "/x", os_error: "Disk quota exceeded (os error 122)" } },
    { code: "operation_failed", detail: { what: { clave: DISK_FULL_KEY }, detail: "" } },
    { code: "command_failed", detail: "disk_full" },
    { message_key: DISK_FULL_KEY },
  ]) assert.equal(failureKey(e), STORAGE_NOTICE_KEYS.full, JSON.stringify(e));
  assert.equal(failureKey({ code: "command_failed", detail: "chat.handover.no_budget" }), "chat.handover.no_budget", "other keys are untouched");
  // `i18n.ts` trae `expo-localization` y no se importa en Node: se lee (como `failure-notice.test.ts`).
  // Con la clave en el catálogo del teléfono, las pantallas dicen la frase y no el genérico «task.error».
  const catalog = readFileSync(new URL("../src/lib/i18n.ts", import.meta.url), "utf8");
  assert.match(catalog, /"shell\.machines\.storage\.full": word\("es", "shell\.machines\.storage\.full"\)/);
  assert.match(catalog, /"shell\.machines\.storage\.full": word\("en", "shell\.machines\.storage\.full"\)/);
});
