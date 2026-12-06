import assert from "node:assert/strict";
import test from "node:test";
import { Fleet, type Link } from "../../../../packages/features/machines/src/model/fleet/index.ts";
import type { Machine } from "../../../../packages/platform-client/src/machines.ts";
import { type ContextRow, windowContext } from "../../../../packages/session/src/window-context.ts";

type Reply = { kind: "ok"; value: Machine[] } | { kind: "error"; status: number | null; code?: string } | { kind: "unavailable"; status: number } | { kind: "unauthorized" } | { kind: "license" };
const machine = (id: string, org: string) => ({ machine_id: id, organization_id: org, name: id, state: "running", connection: "connected" }) as unknown as Machine;

/** Dos organizaciones con una máquina cada una, la flota de la ventana y cuántos sockets abre y cierra. */
function setup() {
  const status = { state: "connected", sessions: [{ family: "s", sub: "u", email: null, contexts: [{ context_id: "p", org: "org_p", org_name: "P", plan: "pro" }, { context_id: "x", org: "org_x", org_name: "X", plan: "pro" }] }] };
  const groups = () => status.sessions.flatMap((f) => f.contexts.map((c) => ({ context: c.context_id, org: c.org, name: c.org_name, plan: c.plan })));
  const replies: Record<string, Reply> = { p: { kind: "ok", value: [machine("m_p", "org_p")] }, x: { kind: "ok", value: [machine("m_x", "org_x")] } };
  let opened = 0;
  let closed = 0;
  const link = (): Link => {
    opened++;
    return { state: () => "online", call: async () => ({ value: null, cached: null }), onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close: () => { closed++; } };
  };
  const fleet = new Fleet({ self: null, storage: null, connect: link });
  let sessionStatus: unknown = status;
  // La organización que se está viendo: solo la suya se pide en cada vuelta (`force` pide todas).
  let viewing = "p";
  const scope = windowContext({ sessions: { handle: async () => sessionStatus }, groups, fallback: () => viewing, active: () => viewing,
    factory: (context) => ({ list: async () => replies[context] }) as never, fleet: () => fleet, revision: () => {} });
  /** Lo que hace `update` de `window.tsx` con cada vuelta: la flota toma las filas del inventario. */
  const poll = async (force = false) => {
    const inventory = await scope.inventory(undefined, { force });
    if (!inventory) return null; // `window.tsx` conserva la flota sin estado de sesión
    const rows: ContextRow[] = inventory.answer.kind === "ok" ? inventory.rows : [];
    if (inventory.answer.kind === "ok") fleet.setMachines(rows.map(({ machine: m, group }) => ({ id: m.machine_id, name: m.machine_id, wakes: false, context: group.context })));
    return rows.map((r) => `${r.group.context}/${r.machine.machine_id}`);
  };
  return { replies, poll, fleet, sockets: () => ({ opened, closed }), setStatus: (next: unknown) => { sessionStatus = next; }, view: (context: string) => { viewing = context; } };
}

test("a context whose machine list fails transiently keeps its machines and their sockets", async () => {
  const { replies, poll, sockets, view } = setup();
  assert.deepEqual(await poll(), ["p/m_p"]);
  view("x");
  assert.deepEqual(await poll(), ["p/m_p", "x/m_x"], "opening x reads it; p keeps what it read");
  assert.deepEqual(sockets(), { opened: 2, closed: 0 });
  for (const failure of [{ kind: "error", status: 503 }, { kind: "error", status: 429 }, { kind: "error", status: 408 }, { kind: "error", status: null }] as Reply[]) {
    replies.x = failure;
    assert.deepEqual(await poll(), ["p/m_p", "x/m_x"], `${JSON.stringify(failure)} keeps x's last answer`);
  }
  assert.deepEqual(sockets(), { opened: 2, closed: 0 }, "no socket, ticket or reread for a partial poll");
});

test("a context's machines leave when it answers without them, refuses for good or leaves the set", async () => {
  const { replies, poll, sockets, fleet, view } = setup();
  await poll();
  view("x");
  await poll();
  replies.x = { kind: "ok", value: [] };
  assert.deepEqual(await poll(), ["p/m_p"], "answered without them");
  assert.deepEqual(sockets(), { opened: 2, closed: 1 });
  replies.x = { kind: "ok", value: [machine("m_x", "org_x")] };
  await poll();
  replies.x = { kind: "license" };
  assert.deepEqual(await poll(), ["p/m_p"], "a definitive refusal drops them");
  for (const failure of [{ kind: "error", status: 403 }, { kind: "unavailable", status: 404 }] as Reply[]) {
    replies.x = { kind: "ok", value: [machine("m_x", "org_x")] };
    await poll(true);
    replies.x = failure;
    assert.deepEqual(await poll(), ["p/m_p"], `${JSON.stringify(failure)} is not a failure that passes on its own`);
  }
  replies.x = { kind: "ok", value: [machine("m_x", "org_x")] };
  await poll(true);
  replies.x = { kind: "unauthorized" };
  assert.deepEqual(await poll(), ["p/m_p"], "a 401 of its own drops them");
  replies.x = { kind: "ok", value: [machine("m_x", "org_x")] };
  await poll();
  replies.x = { kind: "error", status: 503 };
  fleet.pruneContexts(["p"]);
  assert.equal(fleet.has("m_x", "x"), false, "a context that left the set closes its machines");
});

test("a failed session-status read returns no inventory, and the window (as `update` does) keeps the whole fleet", async () => {
  const { poll, sockets, setStatus, fleet, view } = setup();
  await poll();
  view("x");
  await poll();
  setStatus(null);
  assert.equal(await poll(), null);
  assert.equal(fleet.machines().length, 2);
  assert.deepEqual(sockets(), { opened: 2, closed: 0 });
});

test("only the organization being viewed is read; the others keep what was read and are read when opened", async () => {
  const lists: string[] = [];
  const status = { state: "connected", sessions: [{ family: "s", sub: "u", email: null, contexts: [{ context_id: "p", org: "org_p", org_name: "P", plan: "pro" }, { context_id: "x", org: "org_x", org_name: "X", plan: "pro" }, { context_id: "y", org: "org_y", org_name: "Y", plan: "team" }] }] };
  const groups = () => status.sessions.flatMap((f) => f.contexts.map((c) => ({ context: c.context_id, org: c.org, name: c.org_name, plan: c.plan })));
  let viewing = "x";
  const fleet = new Fleet({ self: null, storage: null, connect: () => ({ state: () => "online", call: async () => ({ value: null, cached: null }), onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {} }) });
  const scope = windowContext({ sessions: { handle: async () => status }, groups, fallback: () => viewing, active: () => viewing, fleet: () => fleet, revision: () => {},
    factory: (context) => ({ list: async () => { lists.push(context); return { kind: "ok", value: [machine(`m_${context}`, `org_${context}`)] }; } }) as never });
  const rows = async () => (await scope.inventory())?.rows.map((r) => `${r.group.context}/${r.machine.machine_id}`);
  assert.deepEqual(await rows(), ["x/m_x"]);
  assert.deepEqual(lists, ["x"]);
  viewing = "y";
  assert.deepEqual(await rows(), ["x/m_x", "y/m_y"]);
  assert.deepEqual(lists, ["x", "y"]);
});
