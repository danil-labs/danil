import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { type Machine, machinesClient, machineToComputer } from "../../../platform-client/src/machines.ts";
import { createAutoWaker, resolveWebWake } from "../src/model/auto-wake.ts";
import { Fleet } from "../src/model/fleet/fleet.ts";
import { type MachineInfo, relayLink } from "../src/model/fleet/fleet-types.ts";
import { memberKey } from "../src/model/fleet/member-key.ts";
import { classifyTicketAdmissionFailure, type SocketLike } from "../src/model/relay-frames.ts";
import { createContextRelayPool } from "../src/queries/context-relay-pool.ts";
import { RelaySession } from "../src/queries/relay.ts";
import { createTicketClaims, knownTicketRefusal } from "../src/queries/ticket-claims.ts";

/**
 * Una carga de Danil Web con tres organizaciones (tres contextos de sesión), contra un relay simulado con las
 * reglas de `relay/src/session.ts` (`ticket()` y `wake()`): una máquina que no tiene motor conectado para la
 * organización contesta `409 machine_stopped` (apagada) o `409 machine_unreachable`; con `{"wake":true}`, una VM
 * de la nube se enciende (`503 machine_starting` hasta que el motor conecta, luego `201`).
 *
 * La flota se arma como en `packages/shell/src/web/window.tsx` (ticket, `wake` y enlace por contexto).
 *
 * Lo exigido: una sola reclamación de ticket en vuelo por máquina física y ningún `409` en el flujo normal.
 */

const RELAY = "wss://connect.danil.ai";
const PERSON = "person_1";
type Rec = { id: string; name: string; orgs: string[]; owner?: string; state: "stopped" | "running" | "starting"; engine: boolean; bootMs?: number };
type Post = { machine: string; org: string; wake: boolean; key: string; status: number; code?: string };

/** El relay: `GET /v1/machines` por organización y `POST …/tickets` con las reglas de `MachineSession.ticket()`. */
function fakeRelay(recs: Rec[]) {
  const byId = new Map(recs.map((r) => [r.id, r]));
  const posts: Post[] = [];
  const inFlight = new Map<string, number>();
  const maxInFlight = new Map<string, number>();
  const issuedKeys = new Set<string>();
  const connected = (rec: Rec, org: string) => rec.engine && rec.orgs.includes(org);
  const view = (rec: Rec, org: string) => ({
    machine_id: rec.id, name: rec.name, state: connected(rec, org) ? "running" : rec.state, connection: connected(rec, org) ? "connected" : "disconnected",
    organization_id: org, person_id: rec.owner ?? null, kind: rec.owner ? "personal" : "organization", provider: rec.owner ? "connected" : "danil",
  });
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers), json: async () => body });
  const latency = () => new Promise<void>((resolve) => setTimeout(resolve, 40));
  const ticket = (rec: Rec, org: string, wake: boolean, key: string) => {
    if (!rec.orgs.includes(org)) return reply(404, { code: "machine_not_found" });
    if (issuedKeys.has(`${org}:${key}`)) return reply(409, { code: "ticket_already_issued" });
    if (!connected(rec, org)) {
      if (wake && !rec.owner) {
        if (rec.state !== "starting") {
          rec.state = "starting";
          setTimeout(() => { rec.state = "running"; rec.engine = true; }, rec.bootMs ?? 3_000);
        }
        return reply(503, { code: "machine_starting" }, { "retry-after": "2" });
      }
      return reply(409, { code: rec.state === "stopped" ? "machine_stopped" : "machine_unreachable" });
    }
    issuedKeys.add(`${org}:${key}`);
    const n = posts.length;
    return reply(201, { ticket: `tkt_${rec.id}_${n}`, url: `${RELAY}/v1/machines/${rec.id}/session`, protocol: "danil.machine-session.v1", session_expires_at: new Date(Date.now() + 3_600_000).toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() });
  };
  const fetchFor = (org: string) => async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const path = new URL(url).pathname;
    await latency();
    if ((init?.method ?? "GET") === "GET" && path === "/v1/machines") return reply(200, { items: recs.filter((r) => r.orgs.includes(org)).map((r) => view(r, org)), next_cursor: null });
    const m = /^\/v1\/machines\/([^/]+)\/tickets$/.exec(path);
    if (!m || init?.method !== "POST") return reply(404, { code: "route_not_found" });
    const id = decodeURIComponent(m[1]);
    const rec = byId.get(id)!;
    const wake = JSON.parse(init.body ?? "{}").wake === true;
    const key = init.headers?.["Idempotency-Key"] ?? "";
    const now = (inFlight.get(id) ?? 0) + 1;
    inFlight.set(id, now);
    maxInFlight.set(id, Math.max(now, maxInFlight.get(id) ?? 0));
    try {
      // El POST se queda en vuelo lo que tarda la ida y vuelta: es lo que mide `maxInFlight`.
      await latency();
      const answer = ticket(rec, org, wake, key);
      posts.push({ machine: id, org, wake, key, status: answer.status, code: (await answer.json() as { code?: string }).code });
      return answer;
    } finally { inFlight.set(id, (inFlight.get(id) ?? 1) - 1); }
  };
  return { posts, maxInFlight, fetchFor, byId, connected };
}

/** El socket del relay: abre si el ticket es de una máquina con motor y dice `online`; contesta los `ping`. */
type Wire = { url: string; drop(): void; live(): boolean };
function socketFactory(sockets: Wire[]) {
  return (url: string, protocols?: string[]) => {
    const socket = {
      readyState: 0, protocol: protocols?.[0] ?? "", onopen: null as null | ((e: unknown) => void), onmessage: null as null | ((e: { data: string }) => void), onclose: null as null | ((e: { code: number }) => void), onerror: null,
      send(data: string) {
        const frame = JSON.parse(data);
        if (frame.type === "ping") setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ type: "pong", t: frame.t }) }), 5);
      },
      close() { if (socket.readyState >= 2) return; socket.readyState = 3; setTimeout(() => socket.onclose?.({ code: 1000 }), 1); },
    };
    sockets.push({ url, drop: () => { socket.readyState = 3; socket.onclose?.({ code: 1006 }); }, live: () => socket.readyState < 2 });
    setTimeout(() => {
      if (socket.readyState !== 0) return;
      socket.readyState = 1;
      socket.onopen?.({});
      socket.onmessage?.({ data: JSON.stringify({ type: "state", state: "online" }) });
    }, 10);
    return socket as unknown as SocketLike;
  };
}

type Group = { context: string; org: string };

/**
 * La ventana web (`window.tsx`): un cliente por contexto, una flota, la reserva de enlaces por máquina y el autoencendido.
 * Una organización activa = un contexto (ADR 2026-12-06): solo el activo abre enlaces, pide tickets o enciende.
 */
function webWindow(relay: ReturnType<typeof fakeRelay>, groups: Group[]) {
  const sockets: Wire[] = [];
  const factory = socketFactory(sockets);
  const clients = new Map(groups.map((g) => [g.context, machinesClient({ endpoint: "https://edge.danil.ai/v1", fetch: relay.fetchFor(g.org) as never, relayOrigins: [RELAY], random: () => 0.5 })]));
  const client = (context?: string) => clients.get(context!)!;
  let listed = new Map<string, Machine>();
  let activeContext = groups[0].context;
  const onlyActive = (context?: string) => !!context && context === activeContext, pool = createContextRelayPool(undefined, undefined, onlyActive), claims = createTicketClaims(onlyActive);
  const fleet: Fleet = new Fleet({ self: null,
    connect: (info) => {
      const create = () => {
        const session: RelaySession = new RelaySession({ endpoint: RELAY, computerId: info.id, random: () => 0.5,
          getAdmission: async () => {
            const reply = await claims.admission(info.id, info.context, () => client(info.context).admission(info.id), session.state() === "unknown" && fleet.power(info.id, info.context) !== "on" ? listed.get(memberKey(info.id, info.context)) : undefined);
            if (reply.kind !== "ok") {
              const failure = classifyTicketAdmissionFailure(reply);
              if (failure.kind === "blocked" && failure.code !== "machine_stopped") autoWaker.markUnstartable(info.id, info.context);
              throw failure;
            }
            return reply.value;
          },
        }, factory);
        return relayLink(session as never, () => session.state() === "unknown" ? machineToComputer(listed.get(memberKey(info.id, info.context))!).state : session.state());
      };
      return info.context ? pool.link(info.id, create, {}, info.context) : create();
    },
    wake: async (id, context) => resolveWebWake({ permitted: true, wake: () => claims.wake(id, context, () => client(context).wake(id)), onRefresh: () => {}, onUnstartable: () => autoWaker.markUnstartable(id, context) }),
  });
  const autoWaker = createAutoWaker({ fleet: () => fleet, onActive: () => pool.sync() });
  const rows: { machine: Machine; group: Group }[] = [];
  /** Lo que hace `update()` con cada organización que contesta: registrar sus máquinas y, si es la activa, encenderlas. */
  async function inventory(group: Group, active: boolean) {
    const answer = await client(group.context).list();
    assert.equal(answer.kind, "ok");
    if (answer.kind !== "ok") return;
    for (const machine of answer.value.filter((m) => m.organization_id === group.org)) rows.push({ machine, group });
    listed = new Map(rows.map(({ machine, group: g }) => [memberKey(machine.machine_id, g.context), machine]));
    fleet.setMachines(rows.map(({ machine, group: g }): MachineInfo => ({ id: machine.machine_id, name: machine.name ?? machine.machine_id, wakes: machineToComputer(machine).wakeable === true, kind: "organization", hosted: machine.kind !== "personal", context: g.context, organizationId: machine.organization_id ?? null })));
    for (const { machine, group: g } of rows) fleet.observe(machine.machine_id, machineToComputer(machine).state, g.context);
    fleet.subscribeEvents();
    if (active) autoWaker.wake(group.context, null, { auto: true });
  }
  /** Cambiar de organización (`set_active_workspace` en otra): la ventana la enciende como la activa. */
  const activate = (context: string) => { activeContext = context; autoWaker.wake(context, null, { auto: true }); };
  return { fleet, inventory, activate, sockets, close: () => { autoWaker.close(); fleet.close(); } };
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const tick = async (ms: number, step = 10) => { for (let t = 0; t < ms; t += step) { mock.timers.tick(Math.min(step, ms - t)); await flush(); } };

const GROUPS: Group[] = [{ context: "ctx_a", org: "org_a" }, { context: "ctx_b", org: "org_b" }, { context: "ctx_c", org: "org_c" }];

/** Una carga: la organización activa primero; las demás a los 2,5 s (`deferInactiveMs`). Devuelve lo que vio el relay. */
async function pageLoad(recs: Rec[], then?: (win: ReturnType<typeof webWindow>) => Promise<void>) {
  const relay = fakeRelay(recs);
  const win = webWindow(relay, GROUPS);
  void win.inventory(GROUPS[0], true);
  await tick(2_500);
  for (const group of GROUPS.slice(1)) void win.inventory(group, false);
  await tick(20_000, 20);
  await then?.(win);
  const count = (id: string) => {
    const posts = relay.posts.filter((p) => p.machine === id);
    return { claims: new Set(posts.map((p) => `${p.org}:${p.key}`)).size, posts: posts.length, conflicts: posts.filter((p) => p.status === 409).length, maxInFlight: relay.maxInFlight.get(id) ?? 0 };
  };
  const powers = new Map(recs.flatMap((r) => r.orgs.map((org) => { const context = GROUPS.find((g) => g.org === org)!.context; return [`${r.id}@${context}`, win.fleet.power(r.id, context)] as const; })));
  const power = (id: string, context: string) => powers.get(`${id}@${context}`);
  const report = { relay, count, power, conflicts: relay.posts.filter((p) => p.status === 409) };
  win.close();
  await tick(100);
  return report;
}

test.beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse("2026-12-06T12:00:00Z") }));
test.afterEach(() => mock.timers.reset());

/** La VM apagada de la activa, la encendida de otra organización, una VM apagada de una inactiva y la Mac de la persona ligada a las tres. */
const fleetOf = (mac: { engine: boolean }): Rec[] => [
  { id: "vm_a", name: "VM A", orgs: ["org_a"], state: "stopped", engine: false },
  { id: "vm_b", name: "VM B", orgs: ["org_b"], state: "running", engine: true },
  { id: "vm_c", name: "VM C", orgs: ["org_c"], state: "stopped", engine: false },
  { id: "mac", name: "Mac", orgs: ["org_a", "org_b", "org_c"], owner: PERSON, state: "running", engine: mac.engine },
];

const machinesOf = (load: Awaited<ReturnType<typeof pageLoad>>, org: string) => [...new Set(load.relay.posts.filter((p) => p.org === org).map((p) => p.machine))];

test("una carga con tres organizaciones y la Mac apagada: solo la activa reclama, cero 409", async () => {
  const load = await pageLoad(fleetOf({ engine: false }));
  assert.deepEqual(load.conflicts, [], "ningún POST …/tickets contesta 409 en el flujo normal");
  // La apagada de la activa: un solo `wake` (sus 503 reintentan con la misma llave), sin la admisión que daría 409.
  assert.deepEqual(load.count("vm_a"), { claims: 1, posts: load.count("vm_a").posts, conflicts: 0, maxInFlight: 1 });
  assert.ok(load.relay.posts.filter((p) => p.machine === "vm_a").every((p) => p.wake), "la VM apagada solo recibe `wake`");
  assert.equal(load.power("vm_a", "ctx_a"), "on", "la VM de la activa se enciende con el ticket de `wake`");
  assert.deepEqual(load.count("mac"), { claims: 0, posts: 0, conflicts: 0, maxInFlight: 0 }, "desconectada según `/v1/machines`: ningún ticket que ya se sabe 409");
  assert.deepEqual(machinesOf(load, "org_b"), [], "una organización inactiva no recibe tickets ni `wake`");
  assert.deepEqual(machinesOf(load, "org_c"), []);
  assert.deepEqual(load.count("vm_b"), { claims: 0, posts: 0, conflicts: 0, maxInFlight: 0 });
  assert.deepEqual(load.count("vm_c"), { claims: 0, posts: 0, conflicts: 0, maxInFlight: 0 });
});

test("una carga con la Mac conectada a las tres organizaciones: un ticket, por el contexto activo", async () => {
  const load = await pageLoad(fleetOf({ engine: true }));
  assert.deepEqual(load.conflicts, []);
  assert.deepEqual(load.count("mac"), { claims: 1, posts: 1, conflicts: 0, maxInFlight: 1 });
  assert.deepEqual(load.relay.posts.filter((p) => p.machine === "mac").map((p) => p.org), ["org_a"]);
  assert.equal(load.power("mac", "ctx_a"), "on");
  assert.deepEqual(machinesOf(load, "org_b"), []);
  assert.deepEqual(machinesOf(load, "org_c"), []);
});

test("cambiar de organización cierra los enlaces de la anterior y abre los de la nueva, sin 409", async () => {
  let before = 0;
  const load = await pageLoad(fleetOf({ engine: true }), async (win) => {
    before = win.sockets.length;
    win.activate("ctx_b");
    await tick(10_000, 20);
    assert.equal(win.sockets.slice(0, before).filter((w) => w.live()).length, 0, "los sockets de la organización anterior se cierran");
    const opened = win.sockets.slice(before);
    assert.deepEqual(opened.map((w) => w.url.split("/").at(-2)).sort(), ["mac", "vm_b"], "la nueva abre los suyos");
    assert.ok(opened.every((w) => w.live()));
  });
  assert.deepEqual(load.conflicts, []);
  assert.deepEqual(load.relay.posts.filter((p) => p.org === "org_b").map((p) => `${p.machine} ${p.status}`).sort(), ["mac 201", "vm_b 201"]);
  assert.deepEqual(machinesOf(load, "org_c"), []);
  assert.equal(load.power("vm_b", "ctx_b"), "on");
});

test("la sesión que se cae después de encender reabre con una admisión, aunque la lista de la carga aún la diga apagada", async () => {
  const load = await pageLoad(fleetOf({ engine: false }), async (win) => {
    const before = win.sockets.filter((w) => w.url.includes("/vm_a/")).length;
    win.sockets.filter((w) => w.url.includes("/vm_a/")).at(-1)!.drop();
    await tick(20_000, 20);
    assert.equal(win.sockets.filter((w) => w.url.includes("/vm_a/")).length, before + 1, "un socket nuevo");
  });
  assert.deepEqual(load.conflicts, []);
  const posts = load.relay.posts.filter((p) => p.machine === "vm_a");
  assert.deepEqual(posts.filter((p) => !p.wake).map((p) => p.status), [201], "el relay ya la sabe encendida: la reapertura pide un ticket normal");
  assert.equal(load.power("vm_a", "ctx_a"), "on");
});

/** Una respuesta del borde que contesta cuando la prueba quiere. */
function pending() {
  let answer!: (reply: Parameters<typeof Promise.resolve>[0]) => void;
  let calls = 0;
  const request = () => { calls += 1; return new Promise<never>((resolve) => { answer = resolve as never; }); };
  return { request, answer: (reply: unknown) => answer(reply as never), calls: () => calls };
}
const ok = { kind: "ok", value: { url: `${RELAY}/v1/machines/m/session`, ticket: "tkt" } } as const;

test("createTicketClaims: una reclamación en vuelo por máquina; las de otra máquina no esperan", async () => {
  const claims = createTicketClaims();
  const a = pending(), b = pending(), other = pending();
  const first = claims.admission("m", "ctx_a", a.request as never);
  const second = claims.admission("m", "ctx_b", b.request as never);
  void claims.admission("n", "ctx_a", other.request as never);
  await flush();
  assert.deepEqual([a.calls(), b.calls(), other.calls()], [1, 0, 1]);
  a.answer(ok);
  assert.equal((await first).kind, "ok");
  await flush();
  assert.equal(b.calls(), 1, "la siguiente sale cuando contestó la anterior");
  b.answer(ok);
  assert.equal((await second).kind, "ok");
});

test("createTicketClaims: un 409 de máquina apagada vale para las que esperaban; uno de después vuelve a preguntar", async () => {
  const claims = createTicketClaims();
  const a = pending(), b = pending(), c = pending();
  const first = claims.admission("m", "ctx_a", a.request as never);
  const waiting = claims.admission("m", "ctx_b", b.request as never);
  await flush();
  a.answer({ kind: "error", status: 409, code: "machine_stopped" });
  await first;
  assert.deepEqual(await waiting, { kind: "error", status: 409, code: "machine_stopped" });
  assert.equal(b.calls(), 0, "apagada es de la máquina física: no se pide otro ticket que ya se sabe 409");
  const later = claims.admission("m", "ctx_b", c.request as never);
  await flush();
  assert.equal(c.calls(), 1);
  c.answer(ok);
  assert.equal((await later).kind, "ok");
});

test("createTicketClaims: un 409 machine_unreachable solo vale para el mismo contexto (SEC-3: una organización no decide por otra)", async () => {
  const claims = createTicketClaims();
  const a = pending(), same = pending(), other = pending();
  const first = claims.admission("m", "ctx_a", a.request as never);
  const sameWaiting = claims.admission("m", "ctx_a", same.request as never);
  const otherWaiting = claims.admission("m", "ctx_b", other.request as never);
  await flush();
  a.answer({ kind: "error", status: 409, code: "machine_unreachable" });
  await first;
  assert.deepEqual(await sameWaiting, { kind: "error", status: 409, code: "machine_unreachable" });
  assert.equal(same.calls(), 0, "el mismo contexto ya sabe que su motor no está");
  await flush();
  assert.equal(other.calls(), 1, "otra organización pide su propio ticket");
  other.answer(ok);
  assert.equal((await otherWaiting).kind, "ok");
});

test("createTicketClaims: tras el ticket de `wake`, la admisión del mismo contexto no pide otro; tras una admisión buena, `wake` no enciende", async () => {
  const claims = createTicketClaims();
  const woke = pending(), plain = pending();
  const waking = claims.wake("m", "ctx_a", woke.request as never);
  const admitting = claims.admission("m", "ctx_a", plain.request as never);
  await flush();
  woke.answer(ok);
  assert.equal((await waking).kind, "ok");
  assert.equal((await admitting).kind, "unavailable", "la sesión espera el ticket de `wake` que le pasa la flota");
  assert.equal(plain.calls(), 0);

  const admitted = pending(), again = pending();
  const first = claims.admission("m", "ctx_b", admitted.request as never);
  const wake = claims.wake("m", "ctx_b", again.request as never);
  await flush();
  admitted.answer(ok);
  await first;
  assert.deepEqual(await wake, { kind: "admitted" });
  assert.equal(again.calls(), 0);
  assert.equal(await resolveWebWake({ permitted: true, wake: async () => ({ kind: "admitted" }), onRefresh: () => {}, onUnstartable: () => {} }), true, "la flota espera `online` sin otro ticket");
});

test("knownTicketRefusal: solo una fila desconectada contesta sin pedir, con el código del relay", () => {
  const row = (state: string, connection?: string) => ({ machine_id: "m", state, ...(connection ? { connection } : {}) }) as never;
  assert.deepEqual(knownTicketRefusal(row("stopped", "disconnected")), { kind: "error", status: 409, code: "machine_stopped" });
  assert.deepEqual(knownTicketRefusal(row("running", "disconnected")), { kind: "error", status: 409, code: "machine_unreachable" });
  assert.deepEqual(knownTicketRefusal(row("starting", "disconnected")), { kind: "error", status: 409, code: "machine_unreachable" });
  assert.equal(knownTicketRefusal(row("running", "connected")), null);
  assert.equal(knownTicketRefusal(row("stopped")), null, "sin `connection` no se sabe: se pide");
  assert.equal(knownTicketRefusal(undefined), null);
});

test("createTicketClaims: un contexto inactivo no pide ticket ni enciende", async () => {
  const claims = createTicketClaims((context) => context === "ctx_a");
  const request = pending();
  assert.deepEqual(await claims.wake("m", "ctx_b", request.request as never), { kind: "error", status: null, code: "inactive_organization" });
  assert.equal((await claims.admission("m", "ctx_b", request.request as never)).kind, "unavailable");
  assert.equal(request.calls(), 0);
  assert.equal(await resolveWebWake({ permitted: true, wake: () => claims.wake("m", "ctx_b", request.request as never), onRefresh: () => {}, onUnstartable: () => assert.fail("no es «no se puede encender»") }), false);
});

test("createContextRelayPool: un contexto que no puede no abre ni llama; `sync` cierra el anterior y abre el pedido", async () => {
  let current = "ctx_a";
  const pool = createContextRelayPool(undefined, undefined, (context) => context === current);
  const made: string[] = [];
  const closed: string[] = [];
  const fake = (name: string) => () => {
    made.push(name);
    return { state: () => "online", call: async () => ({ value: name, cached: null }), onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() { closed.push(name); } } as never;
  };
  const a = pool.link("m", fake("a"), {}, "ctx_a");
  const b = pool.link("m", fake("b"), {}, "ctx_b");
  a.start(); b.start();
  assert.deepEqual(made, ["a"], "solo el activo abre");
  await assert.rejects(b.call("x", "list_workspaces", null, null, {}, 1_000), { code: "machine_off" });
  assert.equal(b.retry?.({ url: "wss://x", ticket: "t" }), false);
  current = "ctx_b";
  pool.sync();
  assert.deepEqual(closed, ["a"]);
  assert.deepEqual(made, ["a", "b"]);
  a.close(); b.close();
});
