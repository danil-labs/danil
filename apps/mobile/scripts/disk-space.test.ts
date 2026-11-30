/**
 * El disco de la máquina en el teléfono (plan «disco lleno» E4): el campo
 * opcional `storage_status` (E2.4, plan #480) y el fallo `disk_full` (E2.1),
 * simulados con la forma del plan porque el motor todavía no los publica.
 * `i18n.ts` trae `expo-localization` y no se carga en Node: lo que se afirma es
 * el texto que pintan las pantallas, que sale de `storageText` y `storageNote`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DISK_FULL_KEY, STORAGE_NOTICE_KEYS, storageNotice, word } from "@terminus/design";
import type { Host } from "../src/lib/hosts.ts";
import { failureKey } from "../src/lib/failureNotice.ts";
import { byteSize, noteStorage, readStorageLevels, storageAlerts, storageNote, storageText, watchStorage } from "../src/lib/storage.ts";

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
  assert.equal(storageAlerts().vm, undefined, "only storage_status counts (plan #480): an object in storage is nothing");

  vm = { measured_at: 2, storage: [DISK], storage_status: { level: "full" } };
  await readStorageLevels([a]);
  assert.equal(storageAlerts().vm?.level, "full");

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

test("what the screens paint: the card for warn, the in-flow note for critical and full, the same words as the desktop", () => {
  assert.equal(byteSize(42 * GB, "es"), "42 GB");
  assert.equal(byteSize(1.55 * GB, "en"), "1.6 GB");
  assert.equal(byteSize(512, "es"), "512 B");
  const alert = (level: "ok" | "warn" | "critical" | "full", used: number | null = 42 * GB) => ({ level, usedBytes: used, quotaBytes: 50 * GB, source: "quota" });
  assert.equal(storageText(storageNotice(alert("warn"))!, "es"), "Tu máquina se está quedando sin espacio: 42 GB de 50 GB");
  assert.equal(storageText(storageNotice(alert("warn"))!, "en"), "Your machine is running out of space: 42 GB of 50 GB");
  assert.equal(storageText(storageNotice(alert("critical", null))!, "en"), "Your machine is almost out of space.");
  // La nota del flujo (inicio y tarea): critical siempre; full solo sin turno vivo, porque con turno lo dice TurnStatus.
  assert.equal(storageNote(alert("warn"), "es"), null, "warn is the card, not a note");
  assert.equal(storageNote(alert("ok"), "es"), null);
  assert.equal(storageNote(undefined, "es"), null);
  assert.deepEqual(storageNote(alert("critical", 47 * GB), "es"), { level: "critical", text: "Tu máquina casi no tiene espacio: 47 GB de 50 GB" });
  assert.deepEqual(storageNote(alert("full"), "es"), { level: "full", text: "Tu máquina no tiene espacio. Estamos liberando espacio." });
  assert.equal(storageNote(alert("full"), "es", true), null, "full with a live turn: the turn says it, not twice");
  assert.equal(storageNote(alert("critical"), "en", true)?.level, "critical");
});

test("disk_full errors map to the catalog phrase on every send path", () => {
  for (const e of [
    { code: "disk_full", detail: { path: "/x", os_error: "Disk quota exceeded (os error 122)" } },
    { code: "operation_failed", detail: { what: { clave: DISK_FULL_KEY }, detail: "" } },
    { code: "command_failed", detail: "disk_full" },
    { message_key: DISK_FULL_KEY },
  ]) assert.equal(failureKey(e), STORAGE_NOTICE_KEYS.full, JSON.stringify(e));
  assert.equal(failureKey({ code: "command_failed", detail: "chat.handover.no_budget" }), "chat.handover.no_budget", "other keys are untouched");
  // Lo que pintan las cinco pantallas que usan `failureKey`: la frase del catálogo compartido.
  assert.equal(word("es", failureKey({ code: "disk_full" }) as typeof STORAGE_NOTICE_KEYS.full), "Tu máquina no tiene espacio. Estamos liberando espacio.");
  assert.equal(word("en", failureKey({ code: "command_failed", detail: "disk_full" }) as typeof STORAGE_NOTICE_KEYS.full), "Your machine is out of space. We're freeing up space.");
});
