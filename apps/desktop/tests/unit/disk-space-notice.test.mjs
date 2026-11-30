/**
 * El aviso de disco en la ventana montada (plan «disco lleno» E4), con el motor
 * simulado: `machine_resources.storage_status` todavía no lo publica ningún
 * motor. Sin el campo no se pinta nada; `warn` se cierra, `critical` se queda y
 * `full`, además, se dice en la tarea en lugar del indicador de trabajo.
 *
 * Con `DISK_P0_DUMP=<carpeta>`, guarda el HTML montado de cada nivel para las
 * capturas (receta de la memoria del proyecto: CSS de `dist/`).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { HOME, SAME, open, openTask, row, until } from "../helpers/desktop-account.mjs";

const GB = 1024 ** 3;
const USED = { warn: 42, critical: 47, full: 50 };
const resources = (level) => ({
  measured_at: Date.now(),
  storage: [{ id: "/", label: "/", total_bytes: 500 * GB, free_bytes: 400 * GB, available_bytes: 400 * GB, terminus_bytes: null, attribution: "unknown" }],
  ...(level ? { storage_status: { level, used_bytes: USED[level] * GB, quota_bytes: 50 * GB, source: "quota" } } : {}),
});

async function mount(name, level) {
  const state = { level, active: false };
  const fixture = await open(name, { computers: [HOME], extra: {
    machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["machine_usage_v1"] }],
    list_workspaces: () => ({ workspaces: [SAME], active: "w", machine_resources: resources(state.level) }),
    list_active_turns: () => (state.active ? ["t1"] : []),
    list_live_sessions: () => [{ ...row("t1", "Informe trimestral"), turns: 1 }],
    load_session: () => ({ id: "t1", provider: "codex", turns: [{ role: "user", id: "u1", text: "Prepara el informe trimestral" }] }),
  } });
  return { ...fixture, state };
}

const notice = (doc) => doc.querySelector("[data-storage-notice]");

function dump(fixture, level) {
  const dir = process.env.DISK_P0_DUMP;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `desktop-${level}.html`), `<!doctype html>\n${fixture.doc.documentElement.outerHTML}`);
}

test("an engine without the storage level paints nothing", async () => {
  const fixture = await mount("disk-none", null);
  try {
    await until(() => fixture.native("list_workspaces").length > 0);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(notice(fixture.doc), null);
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("warn: a discreet notice with usage and quota that closes for the session", async () => {
  const fixture = await mount("disk-warn", "warn");
  try {
    assert.ok(await until(() => notice(fixture.doc)), "the warn notice appears");
    const toast = notice(fixture.doc);
    assert.equal(toast.dataset.storageNotice, "warn");
    assert.equal(toast.getAttribute("role"), "status");
    assert.match(toast.textContent, /Tu máquina se está quedando sin espacio: 42\.0 GB de 50\.0 GB/);
    dump(fixture, "warn");
    const close = toast.querySelector('button[aria-label]');
    assert.ok(close, "warn can be dismissed");
    close.click();
    assert.ok(await until(() => !notice(fixture.doc)), "dismissed for the session");
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("critical: a persistent notice without a close button", async () => {
  const fixture = await mount("disk-critical", "critical");
  try {
    assert.ok(await until(() => notice(fixture.doc)));
    const toast = notice(fixture.doc);
    assert.equal(toast.dataset.storageNotice, "critical");
    assert.equal(toast.getAttribute("role"), "alert");
    assert.match(toast.textContent, /Tu máquina casi no tiene espacio: 47\.0 GB de 50\.0 GB/);
    assert.equal(toast.querySelector("button"), null, "critical cannot be dismissed");
    dump(fixture, "critical");
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("full: the working task says there is no space instead of the spinner", async () => {
  const fixture = await mount("disk-full", "full");
  try {
    assert.ok(await until(() => fixture.doc.querySelector('[data-sesion="t1"]')));
    await openTask(fixture.app, "t1");
    fixture.state.active = true;
    fixture.app.emit("chat", { session: "t1", workspace: "w", kind: "started", text: "" });
    assert.ok(await until(() => notice(fixture.doc)), "the full notice appears");
    assert.match(notice(fixture.doc).textContent, /Tu máquina no tiene espacio\. Estamos liberando espacio\./);
    const thread = () => fixture.doc.querySelector("[data-chat-thread]");
    assert.ok(await until(() => (thread()?.textContent ?? "").includes("Tu máquina no tiene espacio. Estamos liberando espacio.")), "the task says why it does not advance");
    assert.equal(thread().querySelector(".activity-caption-running"), null, "and the working indicator is gone");
    dump(fixture, "full");
    // Al volver el espacio, vuelve el indicador normal.
    fixture.state.level = "ok";
    fixture.app.emit("machine-usage", {});
    assert.ok(await until(() => !notice(fixture.doc)), "ok clears the notice");
    assert.ok(await until(() => !(thread()?.textContent ?? "").includes("Estamos liberando espacio")));
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});
