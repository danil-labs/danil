/**
 * El aviso de disco en la ventana montada (plan «disco lleno» E4), con el motor
 * simulado: `machine_resources.storage_status` todavía no lo publica ningún
 * motor. Sin el campo no se pinta nada. `warn` va a la pila y se cierra hasta que
 * cambie el nivel; `critical`, y `full` sin turno vivo, van en el compositor, que
 * no tapa ningún control; `full` con turno vivo lo dice la tarea en lugar del
 * indicador. `critical` y `full` marcan además el botón «Máquinas» del riel.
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
const FULL = "Tu máquina no tiene espacio. Estamos liberando espacio.";
const resources = (level) => ({
  measured_at: Date.now(),
  storage: [{ id: "/", label: "/", total_bytes: 500 * GB, free_bytes: 400 * GB, available_bytes: 400 * GB, terminus_bytes: null, attribution: "unknown" }],
  ...(level ? { storage_status: { level, used_bytes: (USED[level] ?? 10) * GB, quota_bytes: 50 * GB, source: "quota" } } : {}),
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
  /** Otro nivel: el motor lo dice y la ventana vuelve a leer (`machine-usage`), como haría el sondeo de cada minuto. */
  const set = (next) => { state.level = next; fixture.app.emit("machine-usage", {}); };
  return { ...fixture, state, set };
}

const toast = (doc) => doc.querySelector("[data-storage-toast]");
const note = (doc) => doc.querySelector("[data-storage-note]");
const rail = (doc) => doc.querySelector("[data-storage-level]");
const thread = (doc) => doc.querySelector("[data-chat-thread]");

function dump(fixture, level) {
  const dir = process.env.DISK_P0_DUMP;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `desktop-${level}.html`), `<!doctype html>\n${fixture.doc.documentElement.outerHTML}`);
}

async function live(fixture) {
  assert.ok(await until(() => fixture.doc.querySelector('[data-sesion="t1"]')));
  await openTask(fixture.app, "t1");
  fixture.state.active = true;
  fixture.app.emit("chat", { session: "t1", workspace: "w", kind: "started", text: "" });
}

test("an engine without storage_status paints nothing", async () => {
  const fixture = await mount("disk-none", null);
  try {
    await until(() => fixture.native("list_workspaces").length > 0);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(toast(fixture.doc), null);
    assert.equal(note(fixture.doc), null);
    assert.equal(rail(fixture.doc), null);
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("warn: a discreet toast with usage and quota; closed, it comes back when the level changes and returns", async () => {
  const fixture = await mount("disk-warn", "warn");
  try {
    assert.ok(await until(() => toast(fixture.doc)), "the warn toast appears");
    assert.match(toast(fixture.doc).textContent, /Tu máquina se está quedando sin espacio: 42\.0 GB de 50\.0 GB/);
    assert.equal(note(fixture.doc), null, "warn does not go to the composer");
    assert.equal(rail(fixture.doc), null, "nor to the rail");
    dump(fixture, "warn");
    toast(fixture.doc).querySelector("button[aria-label]").click();
    assert.ok(await until(() => !toast(fixture.doc)), "closed");
    fixture.set("warn");
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(toast(fixture.doc), null, "still closed while the level stays warn");
    fixture.set("critical");
    assert.ok(await until(() => note(fixture.doc)?.dataset.storageNote === "critical"));
    assert.equal(toast(fixture.doc), null, "critical never goes to the stack");
    fixture.set("warn");
    assert.ok(await until(() => toast(fixture.doc)), "back to warn after a change: the toast returns");
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("critical: a note in the composer and the rail dot, nothing over the controls", async () => {
  const fixture = await mount("disk-critical", "critical");
  try {
    assert.ok(await until(() => note(fixture.doc)), "the composer says it");
    assert.equal(note(fixture.doc).dataset.storageNote, "critical");
    assert.match(note(fixture.doc).textContent, /Tu máquina casi no tiene espacio: 47\.0 GB de 50\.0 GB/);
    assert.ok(note(fixture.doc).closest("form"), "inside the composer, in the flow");
    assert.equal(note(fixture.doc).querySelector("button"), null, "cannot be dismissed");
    assert.equal(toast(fixture.doc), null, "no toast over the send button");
    assert.equal(rail(fixture.doc)?.dataset.storageLevel, "critical");
    assert.match(rail(fixture.doc).getAttribute("title"), /casi no tiene espacio/);
    dump(fixture, "critical");
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("full with a live turn: the task says there is no space instead of the spinner", async () => {
  const fixture = await mount("disk-full", "full");
  try {
    await live(fixture);
    assert.ok(await until(() => (thread(fixture.doc)?.textContent ?? "").includes(FULL)), "the task says why it does not advance");
    assert.equal(thread(fixture.doc).querySelector(".activity-caption-running"), null, "and the working indicator is gone");
    assert.equal(note(fixture.doc), null, "the turn already says it: not twice");
    assert.equal(toast(fixture.doc), null);
    assert.equal(rail(fixture.doc)?.dataset.storageLevel, "full");
    dump(fixture, "full");
    fixture.set("ok");
    assert.ok(await until(() => !(thread(fixture.doc)?.textContent ?? "").includes(FULL)), "ok brings the normal indicator back");
    assert.ok(await until(() => !rail(fixture.doc)));
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});

test("full without a live turn: no phrase in the thread, the composer says it", async () => {
  const fixture = await mount("disk-full-idle", "full");
  try {
    assert.ok(await until(() => fixture.doc.querySelector('[data-sesion="t1"]')));
    await openTask(fixture.app, "t1");
    assert.ok(await until(() => note(fixture.doc)?.dataset.storageNote === "full"));
    assert.match(note(fixture.doc).textContent, /Tu máquina no tiene espacio\. Estamos liberando espacio\./);
    assert.ok(!(thread(fixture.doc)?.textContent ?? "").includes(FULL), "no turn, no phrase in the thread");
    dump(fixture, "full-idle");
    assert.deepEqual(fixture.app.failures, []);
  } finally { fixture.app.w.close(); }
});
