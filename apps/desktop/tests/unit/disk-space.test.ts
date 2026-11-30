/**
 * El disco de la máquina (plan «disco lleno» E4): el campo opcional
 * `storage_status` del motor (E2.4, plan #480) y el fallo `disk_full` (E2.1). El motor
 * todavía no los publica: las respuestas aquí son simuladas con la forma del
 * plan. Un motor anterior no manda nada y no se pinta nada.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/catalog.ts";
import {
  DISK_FULL_KEY,
  disksOf,
  isDiskFull,
  keepDismissed,
  parseStorageAlert,
  sameStorageAlert,
  storageAlertOf,
  storageNotice,
  withStorageAlert,
  worstStorage,
  type StorageAlert,
} from "../../../../packages/ui/src/lib/disk-space.ts";
import { forgetStorage, noteStorage, storageAlertOn } from "../../../../packages/features/machines/src/queries/storage-alerts.ts";
import { asFailure, claveDe, prosaDe } from "../../../../packages/ui/src/lib/failure.ts";
import { prosa } from "../../../../packages/ui/src/lib/prose.ts";
import { peso } from "../../../../packages/ui/src/lib/format.ts";
import { t } from "../../../../packages/ui/src/lib/i18n.ts";

const GB = 1024 ** 3;
/** `machine_resources` de un motor de hoy: solo la lista de discos (`statvfs`). */
const OLD = { measured_at: 1, storage: [{ id: "/", label: "/", total_bytes: 500 * GB, free_bytes: 400 * GB, available_bytes: 400 * GB, terminus_bytes: null, attribution: "unknown" }] };
const alert = (level: StorageAlert["level"], used: number | null = 42 * GB, quota: number | null = 50 * GB): StorageAlert =>
  ({ level, usedBytes: used, quotaBytes: quota, source: "quota" });

test("parsing: an engine without the field, or with a shape it does not know, says nothing", () => {
  assert.equal(storageAlertOf(OLD), null, "the disks list of today's engines is not a level");
  assert.equal(storageAlertOf({ measured_at: 1 }), null);
  assert.equal(storageAlertOf(undefined), null);
  assert.equal(storageAlertOf(null), null);
  assert.equal(storageAlertOf("full"), null);
  assert.equal(storageAlertOf({ storage_status: { level: "almost" } }), null, "an unknown level is nothing");
  assert.equal(storageAlertOf({ storage_status: { level: "toString" } }), null, "not even an inherited name");
  assert.equal(storageAlertOf({ storage_status: { level: 3 } }), null);
  assert.equal(storageAlertOf({ storage_status: { used_bytes: 1, quota_bytes: 2 } }), null, "numbers without a level are nothing");
  assert.equal(storageAlertOf({ storage_status: [{ level: "full" }] }), null, "a list is not one level");
  assert.equal(storageAlertOf([{ storage_status: { level: "full" } }]), null);
});

test("parsing: only storage_status counts, in machine_resources and in status (plan #480)", () => {
  assert.deepEqual(storageAlertOf({ ...OLD, storage_status: { level: "critical", used_bytes: 46 * GB, quota_bytes: 50 * GB, source: "quota" } }), alert("critical", 46 * GB));
  assert.deepEqual(storageAlertOf({ status: "ready", storage_status: { level: "warn", used_bytes: 42 * GB, quota_bytes: 50 * GB, source: "quota" } }), alert("warn"));
  assert.equal(storageAlertOf({ storage_status: { level: "ok" } })?.level, "ok", "ok is a level: it clears the notice");
  // Lo que el plan ya no tiene no cuenta: ni un objeto en `storage` ni un `level` por disco (sería `statvfs`, el volumen entero).
  assert.equal(storageAlertOf({ storage: { level: "full" } }), null);
  assert.equal(storageAlertOf({ storage: [{ ...OLD.storage[0], level: "full" }] }), null);
  assert.equal(storageAlertOf({ storage: [{ ...OLD.storage[0], level: "full" }], storage_status: { level: "warn" } })?.level, "warn");
});

test("parsing: partial or broken numbers keep the level and drop the figures", () => {
  assert.deepEqual(parseStorageAlert({ level: "warn" }), { level: "warn", usedBytes: null, quotaBytes: null, source: null });
  assert.deepEqual(parseStorageAlert({ level: "warn", used_bytes: 42 * GB }), { level: "warn", usedBytes: 42 * GB, quotaBytes: null, source: null });
  assert.deepEqual(parseStorageAlert({ level: "critical", used_bytes: -1, quota_bytes: Number.NaN, source: 7 }), { level: "critical", usedBytes: null, quotaBytes: null, source: null });
  assert.equal(parseStorageAlert({ level: "warn", used_bytes: 1, quota_bytes: 0 })?.quotaBytes, null, "a zero quota is unknown, not a division");
  assert.equal(parseStorageAlert({ level: "warn", used_bytes: "42", quota_bytes: "50" })?.usedBytes, null, "text is not bytes");
  assert.equal(parseStorageAlert({ level: "full", source: "statvfs" })?.source, "statvfs");
});

test("level → notice: warn closes, critical stays, full replaces the spinner; ok or unknown is no notice", () => {
  assert.equal(storageNotice(null), null);
  assert.equal(storageNotice(undefined), null);
  assert.equal(storageNotice(alert("ok")), null);
  assert.equal(storageNotice({ ...alert("warn"), level: "panic" as never }), null);
  assert.deepEqual(storageNotice(alert("warn")), {
    level: "warn", key: "shell.machines.storage.warn", usage: { used: 42 * GB, quota: 50 * GB }, dismissible: true, replacesSpinner: false,
  });
  assert.deepEqual(storageNotice(alert("warn", 42 * GB, null)), {
    level: "warn", key: "shell.machines.storage.warn_plain", usage: null, dismissible: true, replacesSpinner: false,
  });
  assert.deepEqual(storageNotice(alert("critical", 47 * GB)), {
    level: "critical", key: "shell.machines.storage.critical", usage: { used: 47 * GB, quota: 50 * GB }, dismissible: false, replacesSpinner: false,
  });
  assert.equal(storageNotice(alert("critical", null))?.key, "shell.machines.storage.critical_plain");
  assert.deepEqual(storageNotice(alert("full")), { level: "full", key: "shell.machines.storage.full", usage: null, dismissible: false, replacesSpinner: true });
});

test("the notice text: figures with the bytes formatter, the same phrase for full and for the error", () => {
  const warn = storageNotice(alert("warn"))!;
  assert.equal(t(warn.key, { used: peso(warn.usage!.used), quota: peso(warn.usage!.quota) }), "Tu máquina se está quedando sin espacio: 42.0 GB de 50.0 GB");
  assert.equal(t(storageNotice(alert("critical", null))!.key), "Tu máquina casi no tiene espacio.");
  assert.equal(t(storageNotice(alert("full"))!.key), "Tu máquina no tiene espacio. Estamos liberando espacio.");
  // La clave del motor y la que se pinta dicen lo mismo, en las dos lenguas.
  assert.equal(t(DISK_FULL_KEY), t("shell.machines.storage.full"));
});

test("the worst machine wins; ok and silent machines never do", () => {
  assert.equal(worstStorage([]), null);
  assert.equal(worstStorage([{ id: "a", alert: alert("ok") }, { id: "b", alert: null }, { id: "c", alert: undefined }]), null);
  assert.equal(worstStorage([{ id: "a", alert: alert("warn") }, { id: "b", alert: alert("full") }, { id: "c", alert: alert("critical") }])?.id, "b");
  assert.equal(worstStorage([{ id: "a", alert: alert("warn") }, { id: "b", alert: alert("warn") }])?.id, "a", "ties keep the first");
});

test("disk_full is recognized however it travels; other failures are not", () => {
  for (const e of [
    "disk_full",
    DISK_FULL_KEY,
    { code: "disk_full", detail: { path: "/home/u/.danil-engine/operations/x.json", os_error: "Disk quota exceeded (os error 122)" } },
    { code: "x", message_key: DISK_FULL_KEY },
    { what: { clave: DISK_FULL_KEY }, detail: "{\"path\":\"/x\"}" },
    { what: DISK_FULL_KEY, detail: "" },
    { code: "operation_failed", detail: { what: { clave: DISK_FULL_KEY }, detail: "" } },
    { code: "operation_failed", detail: { code: "disk_full", detail: { path: "/x" } } },
    { code: "command_failed", detail: "disk_full" },
    Object.assign(new Error("relay"), { code: "operation_failed", detail: { code: "disk_full" } }),
  ]) assert.equal(isDiskFull(e), true, JSON.stringify(e));
  for (const e of [null, undefined, "", "operation_failed", { code: "operation_failed" }, { code: "disk_quota_exceeded" }, { what: { clave: "chat.attachments.disk_full" } }, new Error("disk_full"), 28]) {
    assert.equal(isDiskFull(e), false, String(e && typeof e === "object" ? JSON.stringify(e) : e));
  }
});

test("disk_full errors say the same phrase instead of the generic error", () => {
  const text = "Tu máquina no tiene espacio. Estamos liberando espacio.";
  assert.equal(prosaDe("disk_full"), text);
  assert.equal(prosaDe({ code: "disk_full", detail: { path: "/x", os_error: "No space left on device (os error 28)" } }), text, "the detail never leaks as the message");
  assert.equal(prosaDe({ code: "operation_failed", detail: { code: "disk_full" } }), text);
  assert.equal(claveDe({ code: "disk_full" }), "shell.machines.storage.full", "an always-loaded key: cli.json is a lazy chunk");
  const failure = asFailure({ code: "disk_full", detail: { path: "/x", os_error: "EDQUOT" } });
  assert.equal(prosa(failure.what), text);
  assert.match(failure.detail, /EDQUOT/, "the diagnostic keeps the engine detail");
  assert.notEqual(prosaDe({ code: "operation_failed" }), text, "a generic failure is still generic");
});

test("one comparison for Desk and the phone: unchanged readings keep the object; a closed warn comes back after a level change", () => {
  assert.ok(sameStorageAlert(null, undefined));
  assert.ok(sameStorageAlert(alert("warn"), alert("warn")));
  assert.ok(!sameStorageAlert(alert("warn"), alert("warn", 43 * GB)));
  assert.ok(!sameStorageAlert(alert("warn"), null));
  const empty = {};
  assert.equal(withStorageAlert(empty, "vm", OLD), empty, "an engine without the field changes nothing");
  const one = withStorageAlert(empty, "vm", { storage_status: { level: "warn", used_bytes: 42 * GB, quota_bytes: 50 * GB, source: "quota" } });
  assert.deepEqual(one, { vm: alert("warn") });
  assert.equal(withStorageAlert(one, "vm", { storage_status: { level: "warn", used_bytes: 42 * GB, quota_bytes: 50 * GB, source: "quota" } }), one, "same reading, same object");
  assert.deepEqual(withStorageAlert(one, "vm", null), {}, "no answer field: forgotten");
  // Cerrado en `warn`: sigue cerrado mientras siga en `warn`; al cambiar de nivel se olvida.
  const closed = { vm: "warn" } as const;
  assert.equal(keepDismissed(closed, { vm: alert("warn") }), closed);
  assert.deepEqual(keepDismissed(closed, { vm: alert("critical") }), {});
  assert.deepEqual(keepDismissed(closed, {}), {}, "a machine that stops saying is forgotten too");
});

test("disks: the list reads as before; another shape is no disks, never a crash", () => {
  assert.equal(disksOf(OLD.storage).length, 1);
  assert.deepEqual(disksOf(undefined), []);
  assert.deepEqual(disksOf({ level: "full" } as never), []);
});

test("the store keeps the last level per machine and forgets it on ok, absence or power off", () => {
  forgetStorage();
  assert.equal(storageAlertOn("vm"), null);
  noteStorage("vm", { ...OLD, storage_status: { level: "full" } });
  assert.equal(storageAlertOn("vm")?.level, "full");
  assert.equal(storageAlertOn("other"), null);
  assert.equal(storageAlertOn(null), null);
  noteStorage("vm", { storage_status: { level: "ok" } });
  assert.equal(storageAlertOn("vm")?.level, "ok");
  noteStorage("vm", OLD);
  assert.equal(storageAlertOn("vm"), null, "an engine that stops sending the field clears it");
  noteStorage("vm", { storage_status: { level: "warn" } });
  noteStorage("vm", null);
  assert.equal(storageAlertOn("vm"), null);
  forgetStorage();
});
