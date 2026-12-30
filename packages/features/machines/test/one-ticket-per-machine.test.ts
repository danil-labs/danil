import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { type Machine, machinesClient, machineToComputer } from "../../../platform-client/src/machines.ts";
import { createAutoWaker, resolveWebWake } from "../src/model/auto-wake.ts";
import { Fleet } from "../src/model/fleet/fleet.ts";
import { type MachineInfo, relayLink } from "../src/model/fleet/fleet-types.ts";
import { memberKey } from "../src/model/fleet/member-key.ts";
import { classifyTicketAdmissionFailure, type SocketLike } from "../src/model/relay-frames.ts";
import { createContextRelayPool } from "../src/queries/context-relay-pool.ts";
import { machinesQuery } from "../src/queries/machines-query.ts";
import { RelaySession } from "../src/queries/relay.ts";
import { createTicketClaims, knownTicketRefusal } from "../src/queries/ticket-claims.ts";
import { FleetError, fromRelay } from "../src/model/fleet/errors.ts";
import { BACKOFF, MAX_RETRY_AFTER_MS, TRANSIENT_CONFLICT_MAX_RETRIES, parseRetryAfterMs, reconnectDelayMs, type TicketAdmissionReply } from "../src/model/relay-frames.ts";

{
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

test("createTicketClaims: una admisión allowOffline (espejo apagado) NUNCA cancela `wake`", async () => {
  const claims = createTicketClaims();
  const mirror = pending(), waking = pending();
  const first = claims.admission("m", "ctx_a", mirror.request as never, undefined, { allowOffline: true });
  const wake = claims.wake("m", "ctx_a", waking.request as never);
  await flush();
  mirror.answer(ok);
  assert.equal((await first).kind, "ok");
  await flush();
  assert.equal(waking.calls(), 1, "un ticket de espejo apagado no demuestra que la VM esté en línea: `wake` debe ejecutarse");
  waking.answer(ok);
  assert.equal((await wake).kind, "ok");
});

test("VM detenida con espejo allowOffline: `autoWaker` pide wake, releva el socket espejo y `power` pasa de starting a on", async () => {
  const recs: Rec[] = [{ id: "vm_a", name: "Nube", orgs: ["org_a"], state: "stopped", engine: false, bootMs: 1_500 }];
  const rec = recs[0];
  const posts: Array<{ wake: boolean; allowOffline: boolean; status: number }> = [];
  const sockets: Array<{ protocols?: string[]; live(): boolean }> = [];
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers), json: async () => body });
  const client = machinesClient({
    endpoint: "https://api.danil.ai/v1",
    fetch: (async (url: string, init?: { method?: string; body?: string }) => {
      const path = new URL(url).pathname;
      await new Promise((r) => setTimeout(r, 20));
      if ((init?.method ?? "GET") === "GET" && path === "/v1/machines") {
        return reply(200, {
          items: [{ machine_id: rec.id, name: rec.name, state: rec.engine ? "running" : rec.state, connection: rec.engine ? "connected" : "disconnected", organization_id: "org_a", person_id: null, kind: "organization", provider: "danil" }],
          next_cursor: null,
        });
      }
      const body = JSON.parse(init?.body ?? "{}") as { wake?: boolean; allow_offline?: boolean };
      if (body.wake) {
        if (!rec.engine) {
          if (rec.state !== "starting") {
            rec.state = "starting";
            setTimeout(() => { rec.state = "running"; rec.engine = true; }, rec.bootMs ?? 1_500);
          }
          posts.push({ wake: true, allowOffline: false, status: 503 });
          return reply(503, { code: "machine_starting" }, { "retry-after": "1" });
        }
        posts.push({ wake: true, allowOffline: false, status: 201 });
        return reply(201, { ticket: "tkt_wake_online", url: `${RELAY}/v1/machines/vm_a/session`, protocol: "danil.machine-session.v1" });
      }
      if (body.allow_offline) {
        posts.push({ wake: false, allowOffline: true, status: 201 });
        return reply(201, { ticket: "tkt_offline_mirror", url: `${RELAY}/v1/machines/vm_a/session`, protocol: "danil.machine-session.v1" });
      }
      posts.push({ wake: false, allowOffline: false, status: 409 });
      return reply(409, { code: "machine_stopped" });
    }) as never,
    random: () => 0.5,
  });

  const claims = createTicketClaims((context) => context === "ctx_a");
  const fleet = new Fleet({
    self: null,
    connect: (info) => {
      const session = new RelaySession({
        endpoint: RELAY,
        computerId: info.id,
        random: () => 0.5,
        getAdmission: async () => {
          const r = await claims.admission(info.id, info.context, () => client.admission(info.id, { allowOffline: true }), undefined, { allowOffline: true });
          if (r.kind !== "ok") throw classifyTicketAdmissionFailure(r);
          return r.value;
        },
      }, (_url, protocols) => {
        const isOnlineTicket = protocols?.[1] === "ticket.tkt_wake_online";
        const socket = {
          readyState: 0,
          protocol: protocols?.[0] ?? "",
          onopen: null as null | ((e: unknown) => void),
          onmessage: null as null | ((e: { data: string }) => void),
          onclose: null as null | ((e: { code: number }) => void),
          onerror: null,
          send() {},
          close() { if (socket.readyState >= 2) return; socket.readyState = 3; setTimeout(() => socket.onclose?.({ code: 1000 }), 1); },
        };
        sockets.push({ protocols, live: () => socket.readyState < 2 });
        setTimeout(() => {
          if (socket.readyState !== 0) return;
          socket.readyState = 1;
          socket.onopen?.({});
          socket.onmessage?.({ data: JSON.stringify({ type: "state", state: isOnlineTicket ? "online" : "stopped" }) });
        }, 10);
        return socket as unknown as SocketLike;
      });
      return relayLink(session as never, () => session.state());
    },
    wake: async (id, context) => resolveWebWake({ permitted: true, wake: () => claims.wake(id, context, () => client.wake(id)), onRefresh: () => {}, onUnstartable: () => {} }),
  });
  const autoWaker = createAutoWaker({ fleet: () => fleet });
  try {
    fleet.setMachines([{ id: "vm_a", name: "Nube", wakes: true, kind: "organization", hosted: true, context: "ctx_a", organizationId: "org_a" }]);
    fleet.observe("vm_a", "stopped", "ctx_a");
    autoWaker.wake("ctx_a", null, { auto: true });

    await tick(300, 20);
    assert.equal(fleet.power("vm_a", "ctx_a"), "starting", "mientras la VM arranca muestra starting");
    assert.ok(posts.some((p) => p.allowOffline && p.status === 201), "el espejo offline abrió primero");
    assert.ok(posts.some((p) => p.wake), "wake NO fue cancelado por el ticket allowOffline");

    await tick(5_000, 20);
    assert.equal(fleet.power("vm_a", "ctx_a"), "on", "al despertar la VM, power pasa a on sin refrescar");
    assert.ok(posts.some((p) => p.wake && p.status === 201), "wake obtuvo el ticket 201 al encender");
    assert.equal(sockets.length, 2, "relevó el socket espejo por el socket con ticket de wake");
    assert.equal(sockets[0].live(), false, "el socket espejo anterior se cerró tras el relevo");
    assert.equal(sockets[1].live(), true, "el socket en línea queda activo");
  } finally {
    autoWaker.close();
    fleet.close();
  }
});

test("Fleet.observe(online) reabre sesiones bloqueadas con machine_stopped y llama kick en sesiones fuera de línea sin bloqueo", () => {
  let retried = 0;
  let kicked = 0;
  let blocked: "machine_stopped" | null = "machine_stopped";
  let state: "stopped" | "online" = "stopped";
  const fleet = new Fleet({
    self: null,
    connect: () => ({
      start() {},
      close() {},
      state: () => state,
      blocked: () => blocked,
      retry: () => { retried += 1; return true; },
      kick: () => { kicked += 1; },
      onState: () => () => {},
      onEvents: () => () => {},
      subscribe() {},
      call: async () => ({ value: null, cached: null, deferred: null }),
    }),
  });
  try {
    fleet.setMachines([{ id: "vm_1", name: "Nube", wakes: true, kind: "organization", hosted: true, context: "ctx_a", organizationId: "org_a" }]);
    fleet.observe("vm_1", "stopped", "ctx_a");
    fleet.observe("vm_1", "online", "ctx_a");
    assert.equal(retried, 1, "observe(online) reintenta sesiones bloqueadas con machine_stopped");
    assert.equal(kicked, 0);

    fleet.observe("vm_1", "stopped", "ctx_a");
    blocked = null;
    fleet.observe("vm_1", "online", "ctx_a");
    assert.equal(kicked, 1, "observe(online) llama kick si no hay bloqueo pero la sesión sigue fuera de línea");
  } finally {
    fleet.close();
  }
});

}

// Merged from ticket-admission-and-wake.test.ts
{
const turn = () => new Promise((resolve) => setImmediate(resolve));

function createTicketFleet(reply: () => TicketAdmissionReply | null, random = () => 0.5) {
  let tickets = 0;
  const sockets: Array<{ protocols?: string[]; close(): void }> = [];
  const relay = new RelaySession(
    {
      endpoint: "wss://connect.danil.ai",
      computerId: "m1",
      random,
      getAdmission: async () => {
        tickets += 1;
        const failure = reply();
        if (failure) throw classifyTicketAdmissionFailure(failure);
        return {
          url: "wss://connect.danil.ai/v1/machines/m1/session",
          ticket: `t-${tickets}`,
          protocol: "danil.machine-session.v1",
        };
      },
    },
    (_url, protocols) => {
      const socket = {
        protocol: "danil.machine-session.v1",
        protocols,
        readyState: 1,
        onopen: null,
        onclose: null,
        onmessage: null,
        onerror: null,
        send() {},
        close() {},
      };
      sockets.push(socket);
      return socket as unknown as SocketLike;
    },
  );
  const fleet = new Fleet({ connect: () => relayLink(relay as never, () => relay.state()) });
  fleet.setMachines([{ id: "m1", name: "VM", wakes: false, kind: "organization", context: "ctx" } as never]);
  return { relay, fleet, tickets: () => tickets, sockets };
}

test("classifyTicketAdmissionFailure classifies definitive vs transient ticket errors", () => {
  const now = () => Date.parse("2026-12-02T12:00:00Z");
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "machine_stopped" }, now),
    { kind: "blocked", code: "machine_stopped" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "machine_unreachable" }, now),
    { kind: "blocked", code: "machine_unreachable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "license" }, now),
    { kind: "blocked", code: "license_required" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "license_required" }, now),
    { kind: "blocked", code: "license_required" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "not_remotely_startable" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "not_remotely_startable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409 }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "conflict" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "other_conflict" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "other_conflict" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "missing" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "machine_not_found" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "runs_on_denied" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "runs_on_denied" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403 }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "forbidden" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "csrf_failed" }, now),
    { kind: "retry", code: "csrf_failed" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "operation_in_progress", retryAfter: "3" }, now),
    { kind: "retry", code: "operation_in_progress", retryAfterMs: 3_000, maxRetries: TRANSIENT_CONFLICT_MAX_RETRIES },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({
      kind: "error",
      status: 409,
      code: "ticket_already_issued",
      retryAfter: "Wed, 02 Dec 2026 12:00:04 GMT",
    }, now),
    { kind: "retry", code: "ticket_already_issued", retryAfterMs: 4_000, maxRetries: TRANSIENT_CONFLICT_MAX_RETRIES },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 429, retryAfter: "7" }, now),
    { kind: "retry", code: "rate_limited", retryAfterMs: 7_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_starting", retryAfter: "2" }, now),
    { kind: "retry", code: "machine_starting", retryAfterMs: 2_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 401 }, now),
    { kind: "retry", code: "unauthorized" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_unreachable" }, now),
    { kind: "retry", code: "machines_unavailable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_stopped", retryAfter: "2" }, now),
    { kind: "retry", code: "machines_unavailable", retryAfterMs: 2_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 429, code: "machine_unreachable" }, now),
    { kind: "retry", code: "rate_limited" },
  );
  assert.equal(parseRetryAfterMs("invalid", now), undefined);
  assert.equal(parseRetryAfterMs("Wed, 02 Dec 2026 11:59:50 GMT", now), 0);
});

test("reconnectDelayMs applies equal jitter and respects bounded Retry-After floor", () => {
  for (let i = 0; i < BACKOFF.length; i += 1) {
    const step = BACKOFF[i];
    assert.equal(reconnectDelayMs(i, undefined, () => 0), step / 2);
    assert.equal(reconnectDelayMs(i, undefined, () => 0.5), Math.round(step * 0.75));
    assert.equal(reconnectDelayMs(i, undefined, () => 1), step);
  }
  assert.equal(reconnectDelayMs(0, 4_000, () => 0), 4_000);
  assert.equal(reconnectDelayMs(0, 4_000, () => 0.5), 4_400);
  assert.equal(reconnectDelayMs(0, 4_000, () => 1), 4_800);
  assert.equal(reconnectDelayMs(0, 999_999, () => 0), MAX_RETRY_AFTER_MS);
  assert.equal(reconnectDelayMs(0, 999_999, () => 1), MAX_RETRY_AFTER_MS + 1_000);
});

for (const refusal of [
  { kind: "error", status: 409 },
  { kind: "error", status: 409, code: "not_remotely_startable" },
  { kind: "missing" },
  { kind: "error", status: 403, code: "runs_on_denied" },
] as TicketAdmissionReply[]) {
  test(`RelaySession + Fleet stop passive loop on definitive ticket refusal (${refusal.kind}/${"code" in refusal ? refusal.code ?? "none" : "none"})`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let current: TicketAdmissionReply | null = refusal;
    const s = createTicketFleet(() => current);
    t.after(() => s.relay.close());
    await turn();
    assert.equal(s.tickets(), 1);
    assert.equal(s.relay.blocked(), "machine_unreachable");
    assert.equal(s.fleet.license("ctx"), null);

    for (let i = 0; i < 12; i += 1) {
      t.mock.timers.tick(10_000);
      await turn();
    }
    assert.equal(s.tickets(), 1, "no passive 10s polling loop");

    s.fleet.retry();
    await turn();
    assert.equal(s.tickets(), 2, "manual Retry triggers a fresh attempt");

    current = null;
    s.fleet.observe("m1", "online", "ctx");
    await turn();
    assert.equal(s.tickets(), 3, "online transition unblocks session");
    assert.equal(s.relay.blocked(), null);
    assert.equal(s.sockets.length, 1);
  });
}

test("RelaySession honors Retry-After + jitter on transient 409/429/503 and caps persistent conflicts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let current: TicketAdmissionReply | null = {
    kind: "error",
    status: 409,
    code: "operation_in_progress",
    retryAfter: "4",
  };
  const s = createTicketFleet(() => current, () => 0.5);
  t.after(() => s.relay.close());
  await turn();
  assert.equal(s.tickets(), 1);
  assert.equal(s.relay.blocked(), null);

  // With Retry-After=4s and random=0.5, wait = 4400ms (4000 + 0.5 * 800).
  t.mock.timers.tick(4_399);
  await turn();
  assert.equal(s.tickets(), 1, "respects Retry-After floor + jitter");
  t.mock.timers.tick(1);
  await turn();
  assert.equal(s.tickets(), 2);

  // Exhaust TRANSIENT_CONFLICT_MAX_RETRIES: 1 initial + 5 retries = 6 attempts, then blocks.
  for (let i = 0; i < TRANSIENT_CONFLICT_MAX_RETRIES; i += 1) {
    t.mock.timers.tick(12_000);
    await turn();
  }
  assert.equal(s.tickets(), 1 + TRANSIENT_CONFLICT_MAX_RETRIES);
  assert.equal(s.relay.blocked(), "machine_unreachable");

  t.mock.timers.tick(60_000);
  await turn();
  assert.equal(s.tickets(), 1 + TRANSIENT_CONFLICT_MAX_RETRIES, "stops after persistent conflict budget");

  // Manual Retry recovers into 429/503 retry flow without blocking.
  current = { kind: "error", status: 429, retryAfter: "3" };
  s.fleet.retry();
  await turn();
  assert.equal(s.tickets(), 2 + TRANSIENT_CONFLICT_MAX_RETRIES);
  assert.equal(s.relay.blocked(), null);
  t.mock.timers.tick(3_300);
  await turn();
  assert.equal(s.tickets(), 3 + TRANSIENT_CONFLICT_MAX_RETRIES);
  current = null;
  t.mock.timers.tick(12_000);
  await turn();
  assert.equal(s.sockets.length, 1);
});

test("createAutoWaker skips background retries on definitive failures and allows explicit user wake", async () => {
  for (const error of [
    new FleetError("machine_off", "vm1", "machine_unreachable", false),
    new FleetError("machine_unreachable", "vm1"),
    new FleetError("not_remotely_startable", "vm1"),
    new FleetError("license_required", "vm1"),
  ]) {
    let attempts = 0;
    let timers = 0;
    let currentError: unknown = error;
    const fleet = {
      machines: () => [{ id: "vm1", name: "VM", wakes: true, hosted: true, context: "ctx", linked: new Set(["ws"]) }],
      power: () => "off",
      lists: () => true,
      wake: async () => {
        attempts += 1;
        if (currentError) throw currentError;
      },
    } as unknown as Fleet;
    const waker = createAutoWaker({
      fleet: () => fleet,
      activeTarget: () => ({ context: "ctx", workspace: "ws" }),
      setTimer: () => {
        timers += 1;
        return timers as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
    });
    waker.wake("ctx", "ws", { auto: true });
    await turn();
    assert.equal(attempts, 1);
    assert.equal(timers, 0, `no background retries for ${error.code}/${String(error.detail)}`);

    waker.wake("ctx", "ws", { auto: true });
    await turn();
    assert.equal(attempts, 1, "subsequent auto wake stays suppressed");

    currentError = null;
    waker.wake("ctx", "ws");
    await turn();
    assert.equal(attempts, 2, "explicit user wake bypasses suppression and succeeds");
    waker.close();
  }
});

test("resolveWebWake distinguishes missing permission, not_remotely_startable, machine_unreachable and transient failures", async () => {
  let wakes = 0;
  let refreshes = 0;
  let unstartableMarks = 0;
  const run = (permitted: boolean, wake: () => Promise<Parameters<typeof resolveWebWake>[0]["wake"] extends () => Promise<infer R> ? R : never>) =>
    resolveWebWake({
      permitted,
      wake,
      onRefresh: () => { refreshes += 1; },
      onUnstartable: () => { unstartableMarks += 1; },
    });

  assert.equal(await run(false, async () => { wakes += 1; return { kind: "unavailable", status: 503 }; }), "not_startable");
  assert.equal(wakes, 0);
  assert.equal(unstartableMarks, 0);

  assert.equal(await run(true, async () => ({ kind: "error", status: 409, code: "not_remotely_startable" })), "not_startable");
  assert.equal(unstartableMarks, 1);

  assert.equal(await run(true, async () => ({ kind: "error", status: 409, code: "machine_unreachable" })), false);
  assert.equal(unstartableMarks, 2);

  assert.equal(await run(true, async () => ({ kind: "error", status: 503 })), false);
  assert.equal(unstartableMarks, 2, "transient 503 never calls markUnstartable");

  assert.equal(await run(true, async () => ({ kind: "unauthorized" })), false);
  assert.equal(refreshes, 1);
  assert.equal(unstartableMarks, 2, "unauthorized refreshes without marking unstartable");

  const admission = { url: "wss://connect.danil.ai/v1/machines/m1/session", ticket: "t-ok", protocol: "danil.machine-session.v1" };
  assert.deepEqual(await run(true, async () => ({ kind: "ok", value: admission })), { ok: true, admission });
  assert.equal(refreshes, 2);
});

test("fromRelay preserves machine_starting, capacity, plan, storage, timeout and queue errors", () => {
  assert.equal(fromRelay({ code: "machine_starting" }, "m1").code, "machine_off");
  assert.equal(fromRelay({ code: "machine_starting" }, "m1").detail, "machine_starting");
  assert.equal(fromRelay({ code: "insufficient_capacity" }, "m1").code, "no_capacity");
  assert.equal(fromRelay({ code: "entitlement_revoked" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "suspended" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "machine_suspended" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "storage_busy" }, "m1").code, "storage_busy");
  assert.equal(fromRelay({ code: "start_timeout" }, "m1").code, "start_timeout");
  assert.equal(fromRelay({ code: "queue_full" }, "m1").code, "queue_full");
});

test("machinesQuery.wake forwards AbortSignal to underlying client.wake and cancels Retry-After wait", async () => {
  let posts = 0;
  let seenSignal: AbortSignal | null | undefined;
  const ac = new AbortController();
  const base = machinesClient({
    endpoint: "https://edge.danil.ai/v1",
    transport: {
      call: async () => new Response(JSON.stringify({ machines: [] }), { status: 200 }),
      mutation: async (_path, init) => {
        posts += 1;
        seenSignal = init?.signal;
        if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        return new Response(JSON.stringify({ code: "machine_starting" }), {
          status: 503,
          headers: { "Retry-After": "10" },
        });
      },
    },
    random: () => 0,
  });
  const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
  const q = machinesQuery(base);
  const pending = q.wake("cmp_1", { signal: ac.signal });
  await settle();
  assert.equal(seenSignal, ac.signal, "machinesQuery.wake debe propagar signal hasta transport.mutation");
  ac.abort();
  await settle();
  const answer = await pending;
  assert.deepEqual(answer, { kind: "error", status: null, code: "aborted" });
  assert.equal(posts, 1);
});

test("Fleet.refreshAdmission refreshes open pooled relay sessions only for the matching context", async (t) => {
  const pool = createContextRelayPool();
  const socketsByCtx = new Map<string, Array<{ sent: Record<string, unknown>[]; onopen: ((ev: unknown) => void) | null; onmessage: ((ev: { data: unknown }) => void) | null; onclose: ((ev: { code: number }) => void) | null; onerror: ((ev: unknown) => void) | null; readyState: number; protocol: string; send(data: string): void; close(): void }>>();
  const ticketsByCtx = new Map<string, number>();
  const fleet = new Fleet({
    self: null,
    connect: (info) => {
      const ctx = info.context ?? "";
      const create = () => {
        const relay = new RelaySession(
          {
            endpoint: "wss://connect.danil.ai",
            computerId: info.id,
            renewInChannel: () => true,
            getAdmission: async () => {
              const n = (ticketsByCtx.get(ctx) ?? 0) + 1;
              ticketsByCtx.set(ctx, n);
              return {
                url: `wss://connect.danil.ai/v1/machines/${info.id}/session`,
                ticket: `${ctx}-t${n}`,
                protocol: "danil.machine-session.v1",
                session_expires_at: new Date(Date.now() + 300_000).toISOString(),
              };
            },
          },
          () => {
            const list = socketsByCtx.get(ctx) ?? [];
            const socket = {
              protocol: "danil.machine-session.v1",
              readyState: 1,
              sent: [] as Record<string, unknown>[],
              onopen: null as ((ev: unknown) => void) | null,
              onmessage: null as ((ev: { data: unknown }) => void) | null,
              onclose: null as ((ev: { code: number }) => void) | null,
              onerror: null as ((ev: unknown) => void) | null,
              send(data: string) { this.sent.push(JSON.parse(data)); },
              close() { this.readyState = 3; },
            };
            list.push(socket);
            socketsByCtx.set(ctx, list);
            return socket;
          },
        );
        return relayLink(relay, () => relay.state());
      };
      return pool.link(info.id, create, undefined, info.context);
    },
  });
  t.after(() => fleet.close());

  fleet.setMachines([
    { id: "m1", name: "M1", wakes: false, context: "ctx_a" },
    { id: "m2", name: "M2", wakes: false, context: "ctx_b" },
  ]);
  await new Promise((r) => setImmediate(r));
  socketsByCtx.get("ctx_a")?.[0]?.onopen?.({});
  socketsByCtx.get("ctx_b")?.[0]?.onopen?.({});
  assert.equal(ticketsByCtx.get("ctx_a"), 1);
  assert.equal(ticketsByCtx.get("ctx_b"), 1);

  const refreshing = fleet.refreshAdmission("ctx_a");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(ticketsByCtx.get("ctx_a"), 2, "target context requests a fresh ticket");
  assert.equal(ticketsByCtx.get("ctx_b"), 1, "unrelated context is untouched");
  const authA = socketsByCtx.get("ctx_a")?.[0]?.sent.filter((f) => f.type === "auth") ?? [];
  assert.equal(authA.length, 1);
  assert.equal(authA[0].ticket, "ctx_a-t2");
  socketsByCtx.get("ctx_a")?.[0]?.onmessage?.({ data: JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  await refreshing;
});

}
