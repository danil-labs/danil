/**
 * Prueba de regresión: en la web (beta.danil.ai), al enviar `send_message` a una
 * tarea en un workspace con ≥2 máquinas, `sessionsChanged` marca esa máquina en
 * `freshSessions`. El siguiente `list_live_sessions` entra en `gatherAvailable`,
 * donde la otra máquina ya tiene `previousSlice` con `has: true` y resuelve en 0 ms
 * omitiendo por completo a la máquina que recibió el mensaje y sin marcar su
 * pestaña en `unconfirmedOpen`. `pestanas.sync` cierra entonces la pestaña activa
 * y `desk-strip.ts` llama a `irAlBlanco()` (home de nueva tarea).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MachineState } from "@terminus/computers";
import { Fleet, type Link, type MachineInfo } from "@terminus/fleet";
import "../helpers/catalog.ts";
import { createRouter, unconfirmedOpen } from "../../../../packages/features/machines/src/queries/router.ts";
import { createTabs } from "../../../../packages/ui/src/lib/tabs.ts";

type Args = Record<string, unknown>;
type Call = { command: string; args: Args; workspace: string | null };

function fakeLink(
  answers: Record<string, unknown>,
  initial: MachineState = "online",
) {
  let state = initial;
  const calls: Call[] = [];
  const listeners = new Set<(s: MachineState) => void>();
  const answer = (command: string, args: Args) => {
    const a = answers[command];
    return typeof a === "function" ? (a as (x: Args) => unknown)(args) : a;
  };
  const link: Link & { calls: Call[] } = {
    calls,
    state: () => state,
    call(_id, command, workspace, _folder, args) {
      calls.push({ command, workspace, args: args as Args });
      if (state !== "online") return Promise.reject({ code: "machine_off" });
      if (answers[command] === undefined) return Promise.reject({ code: "command" });
      const value = answer(command, args as Args);
      return Promise.resolve(value).then((resolved) => ({ value: resolved, cached: null }));
    },
    onState: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    onEvents: () => () => {},
    subscribe() {},
    start() {},
    close() {},
  };
  return link;
}

const VM: MachineInfo = { id: "cmp_vm", name: "Danil VM", wakes: true };
const MAC: MachineInfo = { id: "cmp_mac", name: "Mac de Ana", wakes: false };
const REGISTRY = [
  {
    id: "w",
    name: "Producto",
    computers: ["cmp_vm", "cmp_mac"],
    projects: [],
    settings: null,
    created_at: "2026-10-01T00:00:00Z",
  },
];
const row = (id: string, title = id) => ({ id, title, updated_at: 1 });

test("web send_message with freshSessions must not drop the active task's machine or close its tab", async () => {
  let holdVmSessions = false;
  let releaseVmSessions!: () => void;

  const vm = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: () => {
      if (!holdVmSessions) return [row("t1", "Tarea en VM")];
      return new Promise((resolve) => {
        releaseVmSessions = () => resolve([row("t1", "Tarea en VM")]);
      });
    },
    send_message: "t1",
  });
  const mac = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: [row("t2", "Tarea en Mac")],
  });

  const fleet = new Fleet({
    self: null,
    connect: (info) => (info.id === VM.id ? vm : mac),
    deadlines: { read: 2_000, action: 2_000, intent: 2_000 },
  });
  fleet.setMachines([VM, MAC]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
    registry: async () => REGISTRY as never,
  });

  try {
    // 1. Carga inicial en beta.danil.ai: ambas máquinas tienen su slice en caché.
    await router.handle("list_workspaces");
    const initial = (await router.handle("list_live_sessions", {
      project: "p1",
      open: ["cmp_vm~t1"],
    })) as { id: string; title: string }[];
    assert.deepEqual(
      initial.map((r) => r.id).sort(),
      ["cmp_mac~t2", "cmp_vm~t1"],
      "initial load has tasks from both machines",
    );

    // 2. La persona tiene abierta la pestaña `cmp_vm~t1` (igual que en desk-strip.ts + clone-folder.ts).
    const pestanas = createTabs();
    pestanas.ensure({ id: "cmp_vm~t1", project: "p1", titulo: "Tarea en VM" });
    pestanas.activate("cmp_vm~t1");
    const pedidas = new Map<string, Set<string>>();
    const initialUnconfirmed = new Set(unconfirmedOpen(initial));
    pedidas.set("p1", new Set(["cmp_vm~t1"].filter((id) => !initialUnconfirmed.has(id))));

    // 3. Envía un mensaje a la tarea `cmp_vm~t1`: `sessionsChanged` mete a `cmp_vm` en `freshSessions`.
    const sent = await router.handle(
      "send_message",
      { project: "p1", session: "cmp_vm~t1", prompt: "hola" },
      { headers: { "x-terminus-machine": "cmp_vm" } },
    );
    assert.equal(sent, "cmp_vm~t1");

    // 4. El siguiente `list_live_sessions` llega mientras el relay de `cmp_vm` todavía no responde.
    holdVmSessions = true;
    const afterSend = (await router.handle("list_live_sessions", {
      project: "p1",
      open: ["cmp_vm~t1"],
    })) as { id: string; title: string }[];

    // Replicamos el paso exacto de clone-folder.ts:113-115 + desk-strip.ts:86-110.
    const sinConfirmar = new Set(unconfirmedOpen(afterSend));
    pedidas.set("p1", new Set(["cmp_vm~t1"].filter((id) => !sinConfirmar.has(id))));
    const sinPedir = (id: string) => !pedidas.get("p1")?.has(id);

    const delanteAntes = pestanas.active();
    pestanas.sync((id) => {
      const found = afterSend.find((r) => r.id === id);
      if (found) return { project: "p1", titulo: found.title };
      const kept = sinPedir(id) && pestanas.open().find((p) => p.session === id);
      return kept ? { project: kept.project, titulo: "" } : null;
    });
    const fueAlBlanco =
      delanteAntes !== null && !pestanas.open().some((p) => p.id === delanteAntes);

    // 5. Expectativa de regresión: o viene la fila de `cmp_vm~t1`, o queda sin confirmar,
    //    pero NUNCA puede cerrarse la pestaña activa ni mandar a `irAlBlanco()`.
    assert.equal(
      fueAlBlanco,
      false,
      `active tab cmp_vm~t1 was closed and redirected to new-task home (rows=${JSON.stringify(afterSend.map((r) => r.id))}, unconfirmed=${JSON.stringify([...sinConfirmar])})`,
    );
    assert.equal(pestanas.active(), "cmp_vm~t1");
    assert.ok(
      afterSend.some((r) => r.id === "cmp_vm~t1") || sinConfirmar.has("cmp_vm~t1"),
      "either the previous slice of cmp_vm is kept while fresh read is in flight, or its open tabs are marked unconfirmed",
    );
  } finally {
    releaseVmSessions?.();
    router.close();
  }
});

test("web send_message with freshSessions returns the updated list promptly when the target machine responds", async () => {
  let vmRows = [row("t1", "Antes")];
  const vm = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: () => new Promise((resolve) => setTimeout(() => resolve(vmRows), 25)),
    send_message: () => {
      vmRows = [row("t1", "Actualizada")];
      return "t1";
    },
  });
  const mac = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: [row("t2", "Tarea en Mac")],
  });
  const fleet = new Fleet({
    self: null,
    connect: (info) => (info.id === VM.id ? vm : mac),
    deadlines: { read: 2_000, action: 2_000, intent: 2_000 },
  });
  fleet.setMachines([VM, MAC]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
    registry: async () => REGISTRY as never,
  });

  try {
    await router.handle("list_workspaces");
    await router.handle("list_live_sessions", { project: "p1", open: ["cmp_vm~t1"] });
    await router.handle(
      "send_message",
      { project: "p1", session: "cmp_vm~t1", prompt: "hola" },
      { headers: { "x-terminus-machine": "cmp_vm" } },
    );
    const started = Date.now();
    const afterSend = (await router.handle("list_live_sessions", {
      project: "p1",
      open: ["cmp_vm~t1"],
    })) as { id: string; title: string }[];
    assert.ok(Date.now() - started < 500, "resolves as soon as the fresh machine replies");
    assert.equal(afterSend.find((r) => r.id === "cmp_vm~t1")?.title, "Actualizada");
    assert.ok(afterSend.some((r) => r.id === "cmp_mac~t2"));
  } finally {
    router.close();
  }
});

test("web list_live_sessions marks open tabs of an unanswered cold machine as unconfirmed", async () => {
  let releaseVm!: () => void;
  const vm = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: () =>
      new Promise((resolve) => {
        releaseVm = () => resolve([row("t1", "Tarea fría en VM")]);
      }),
  });
  const mac = fakeLink({
    list_workspaces: { workspaces: [{ id: "w" }], active: "w" },
    list_live_sessions: [row("t2", "Tarea en Mac")],
  });
  const fleet = new Fleet({
    self: null,
    connect: (info) => (info.id === VM.id ? vm : mac),
    deadlines: { read: 2_000, action: 2_000, intent: 2_000 },
  });
  fleet.setMachines([VM, MAC]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
    registry: async () => REGISTRY as never,
  });

  try {
    await router.handle("list_workspaces");
    const rows = (await router.handle("list_live_sessions", {
      project: "p1",
      open: ["cmp_vm~t1"],
    })) as { id: string }[];
    assert.deepEqual(rows.map((r) => r.id), ["cmp_mac~t2"]);
    assert.deepEqual(
      unconfirmedOpen(rows),
      ["cmp_vm~t1"],
      "open tab on the unanswered cold machine stays unconfirmed so desk-strip does not close it",
    );
  } finally {
    releaseVm?.();
    router.close();
  }
});
