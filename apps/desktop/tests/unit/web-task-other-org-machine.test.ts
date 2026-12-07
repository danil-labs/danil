/**
 * Reproduction (production bug, «Algo falló: unknown_machine: mch_…»): a person with three
 * organizations; the active one (`default_context` of the session set) is `p`. A task lives on the
 * staff VM `m_x` of organization `x`, where the person is also a member. The web lists only the active
 * organization's machines (ADR «una organización activa, un contexto»), so the fleet has no member for (`m_x`, `x`) and the send
 * of a concrete task fails with `unknown_machine` before anything reaches the machine.
 *
 * The rule (design «la máquina de una tarea se resuelve por la tarea»): loading only the active organization must
 * not break opening or using a concrete task. The task's machine is resolved with one read of its own context and
 * pinned (`Fleet.pin`); the relay pool and ticket claims accept it; leaving it releases the pin and closes the link.
 *
 *   node --test apps/desktop/tests/unit/web-task-other-org-machine.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { Fleet, type Link } from "../../../../packages/features/machines/src/model/fleet/index.ts";
import { createContextRelayPool } from "../../../../packages/features/machines/src/queries/context-relay-pool.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { createTaskMachineResolver, membershipLost } from "../../../../packages/features/machines/src/queries/task-machine.ts";
import { createTicketClaims } from "../../../../packages/features/machines/src/queries/ticket-claims.ts";
import type { Machine } from "../../../../packages/platform-client/src/machines.ts";
import { type ContextRow, windowContext } from "../../../../packages/session/src/window-context.ts";

const machine = (id: string, org: string) => ({ machine_id: id, organization_id: org, name: id, state: "running", connection: "connected" }) as unknown as Machine;
const ORGS = [["p", "org_p"], ["x", "org_x"], ["y", "org_y"]] as const;

/** `window.tsx` in miniature: the session set, the inventory of the viewed organization, the pool and the router. */
function web() {
  const status = { state: "connected", sessions: [{ family: "s", sub: "u", email: null, contexts: ORGS.map(([context_id, org]) => ({ context_id, org, org_name: org, plan: "pro" })) }] };
  const groups = () => status.sessions.flatMap((f) => f.contexts.map((c) => ({ context: c.context_id, org: c.org, name: c.org_name, plan: c.plan })));
  const listed: string[] = [];
  // `m_s`: la misma máquina física registrada en p y en x (SEC-3 (a)).
  const replies: Record<string, Machine[]> = { p: [machine("m_p", "org_p"), machine("m_s", "org_p")], x: [machine("m_x", "org_x"), machine("m_s", "org_x"), { ...machine("m_n", "org_x"), organization_id: null } as Machine], y: [machine("m_y", "org_y")] };
  const sent: { machine: string; context: string | undefined; command: string }[] = [];
  let viewing = "p";
  // Como `window.tsx`: la activa, o la máquina que fija una tarea abierta con el contexto de su organización.
  const onlyActive = (context?: string, machine?: string) => !!context && (context === viewing || (!!machine && fleet.pinned(machine, context)));
  const pool = createContextRelayPool(undefined, undefined, onlyActive);
  const claims = createTicketClaims(onlyActive);
  const tickets: string[] = [];
  const ticketReply: { value: unknown } = { value: { kind: "ok", value: {} } };
  const listReply: Record<string, unknown> = {};
  const linksClosed: string[] = [];
  /** Retiene la lectura bajo demanda (carreras con `release`). */
  const listGate: { value: Promise<void> } = { value: Promise.resolve() };
  // Como `getAdmission` de `window.tsx`: un 401/403 del ticket de una máquina fijada de otra organización la desfija.
  const admit = (info: { id: string; context?: string }) => void claims.admission(info.id, info.context, async () => { tickets.push(`${info.context}/${info.id}`); return ticketReply.value as never; })
    .then((reply) => { if (membershipLost(reply) && info.context && info.context !== viewing) taskMachines.revoke({ machine: info.id, context: info.context }); });
  const fleet: Fleet = new Fleet({ self: null, storage: null, onPin: () => pool.sync(), connect: (info) => pool.link(info.id, (): Link => (admit(info), {
    state: () => "online", start() {}, close() { linksClosed.push(`${info.context}/${info.id}`); }, subscribe() {}, onState: () => () => {}, onEvents: () => () => {},
    async call(_id, command) {
      sent.push({ machine: info.id, context: info.context, command });
      return { value: command === "send_message" ? "turn-1" : [], cached: null };
    },
  }), {}, info.context) });
  const scope = windowContext({ sessions: { handle: async () => status }, groups, fallback: () => viewing, active: () => viewing,
    factory: (context) => ({ list: async () => { listed.push(context); return { kind: "ok", value: replies[context] }; } }) as never, fleet: () => fleet, revision: () => {} });
  /** What `update()` in `window.tsx` does with each round: the fleet takes the inventory rows. */
  const refresh = async () => {
    const inventory = await scope.inventory();
    const rows: ContextRow[] = inventory?.answer.kind === "ok" ? inventory.rows : [];
    fleet.setMachines(rows.map(({ machine: m, group }) => rowInfo(m, group.context)), { answered: inventory?.answered });
  };
  const rowInfo = (m: Machine, context: string) => ({ id: m.machine_id, name: m.machine_id, wakes: true, kind: "organization", organizationId: m.organization_id ?? null, context });
  const taskMachines = createTaskMachineResolver({ fleet: () => fleet, orgOf: (context) => scope.info(context)?.org ?? null,
    list: async (context) => { listed.push(context); await listGate.value; return (listReply[context] ?? { kind: "ok", value: replies[context] }) as never; }, infoOf: rowInfo,
    usable: (target) => onlyActive(target.context, target.machine) });
  const router = createRouter({ self: null, native: null, fleet, contextInfo: (context) => scope.routing(context), deliver: () => {}, resolveMachine: (target) => taskMachines.resolve(target) });
  /** Lo que dice el conjunto de sesiones; un contexto que sale de él (la persona dejó la organización). */
  const leave = (context: string) => { status.sessions[0].contexts = status.sessions[0].contexts.filter((c) => c.context_id !== context); fleet.pruneContexts(groups().map((g) => g.context)); };
  return { fleet, router, refresh, listed, sent, tickets, taskMachines, pool, ticketReply, listReply, linksClosed, leave, listGate, view: (context: string) => { viewing = context; taskMachines.release((pin) => pin.context === context); pool.sync(); } };
}

const taskOptions = (context: string, machine: string, workspace: string) => ({ headers: { "x-danil-context": context, "x-terminus-machine": machine, "x-terminus-workspace": workspace } });
const codeOf = (error: unknown) => (error as { detail?: unknown; code?: unknown })?.detail ?? (error as { code?: unknown })?.code;

test("boot reads only the active organization (requests gate precondition, green today)", async () => {
  const { fleet, refresh, listed } = web();
  await refresh();
  assert.deepEqual(listed, ["p"], "inactive organizations get zero requests at boot");
  assert.equal(fleet.has("m_p", "p"), true);
  assert.equal(fleet.has("m_x", "x"), false, "the staff VM of org x is not a fleet member");
});

test("a task whose machine belongs to a non-active organization of the person resolves it with one read and sends", async () => {
  const { router, refresh, sent } = web();
  await refresh();
  // The task carries its own organization and machine (captured task options keep their context, see
  // context-router.test.ts «captured task options retain their context after the active organization changes»).
  const send = router.handle("send_message", { project: "", session: "s1", prompt: "hola" }, taskOptions("x", "m_x", "w_x"));
  const outcome = await send.then(() => null, (error: unknown) => codeOf(error));
  assert.notEqual(outcome, "unknown_machine", "a concrete task on a machine of one of the person's organizations must not fail with unknown_machine");
  assert.deepEqual(sent.filter((s) => s.command === "send_message"), [{ machine: "m_x", context: "x", command: "send_message" }], "the message reaches the task's own machine through its own organization's context");
});

test("opening the task's organization and sending before its inventory lands waits for one read instead of failing", async () => {
  const { router, refresh, sent, view, listed } = web();
  await refresh();
  // The window switches to the task's organization (window-session posts identity/organizations/select);
  // the send leaves before `refresh()` has read the new organization's machines.
  view("x");
  const outcome = await router.handle("send_message", { project: "", session: "s1", prompt: "hola" }, taskOptions("x", "m_x", "w_x")).then(() => null, (error: unknown) => codeOf(error));
  assert.notEqual(outcome, "unknown_machine", "the send waits for (or triggers) one targeted read of the task's organization instead of failing");
  assert.ok(listed.filter((c) => c === "x").length <= 1, "at most one targeted read of the task's organization, and only on miss");
  assert.equal(sent.filter((s) => s.command === "send_message" && s.machine === "m_x").length, 1);
});

test("the pinned machine gets exactly one read and one ticket, survives a reread of the active org, and leaving releases its link", async () => {
  const { fleet, router, refresh, listed, tickets, taskMachines, linksClosed } = web();
  await refresh();
  await router.handle("send_message", { project: "", session: "s1", prompt: "uno" }, taskOptions("x", "m_x", "w_x"));
  await router.handle("send_message", { project: "", session: "s1", prompt: "dos" }, taskOptions("x", "m_x", "w_x"));
  assert.deepEqual(listed, ["p", "x"], "boot reads p; the task reads x once, only on miss");
  assert.deepEqual(tickets.filter((t) => t.startsWith("x/")), ["x/m_x"], "one ticket, with x's context, for the pinned machine's link");
  await refresh();
  assert.equal(fleet.has("m_x", "x"), true, "rereading p does not drop the task's pinned machine");
  assert.deepEqual(listed, ["p", "x", "p"], "the reread still only asks for p");
  taskMachines.release();
  assert.equal(fleet.pinned("m_x", "x"), false);
  assert.ok(linksClosed.includes("x/m_x"), "releasing closes the non-active org's link");
  // The task calls again: it is pinned again from the row it already has, without another read.
  await router.handle("send_message", { project: "", session: "s1", prompt: "tres" }, taskOptions("x", "m_x", "w_x"));
  assert.equal(fleet.pinned("m_x", "x"), true);
  assert.deepEqual(listed, ["p", "x", "p"]);
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("fail-closed: a definitive 403 on the pinned machine's ticket unpins it at once and closes its link", async () => {
  const { fleet, router, refresh, ticketReply, linksClosed } = web();
  await refresh();
  ticketReply.value = { kind: "error", status: 403, code: "forbidden" };
  await router.handle("send_message", { project: "", session: "s1", prompt: "uno" }, taskOptions("x", "m_x", "w_x")).catch(() => {});
  await flush();
  assert.equal(fleet.pinned("m_x", "x"), false, "403 of membership unpins");
  assert.equal(fleet.has("m_x", "x"), false, "and the member is gone");
  assert.ok(linksClosed.includes("x/m_x"), "its link is closed");
});

test("fail-closed: a 401 or 403 when resolving the task's machine pins nothing", async () => {
  for (const reply of [{ kind: "unauthorized" }, { kind: "error", status: 403 }]) {
    const { fleet, router, refresh, listReply, sent } = web();
    await refresh();
    listReply.x = reply;
    const outcome = await router.handle("send_message", { project: "", session: "s1", prompt: "uno" }, taskOptions("x", "m_x", "w_x")).then(() => null, (e: unknown) => codeOf(e));
    assert.notEqual(outcome, null, "the send fails");
    assert.equal(fleet.pinned("m_x", "x"), false);
    assert.equal(sent.length, 0, "nothing reaches the machine");
  }
});

test("fail-closed: the context leaving the session set or logout (release all) unpins and closes the link; a reopen resolves again", async () => {
  const { fleet, router, refresh, leave, linksClosed, taskMachines } = web();
  await refresh();
  await router.handle("send_message", { project: "", session: "s1", prompt: "uno" }, taskOptions("y", "m_y", "w_y"));
  assert.equal(fleet.pinned("m_y", "y"), true);
  leave("y");
  assert.equal(fleet.pinned("m_y", "y"), false, "the context left the session set");
  assert.equal(fleet.has("m_y", "y"), false);
  assert.ok(linksClosed.includes("y/m_y"));
  assert.deepEqual(taskMachines.held(), [], "the resolver forgets it too");
  await router.handle("send_message", { project: "", session: "s1", prompt: "dos" }, taskOptions("x", "m_x", "w_x"));
  assert.equal(fleet.pinned("m_x", "x"), true);
  // Logout: `window.tsx` `close()` releases every pin.
  taskMachines.release();
  assert.equal(fleet.pinned("m_x", "x"), false);
  await refresh();
  assert.equal(fleet.has("m_x", "x"), false, "the next list of the active org drops it");
  assert.ok(linksClosed.includes("x/m_x"));
});

test("opening or pinning a task of another organization never selects that organization (no POST identity/organizations/select, default_context unchanged)", async () => {
  const requests: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { requests.push(`${init?.method ?? "GET"} ${String(input instanceof Request ? input.url : input)}`); return new Response("{}", { status: 200 }); }) as typeof fetch;
  try {
    const { router, refresh, fleet } = web();
    await refresh();
    await router.handle("send_message", { project: "", session: "s1", prompt: "uno" }, taskOptions("x", "m_x", "w_x"));
    await router.handle("list_sessions", { project: "" }, taskOptions("y", "m_y", "w_y")).catch(() => {});
    assert.equal(fleet.pinned("m_x", "x"), true);
    assert.equal(requests.filter((r) => r.includes("organizations/select")).length, 0, "no POST /v1/identity/organizations/select");
    assert.equal(router.activeContext?.() ?? null, null, "the router's active context is not moved by a task");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("SEC-3 (a): the same machine id in two organizations is two members, two tickets and two links; a task of x never rides p's link", async () => {
  const { fleet, router, refresh, tickets, sent } = web();
  await refresh();
  await router.handle("send_message", { project: "", session: "s1", prompt: "p" }, taskOptions("p", "m_s", "w_p"));
  await router.handle("send_message", { project: "", session: "s1", prompt: "x" }, taskOptions("x", "m_s", "w_x"));
  assert.equal(fleet.has("m_s", "p"), true);
  assert.equal(fleet.has("m_s", "x"), true, "two members");
  assert.deepEqual(tickets.filter((t) => t.endsWith("/m_s")).sort(), ["p/m_s", "x/m_s"], "one ticket per organization");
  assert.deepEqual(sent.filter((s) => s.machine === "m_s" && s.command === "send_message").map((s) => s.context), ["p", "x"], "each send goes through its own organization's link");
});

test("SEC-3 (c): a task of x naming a machine of p fails closed: nothing pinned, no ticket with x", async () => {
  const { fleet, router, refresh, tickets, sent } = web();
  await refresh();
  const outcome = await router.handle("send_message", { project: "", session: "s1", prompt: "x" }, taskOptions("x", "m_p", "w_x")).then(() => null, (e: unknown) => codeOf(e));
  assert.notEqual(outcome, null, "the send fails");
  assert.equal(fleet.pinned("m_p", "x"), false);
  assert.equal(fleet.has("m_p", "x"), false);
  assert.deepEqual(tickets.filter((t) => t === "x/m_p"), []);
  assert.equal(sent.filter((s) => s.context === "x").length, 0);
  // Una fila sin organización en la lista de x (personal) tampoco se fija ni pide ticket con el contexto de x.
  await router.handle("send_message", { project: "", session: "s1", prompt: "x" }, taskOptions("x", "m_n", "w_x")).catch(() => {});
  assert.equal(fleet.pinned("m_n", "x"), false);
  assert.deepEqual(tickets.filter((t) => t === "x/m_n"), []);
});

test("SEC-3 (a): a machine_unreachable refusal of one organization never decides another's ticket; machine_stopped (physical) still does", async () => {
  const claims = createTicketClaims();
  const asked: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const refusal = (code: string) => async () => { await gate; asked.push(`p:${code}`); return { kind: "error", status: 409, code } as never; };
  for (const code of ["machine_unreachable", "machine_stopped"]) {
    asked.length = 0;
    const first = claims.admission(`m_${code}`, "p", refusal(code));
    const second = claims.admission(`m_${code}`, "x", async () => { asked.push("x"); return { kind: "ok", value: {} } as never; });
    release();
    await Promise.all([first, second]);
    if (code === "machine_unreachable") assert.deepEqual(asked, [`p:${code}`, "x"], "x asks for its own ticket");
    else assert.deepEqual(asked, [`p:${code}`], "a stopped machine is stopped for every organization");
  }
});

test("a machine already in the fleet from an organization that was active before is pinned without a read and used through its own link", async () => {
  const { fleet, router, refresh, view, listed, tickets, sent } = web();
  await refresh();
  view("x");
  await refresh();
  view("p");
  await refresh();
  assert.equal(fleet.has("m_x", "x"), true, "x's rows are kept from when it was active");
  assert.equal(fleet.pinned("m_x", "x"), false);
  const before = listed.length;
  const outcome = await router.handle("send_message", { project: "", session: "s1", prompt: "x" }, taskOptions("x", "m_x", "w_x")).then(() => null, (e: unknown) => codeOf(e));
  assert.equal(outcome, null, "no machine_off: the task's machine is pinned and gets its link");
  assert.equal(listed.length, before, "no extra read: its row was already known");
  assert.equal(fleet.pinned("m_x", "x"), true);
  assert.ok(tickets.includes("x/m_x"));
  assert.deepEqual(sent.filter((s) => s.command === "send_message" && s.machine === "m_x").map((s) => s.context), ["x"]);
});

test("a release while the on-demand read is in flight pins nothing (organization change, logout)", async () => {
  const { fleet, router, refresh, taskMachines, listGate, tickets } = web();
  await refresh();
  let open!: () => void;
  listGate.value = new Promise((resolve) => { open = resolve; });
  const send = router.handle("send_message", { project: "", session: "s1", prompt: "x" }, taskOptions("x", "m_x", "w_x")).catch(() => {});
  await flush();
  taskMachines.release();
  open();
  await send;
  assert.equal(fleet.pinned("m_x", "x"), false);
  assert.deepEqual(tickets.filter((t) => t.startsWith("x/")), []);
});

test("a task whose machine is not in its organization reads /v1/machines once, not on every call", async () => {
  const { router, refresh, listed } = web();
  await refresh();
  for (let i = 0; i < 5; i++) await router.handle("load_session", { project: "", session: "s1" }, taskOptions("x", "m_gone", "w_x")).catch(() => {});
  assert.equal(listed.filter((c) => c === "x").length, 1);
});
