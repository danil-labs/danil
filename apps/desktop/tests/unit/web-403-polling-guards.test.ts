import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { FleetError } from "../../../../packages/features/machines/src/model/fleet/errors.ts";
import { Fleet } from "../../../../packages/features/machines/src/model/fleet/fleet.ts";
import { relayLink } from "../../../../packages/features/machines/src/model/fleet/fleet-types.ts";
import { classifyTicketAdmissionFailure, RelaySession, type TicketAdmissionReply } from "../../../../packages/features/machines/src/queries/relay.ts";
import { windowContext } from "../../../../packages/session/src/window-context.ts";
import { watchInboxAgents } from "../../../../packages/shell/src/shell/inbox-agents-feed.ts";

type Reply = { kind: string; status?: number | null; code?: string; value?: unknown[] };

/** Un conjunto con dos organizaciones; cada `GET /v1/machines` contesta lo que diga `replies[context]`. */
function scope(replies: Record<string, () => Reply>, hooks: { onContextState?: (context: string, expired: boolean) => void; suppressionKey?: (context: string) => string } = {}) {
  const calls: string[] = [];
  let groups = [
    { context: "ctx_A", org: "org_A", name: "A" },
    { context: "ctx_B", org: "org_B", name: "B" },
  ];
  const ctx = windowContext({
    factory: (context: string) => ({ list: async () => { calls.push(context); return replies[context]() as never; } }),
    sessions: { handle: async () => ({ state: "connected", sessions: [] }) } as never,
    groups: () => groups as never,
    // Sin organización a la vista se pide cada contexto: estas pruebas miran la supresión de cada uno.
    fallback: () => null,
    active: () => null,
    fleet: () => ({ pruneContexts: () => {} }),
    revision: () => 0,
    ...hooks,
  });
  return { ctx, calls, setGroups: (next: typeof groups) => { groups = next; } };
}

const ok = (): Reply => ({ kind: "ok", value: [] });

for (const refusal of [
  { kind: "error", status: 403, code: "workspace_selection_required" },
  { kind: "error", status: 403, code: "workspace_forbidden" },
  { kind: "error", status: 403, code: "organization_access_denied" },
  { kind: "license" },
] as Reply[]) {
  test(`inventory: ${refusal.kind} ${refusal.code ?? ""} is not asked again on periodic rounds, only with force or a new set`, async () => {
    const s = scope({ ctx_A: () => refusal, ctx_B: ok });
    await s.ctx.inventory();
    assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"], "the first round asks every context, so a definitive answer invalidates the fleet");
    s.calls.length = 0;
    const again = await s.ctx.inventory();
    assert.deepEqual(s.calls, ["ctx_B"], "the refused context is reused, not asked");
    assert.equal(again?.answer.kind, "ok", "the other organization still lists");
    assert.equal(s.ctx.allSuppressed(), false);
    s.calls.length = 0;
    await s.ctx.inventory(undefined, { force: true });
    assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"], "«Reintentar» asks again");
    s.calls.length = 0;
    s.setGroups([{ context: "ctx_B", org: "org_B", name: "B" }]);
    await s.ctx.inventory();
    s.setGroups([{ context: "ctx_A", org: "org_A", name: "A" }, { context: "ctx_B", org: "org_B", name: "B" }]);
    s.calls.length = 0;
    await s.ctx.inventory();
    assert.ok(s.calls.includes("ctx_A"), "a context that left the set and came back is asked again");
  });
}

test("inventory: a context that answers ok after force leaves suppression; transient failures are never suppressed", async () => {
  let a: () => Reply = () => ({ kind: "license" });
  const s = scope({ ctx_A: () => a(), ctx_B: () => ({ kind: "error", status: 503 }) });
  await s.ctx.inventory();
  s.calls.length = 0;
  const held = await s.ctx.inventory();
  assert.deepEqual(s.calls, ["ctx_B"], "503 is asked every round");
  assert.equal(held?.answer.kind, "license");
  a = ok;
  await s.ctx.inventory(undefined, { force: true });
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"]);
});

test("inventory: allSuppressed when every context holds a definitive refusal; clearSuppressed asks one again", async () => {
  const refused = (): Reply => ({ kind: "error", status: 403, code: "workspace_selection_required" });
  const s = scope({ ctx_A: refused, ctx_B: refused });
  await s.ctx.inventory();
  assert.equal(s.ctx.allSuppressed(), true);
  s.ctx.clearSuppressed("ctx_B");
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls, ["ctx_B"]);
});

test("inventory: another 403 (organization_selection_required, no code) is asked every round", async () => {
  const s = scope({ ctx_A: () => ({ kind: "error", status: 403, code: "organization_selection_required" }), ctx_B: () => ({ kind: "error", status: 403 }) });
  await s.ctx.inventory();
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"]);
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test("inbox agents: no request without organization or workspace, one per (org, workspace), and unrelated changes do not refetch", async () => {
  const asked: (string | null | undefined)[] = [];
  const [context, setContext] = createSignal<{ orgId: string | null; workspaceId: string | null }>({ orgId: null, workspaceId: null });
  const [refresh, setRefresh] = createSignal(0);
  const [tenSeconds, setTenSeconds] = createSignal(0);
  let agents!: () => { id: string }[];
  const dispose = createRoot((d) => {
    agents = watchInboxAgents(() => { void tenSeconds(); return { ...context() }; }, refresh, async ({ workspaceId }) => { asked.push(workspaceId); return [{ id: `a-${workspaceId}` }]; });
    return d;
  });
  await tick();
  assert.deepEqual(asked, [], "without a workspace nothing is asked (the edge would answer 403)");
  assert.deepEqual(agents(), []);
  setContext({ orgId: "org_A", workspaceId: null });
  await tick();
  assert.deepEqual(asked, []);
  setContext({ orgId: "org_A", workspaceId: "11" });
  await tick();
  assert.deepEqual(asked, ["11"]);
  assert.deepEqual(agents(), [{ id: "a-11" }]);
  // El reloj de 10 s del motor y otras señales del riel recalculan el contexto sin cambiarlo.
  for (let i = 0; i < 3; i++) setTenSeconds((n) => n + 1);
  setContext({ orgId: "org_A", workspaceId: "11" });
  await tick();
  assert.deepEqual(asked, ["11"], "the same (org, workspace) is not asked again");
  setRefresh((n) => n + 1);
  await tick();
  assert.deepEqual(asked, ["11", "11"], "danil:inbox-agents-changed asks again");
  setContext({ orgId: "org_B", workspaceId: null });
  await tick();
  assert.deepEqual(asked, ["11", "11"]);
  assert.deepEqual(agents(), [], "leaving the workspace empties the list");
  dispose();
});

/** Una sesión con ticket cuyo `POST …/tickets` contesta lo que diga `answer`, dentro de una flota. */
function ticketed(answer: () => { code: string } | null) {
  let tickets = 0;
  const sockets: { protocols?: string[] }[] = [];
  const relay = new RelaySession({
    endpoint: "wss://connect.danil.ai", computerId: "m",
    getAdmission: async () => {
      tickets++;
      const refusal = answer();
      if (refusal) throw refusal;
      return { url: "wss://connect.danil.ai/v1/machines/m/session", ticket: `t-${tickets}`, protocol: "danil.machine-session.v1" };
    },
  }, (_url, protocols) => {
    const socket = { protocol: "danil.machine-session.v1", protocols, readyState: 0, onopen: null, onclose: null, onmessage: null, onerror: null, send() {}, close() {} };
    sockets.push(socket);
    return socket as never;
  });
  const fleet = new Fleet({ connect: () => relayLink(relay as never, () => relay.state()) });
  fleet.setMachines([{ id: "m", name: "VM", wakes: false, kind: "organization", context: "ctx" } as never]);
  return { relay, fleet, tickets: () => tickets, sockets };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("409 machine_unreachable: one ticket, no 10 s loop, not a license; online in /v1/machines or Retry asks again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refusal: { code: string } | null = { code: "machine_unreachable" };
  const s = ticketed(() => refusal);
  t.after(() => s.relay.close());
  // La flota abre la sesión al recibir la máquina.
  await turn();
  assert.equal(s.tickets(), 1);
  assert.equal(s.relay.blocked(), "machine_unreachable");
  assert.equal(s.relay.state(), "offline");
  for (let i = 0; i < 12; i++) { t.mock.timers.tick(10_000); await turn(); }
  assert.equal(s.tickets(), 1, "two minutes later still one ticket");
  assert.equal(s.fleet.blocked("m", "ctx"), "machine_unreachable");
  assert.equal(s.fleet.license("ctx"), null, "a disconnected machine is not a missing license");
  s.fleet.retry();
  await turn();
  assert.equal(s.tickets(), 2, "Retry asks for one more ticket");
  assert.equal(s.relay.blocked(), "machine_unreachable");
  refusal = null;
  s.fleet.observe("m", "online", "ctx");
  await turn();
  assert.equal(s.tickets(), 3, "the account seeing it online asks again");
  assert.equal(s.relay.blocked(), null, "and the block clears");
  assert.equal(s.sockets.length, 1);
});

test("license_required on the ticket stops after one attempt, shows the license notice and waits for Retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refusal: { code: string } | null = { code: "license_required" };
  const s = ticketed(() => refusal);
  t.after(() => s.relay.close());
  // La flota abre la sesión al recibir la máquina.
  await turn();
  for (let i = 0; i < 12; i++) { t.mock.timers.tick(10_000); await turn(); }
  assert.equal(s.tickets(), 1);
  assert.equal(s.fleet.license("ctx"), "license_required");
  s.fleet.observe("m", "online", "ctx");
  await turn();
  assert.equal(s.tickets(), 1, "online in the list does not lift a license block");
  refusal = null;
  s.fleet.retry();
  await turn();
  assert.equal(s.tickets(), 2);
  assert.equal(s.fleet.license("ctx"), null);
});

test("a transient ticket failure still reconnects with backoff", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = ticketed(() => ({ code: "unavailable" }));
  t.after(() => s.relay.close());
  // La flota abre la sesión al recibir la máquina.
  await turn();
  for (let i = 0; i < 6; i++) { t.mock.timers.tick(10_000); await turn(); }
  assert.ok(s.tickets() > 2, `retries on its own (${s.tickets()})`);
  assert.equal(s.relay.blocked(), null);
});

test("inventory: a held refusal never reports the context as not expired (it would clear session_expired)", async () => {
  for (const refusal of [{ kind: "error", status: 403, code: "workspace_selection_required" }, { kind: "license" }] as Reply[]) {
    const marks = new Map<string, boolean>([["ctx_A", true]]); // session_expired puesto por otra vía
    const notes: [string, boolean][] = [];
    const s = scope({ ctx_A: () => refusal, ctx_B: ok }, { onContextState: (context, expired) => { notes.push([context, expired]); marks.set(context, expired); } });
    await s.ctx.inventory();
    await s.ctx.inventory();
    await s.ctx.inventory();
    assert.deepEqual(notes.filter(([context]) => context === "ctx_A"), [], `${refusal.kind}: ctx_A is never noted`);
    assert.equal(marks.get("ctx_A"), true, "the previous session_expired mark stays");
  }
});

test("inventory: a new or opened workspace in the same context (suppressionKey) asks /v1/machines again", async () => {
  let key = "|";
  const refused = (): Reply => ({ kind: "error", status: 403, code: "workspace_selection_required" });
  const s = scope({ ctx_A: refused, ctx_B: refused }, { suppressionKey: (context) => (context === "ctx_A" ? key : "|") });
  await s.ctx.inventory();
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls, [], "round 2: both held");
  assert.equal(s.ctx.allSuppressed(), true);
  key = "331wxixe|331wxixe"; // la Team creó y abrió su primer workspace
  assert.equal(s.ctx.allSuppressed(), false);
  await s.ctx.inventory();
  assert.deepEqual(s.calls, ["ctx_A"], "only the context whose key changed is asked again");
});

test("Fleet.observe retries a machine_unreachable session only on the transition to online", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refusal: { code: string } | null = { code: "machine_unreachable" };
  const s = ticketed(() => refusal);
  t.after(() => s.relay.close());
  await turn();
  assert.equal(s.tickets(), 1);
  s.fleet.observe("m", "offline", "ctx");
  await turn();
  assert.equal(s.tickets(), 1, "offline does not ask");
  s.fleet.observe("m", "online", "ctx");
  await turn();
  assert.equal(s.tickets(), 2, "offline → online asks once");
  assert.equal(s.relay.blocked(), "machine_unreachable", "still unreachable");
  for (let i = 0; i < 3; i++) s.fleet.observe("m", "online", "ctx");
  await turn();
  assert.equal(s.tickets(), 2, "online over online does not ask again");
  refusal = null;
});

function classifiedTicketed(answer: () => TicketAdmissionReply | null, random = () => 0.5) {
  let tickets = 0;
  const sockets: { protocols?: string[] }[] = [];
  const relay = new RelaySession({
    endpoint: "wss://connect.danil.ai", computerId: "m", random,
    getAdmission: async () => {
      tickets++;
      const refusal = answer();
      if (refusal) throw classifyTicketAdmissionFailure(refusal);
      return { url: "wss://connect.danil.ai/v1/machines/m/session", ticket: `t-${tickets}`, protocol: "danil.machine-session.v1" };
    },
  }, (_url, protocols) => {
    const socket = { protocol: "danil.machine-session.v1", protocols, readyState: 0, onopen: null, onclose: null, onmessage: null, onerror: null, send() {}, close() {} };
    sockets.push(socket);
    return socket as never;
  });
  const fleet = new Fleet({ connect: () => relayLink(relay as never, () => relay.state()) });
  fleet.setMachines([{ id: "m", name: "VM", wakes: false, kind: "organization", context: "ctx" } as never]);
  return { relay, fleet, tickets: () => tickets, sockets };
}

for (const refusal of [
  { kind: "error", status: 409 },
  { kind: "error", status: 409, code: "not_remotely_startable" },
  { kind: "missing" },
  { kind: "error", status: 404 },
  { kind: "error", status: 403, code: "runs_on_denied" },
] as TicketAdmissionReply[]) {
  test(`residual ${refusal.kind} ${"status" in refusal ? refusal.status : ""} ${"code" in refusal ? refusal.code ?? "no_code" : ""} stops loop until Retry or online`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let current: TicketAdmissionReply | null = refusal;
    const s = classifiedTicketed(() => current);
    t.after(() => s.relay.close());
    await turn();
    assert.equal(s.tickets(), 1);
    assert.equal(s.relay.blocked(), "machine_unreachable");
    assert.equal(s.fleet.license("ctx"), null);
    for (let i = 0; i < 6; i++) { t.mock.timers.tick(10_000); await turn(); }
    assert.equal(s.tickets(), 1);
    current = null;
    s.fleet.observe("m", "online", "ctx");
    await turn();
    assert.equal(s.tickets(), 2);
    assert.equal(s.relay.blocked(), null);
  });
}

for (const code of ["operation_in_progress", "ticket_already_issued"] as const) {
  test(`transient 409 ${code} honors Retry-After with jitter and recovers on 201`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let current: TicketAdmissionReply | null = { kind: "error", status: 409, code, retryAfter: "3" };
    const s = classifiedTicketed(() => current, () => 0.5);
    t.after(() => s.relay.close());
    await turn();
    assert.equal(s.tickets(), 1);
    assert.equal(s.relay.blocked(), null);
    t.mock.timers.tick(3_299);
    await turn();
    assert.equal(s.tickets(), 1, "waits Retry-After + equal jitter");
    current = null;
    t.mock.timers.tick(1);
    await turn();
    assert.equal(s.tickets(), 2);
    assert.equal(s.sockets.length, 1);
  });
}

function makeInteractiveFleet(options: {
  wakes: boolean;
  answer: () => TicketAdmissionReply | null;
  wake?: () => Promise<boolean | "not_startable" | { ok: true; admission: { url: string; ticket: string; protocol?: string } }>;
}) {
  let tickets = 0;
  let wakeCalls = 0;
  const relays: RelaySession[] = [];
  const fleet = new Fleet({
    connect: () => {
      const relay = new RelaySession(
        {
          endpoint: "wss://connect.danil.ai",
          computerId: "m",
          random: () => 0.5,
          getAdmission: async () => {
            tickets += 1;
            const refusal = options.answer();
            if (refusal) throw classifyTicketAdmissionFailure(refusal);
            return { url: "wss://connect.danil.ai/v1/machines/m/session", ticket: `t-${tickets}`, protocol: "danil.machine-session.v1" };
          },
        },
        (_url, protocols) => {
          const sock = {
            protocol: "danil.machine-session.v1",
            protocols,
            readyState: 1,
            onopen: null as ((ev: unknown) => void) | null,
            onclose: null as ((ev: { code: number; reason?: string }) => void) | null,
            onmessage: null as ((ev: { data: string }) => void) | null,
            onerror: null as ((ev: unknown) => void) | null,
            send(data: string) {
              const msg = JSON.parse(data) as { type?: string; id?: string; command?: string };
              if (msg.type === "call" && msg.id) {
                queueMicrotask(() => {
                  sock.onmessage?.({ data: JSON.stringify({ type: "result", id: msg.id, value: `ok:${msg.command}` }) });
                });
              }
            },
            close() {},
          };
          queueMicrotask(() => {
            sock.onopen?.({});
            sock.onmessage?.({ data: JSON.stringify({ type: "state", state: "online" }) });
          });
          return sock as never;
        },
      );
      relays.push(relay);
      return relayLink(relay as never, () => relay.state());
    },
    wake: async () => {
      wakeCalls += 1;
      if (options.wake) return options.wake();
      return { ok: true, admission: { url: "wss://connect.danil.ai/v1/machines/m/session", ticket: "t-wake", protocol: "danil.machine-session.v1" } };
    },
  });
  fleet.setMachines([{ id: "m", name: "VM", wakes: options.wakes, kind: options.wakes ? "organization" : "personal", context: "ctx" } as never]);
  return { fleet, relay: () => relays[0], tickets: () => tickets, wakeCalls: () => wakeCalls };
}

test("P0: passive read and PASSIVE command on machine_unreachable never wake or retry", async (t) => {
  const s = makeInteractiveFleet({ wakes: true, answer: () => ({ kind: "error", status: 409, code: "machine_unreachable" }) });
  t.after(() => s.fleet.close());
  await turn();
  assert.equal(s.tickets(), 1);
  assert.equal(s.relay().blocked(), "machine_unreachable");

  const slice = await s.fleet.read({ machine: "m", context: "ctx", workspace: "w", command: "list_projects" });
  assert.equal(slice.status, "off");
  await assert.rejects(
    s.fleet.call({ machine: "m", context: "ctx", workspace: "w", command: "mark_task_seen" }),
    (err: unknown) => err instanceof FleetError && err.code === "machine_off",
  );
  assert.equal(s.tickets(), 1, "passive read and PASSIVE command do not retry tickets");
  assert.equal(s.wakeCalls(), 0, "passive calls do not invoke wake");
});

test("P0: send_message on managed VM blocked in machine_unreachable wakes, unblocks, and delivers; failure keeps canWake=true", async (t) => {
  let refusal: TicketAdmissionReply | null = { kind: "error", status: 409, code: "machine_unreachable" };
  const s = makeInteractiveFleet({
    wakes: true,
    answer: () => refusal,
    wake: async () => {
      refusal = null;
      return { ok: true, admission: { url: "wss://connect.danil.ai/v1/machines/m/session", ticket: "t-wake", protocol: "danil.machine-session.v1" } };
    },
  });
  t.after(() => s.fleet.close());
  await turn();
  assert.equal(s.relay().blocked(), "machine_unreachable");

  const out = await s.fleet.call({ machine: "m", context: "ctx", workspace: "w", command: "send_message", args: { text: "hola" } });
  assert.equal(out, "m~ok:send_message");
  assert.equal(s.wakeCalls(), 1, "invokes wake once for managed VM blocked in machine_unreachable");
  assert.equal(s.relay().blocked(), null, "unblocks RelaySession");

  // If wake connects with true (without prefetched admission) and the fresh ticket still returns 409 machine_unreachable,
  // startMember's onBlocked failure must keep canWake = member.info.wakes (true) instead of showing local desktop message.
  const failing = makeInteractiveFleet({
    wakes: true,
    answer: () => ({ kind: "error", status: 409, code: "machine_unreachable" }),
    wake: async () => true,
  });
  t.after(() => failing.fleet.close());
  await turn();
  assert.equal(failing.relay().blocked(), "machine_unreachable");
  await assert.rejects(
    failing.fleet.call({ machine: "m", context: "ctx", workspace: "w", command: "send_message", args: { text: "hola" } }),
    (err: unknown) => err instanceof FleetError && err.code === "machine_off" && err.detail === "machine_unreachable" && err.canWake === true,
    "managed VM keeps canWake=true when startMember observes machine_unreachable",
  );
});

test("P0: send_message on wakes=false blocked in machine_unreachable tries 1 bounded retry() and recovers or fails with canWake=false", async (t) => {
  const stillDown = makeInteractiveFleet({ wakes: false, answer: () => ({ kind: "error", status: 409, code: "machine_unreachable" }) });
  t.after(() => stillDown.fleet.close());
  await turn();
  assert.equal(stillDown.tickets(), 1);
  assert.equal(stillDown.relay().blocked(), "machine_unreachable");

  await assert.rejects(
    stillDown.fleet.call({ machine: "m", context: "ctx", workspace: "w", command: "send_message", args: { text: "hola" } }),
    (err: unknown) => err instanceof FleetError && err.code === "machine_off" && err.detail === "machine_unreachable" && err.canWake === false,
  );
  assert.equal(stillDown.tickets(), 2, "tries 1 fresh ticket retry before failing with canWake=false");
  assert.equal(stillDown.wakeCalls(), 0);

  let refusal: TicketAdmissionReply | null = { kind: "error", status: 409, code: "machine_unreachable" };
  const recovered = makeInteractiveFleet({ wakes: false, answer: () => refusal });
  t.after(() => recovered.fleet.close());
  await turn();
  assert.equal(recovered.tickets(), 1);
  assert.equal(recovered.relay().blocked(), "machine_unreachable");

  refusal = null;
  const out = await recovered.fleet.call({ machine: "m", context: "ctx", workspace: "w", command: "send_message", args: { text: "hola" } });
  assert.equal(out, "m~ok:send_message");
  assert.equal(recovered.tickets(), 2, "recovers on 1 fresh retry and delivers send_message");
  assert.equal(recovered.relay().blocked(), null);
});

for (const transient of [
  { kind: "error", status: null },
  { kind: "error", status: 503 },
  { kind: "error", status: 503, code: "machine_starting" },
] as TicketAdmissionReply[]) {
  test(`P0: transient admission ${transient.kind}/${"status" in transient ? transient.status : ""} never blocks as machine_unreachable`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let current: TicketAdmissionReply | null = transient;
    const s = classifiedTicketed(() => current, () => 0.5);
    t.after(() => s.relay.close());
    await turn();
    assert.equal(s.tickets(), 1);
    assert.equal(s.relay.blocked(), null, "never blocked on transient failure");
    current = null;
    t.mock.timers.tick(500);
    await turn();
    assert.equal(s.tickets(), 2, "reconnects automatically");
    assert.equal(s.sockets.length, 1);
  });
}
