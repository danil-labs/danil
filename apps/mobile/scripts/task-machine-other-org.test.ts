/**
 * Reproducción (bug de producción en `app.danil.ai/m/task/…`: «Algo falló: unknown_machine: mch_…»).
 * El teléfono lista solo las máquinas de su contexto (`contextFor`: la organización activa o el
 * `default_context` del conjunto, que la web cambia con `identity/organizations/select`). Una tarea en
 * la VM de staff de otra organización de la persona queda sin máquina en la flota.
 *
 * Diseño «la máquina de una tarea se resuelve por la tarea»: la pantalla de la tarea fija su máquina (`Host.hold`)
 * y, si no está en la flota, la resuelve bajo demanda (`resolveTaskMachine`: catálogo → contexto de su organización →
 * una lectura de `/v1/machines`) y la fija (`AccountFleet.pin`). Nunca se llama `identity/organizations/select`.
 *
 *   node --test apps/mobile/scripts/task-machine-other-org.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SocketLike } from "../../../packages/features/machines/src/model/relay-frames.ts";
import type { Computer } from "../../../packages/platform-client/src/api.ts";
import { taskScreenReachability } from "../src/lib/authGuard.ts";
import { contextFor, sessionSetOf } from "../src/lib/edge-sessions.ts";
import { accountFleet, type Host } from "../src/lib/hosts.ts";
import { resolveTaskMachine } from "../src/lib/task-machine.ts";
import { taskHostOf } from "../src/lib/task-host.ts";
import { edgeControlPlane } from "../src/lib/edge.ts";

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { type: string; id?: string; command?: string }[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  url: string;
  protocols: string[];
  constructor(url: string, protocols: string[] = []) {
    this.url = url;
    this.protocols = protocols;
    FakeSocket.all.push(this);
  }
  get protocol() {
    return this.protocols[0];
  }
  open(state: string) {
    this.readyState = 1;
    this.onopen?.({});
    this.onmessage?.({ data: JSON.stringify({ type: "state", state }) });
  }
  send(data: string) {
    const m = JSON.parse(data);
    this.sent.push(m);
    if (m.type === "call") setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "result", id: m.id, value: { ok: true } }) }), 0);
  }
  close(code = 1000, reason?: string) {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** La VM de staff (organización A, apagada) y la de la organización B. */
const STAFF = { computer_id: "mch_staff", name: "mch_staff", state: "stopped", provider: null, wakeable: true } as Computer;
const OTHER = { computer_id: "mch_b", name: "VM B", state: "online", provider: null, wakeable: true } as Computer;
/** `GET /v1/identity/sessions`: tres organizaciones; la web eligió B (`default_context`). */
const SESSIONS = sessionSetOf({
  default_context: "ctx_b",
  items: [{ contexts: [{ context_id: "ctx_a", org: "org_a" }, { context_id: "ctx_b", org: "org_b" }, { context_id: "ctx_c", org: "org_c" }] }],
});
/** `GET /v1/machines` por contexto. */
const LISTED: Record<string, Computer[]> = { ctx_a: [STAFF], ctx_b: [OTHER], ctx_c: [] };
/** `task.error` de `src/lib/i18n.ts` (es), lo que pinta `fail` en la pantalla de la tarea; i18n importa Expo y no carga en Node. */
const taskError = (detail: string) => `Algo falló: ${detail}`;
/** Lo que manda `sendToTask` (`src/lib/engine.ts`, que importa `@danil/chat`): el mismo `send_message` por el `Host`. */
const sendToTask = (host: Host, workspace: string, folder: string, session: string) =>
  host.call("send_message", workspace, { provider: "claude", project: folder, session, prompt: "hola", model: null, effort: null, permissionMode: null, attachments: [] });

test("con la organización B activa, la tarea en la VM de staff de A no queda sin máquina (missing_host): se resuelve por la tarea", async (t) => {
  FakeSocket.all = [];
  const context = contextFor(SESSIONS, "org_b");
  assert.equal(context, "ctx_b", "el teléfono lleva el contexto de la organización activa");
  const machines = accountFleet(
    { endpoint: "wss://connect.example", admit: async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" }) },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  const hosts = machines.set(LISTED[context!], context!);
  await sleep(5);
  // `/m/task/mch_staff/<workspace>/<folder>/<id>`: la pantalla busca la máquina por id (`hostOf`).
  let host = hosts.find((h) => h.id === STAFF.computer_id);
  assert.equal(host, undefined, "el arranque lee solo la organización activa");
  // Fallo: se resuelve por la tarea (workspace → organización → su contexto → una lectura) y se fija.
  const reads: string[] = [];
  const found = await resolveTaskMachine({
    owners: async () => new Map([["w_a", { org: "org_a", context: "ctx_a", session: "s" }]]),
    machinesIn: async (ctx) => { reads.push(ctx); return { kind: "ok", value: LISTED[ctx] }; },
  }, STAFF.computer_id, "w_a");
  assert.deepEqual(reads, ["ctx_a"], "una sola lectura de máquinas, con el contexto de la organización de la tarea");
  if (found) host = machines.pin(found.computer, found.context, found.org);
  const reach = taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: Boolean(host), hasView: false });
  assert.notEqual(reach, "missing_host", "una tarea de otra organización de la persona se abre: su máquina se resuelve por su organización");
});

test("la pantalla conserva la máquina de A y la lista se relee con el contexto de B: «Algo falló: unknown_machine: mch_staff»", async (t) => {
  FakeSocket.all = [];
  const machines = accountFleet(
    {
      endpoint: "wss://connect.example",
      admit: async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" }),
      wake: async (id) => { setTimeout(() => FakeSocket.all.filter((s) => s.url.includes(id)).at(-1)?.open("online"), 0); return true; },
    },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  // Al abrir la tarea el contexto era A (su organización): la VM de staff es de la flota y la pantalla tiene su `Host`.
  const [staff] = machines.set(LISTED.ctx_a, "ctx_a");
  await sleep(5);
  // La pantalla abierta fija su máquina (`holdTask` → `Host.hold`).
  const release = staff.hold?.();
  t.after(() => release?.());
  // La web cambió de organización (`default_context` = B) y el teléfono relee su lista con ese contexto
  // (volver al frente, `reloadComputers`): la VM de staff sale de la flota, pero el `Host` sigue en la
  // pantalla (o en `taskQueue`) hasta el próximo render.
  const after = machines.set(LISTED[contextFor(SESSIONS, null)!], contextFor(SESSIONS, null)!);
  assert.equal(after.some((h) => h.id === STAFF.computer_id), false, "la lista de B nunca trae la máquina de A (SEC-3)");
  assert.equal(machines.pinnedHost(STAFF.computer_id, "ctx_a"), staff, "la relectura de B conserva la máquina fijada de A, con su contexto");
  const error = await sendToTask(staff, "w_a", "", "s1").then(() => null, (e: unknown) => e);
  // Lo que pinta `fail` en `src/app/task/[host]/[workspace]/[folder]/[id].tsx`.
  const shown = error ? taskError(error instanceof Error ? error.message : String(error)) : null;
  assert.equal(shown?.includes("unknown_machine") ?? false, false, `la persona nunca ve un código crudo; hoy ve: ${shown}`);
  assert.equal(error, null, "el mensaje de una tarea abierta llega a su máquina aunque la lista activa sea de otra organización");
});

/** Una flota con B en la lista y la VM de staff de A fijada por la pantalla de la tarea (`pin`). */
async function pinnedStaff(t: { after(fn: () => void): void }, admit?: (id: string, context?: string) => Promise<never>) {
  FakeSocket.all = [];
  const revoked: string[] = [];
  let accountUnauthorized = 0;
  const machines = accountFleet(
    {
      endpoint: "wss://connect.example",
      admit: admit ?? (async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" })),
      onRevoked: (machine) => revoked.push(machine),
      onUnauthorized: () => accountUnauthorized++,
    },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  machines.set(LISTED.ctx_b, "ctx_b");
  const host = machines.pin({ ...STAFF, state: "online" }, "ctx_a", "org_a");
  await sleep(5);
  return { machines, host, revoked, unauthorized: () => accountUnauthorized };
}

test("falla cerrado: un 403 del ticket de la máquina fijada de otra organización la suelta al momento y cierra su enlace", async (t) => {
  const forbidden = async () => { throw Object.assign(new Error("forbidden"), { code: "forbidden", kind: "blocked", status: 403 }); };
  const { machines, revoked, unauthorized } = await pinnedStaff(t, forbidden as never);
  await sleep(20);
  assert.deepEqual(revoked, ["mch_staff"], "la fijación se suelta");
  assert.equal(machines.pinnedHost(STAFF.computer_id, "ctx_a"), undefined, "y la máquina sale de la flota");
  assert.equal(unauthorized(), 0, "el 403 de esa membresía no cierra la sesión de la persona");
});

test("falla cerrado: su contexto sale del conjunto de sesiones; la relectura de la activa no la quita", async (t) => {
  const { machines, revoked } = await pinnedStaff(t);
  machines.set(LISTED.ctx_b, "ctx_b");
  assert.ok(machines.pinnedHost(STAFF.computer_id, "ctx_a"), "releer B no quita la fijada de A");
  machines.prune(["ctx_a", "ctx_b", "ctx_c"]);
  assert.deepEqual(revoked, [], "su contexto sigue en el conjunto");
  machines.prune(["ctx_b", "ctx_c"]);
  assert.deepEqual(revoked, ["mch_staff"]);
  assert.equal(machines.pinnedHost(STAFF.computer_id, "ctx_a"), undefined);
});

test("falla cerrado: 401/403 de la lectura de su contexto, o la lista sin ella, no resuelve nada", async () => {
  const base = { owners: async () => new Map([["w_a", { org: "org_a", context: "ctx_a", session: "s" }]]) };
  for (const answer of [{ kind: "unauthorized" }, { kind: "error", status: 403 }, { kind: "ok", value: [] }]) {
    assert.equal(await resolveTaskMachine({ ...base, machinesIn: async () => answer as never }, STAFF.computer_id, "w_a"), null);
  }
  const noRead = async () => { throw new Error("no debe leer"); };
  assert.equal(await resolveTaskMachine({ owners: async () => new Map(), machinesIn: noRead }, STAFF.computer_id, "w_a"), null, "sin la organización en el catálogo no se lee nada");
  // Sin contexto: se admite solo esa organización; identity la rechaza (SSO, MFA, suspendida) → nada.
  const admitted: string[] = [];
  const pending = { owners: async () => new Map([["w_a", { org: "org_a", context: null, session: "s" }]]), machinesIn: noRead };
  assert.equal(await resolveTaskMachine({ ...pending, admit: async (org) => { admitted.push(org); throw Object.assign(new Error("organization_auth_required"), { status: 409 }); } }, STAFF.computer_id, "w_a"), null);
  assert.deepEqual(admitted, ["org_a"]);
});

test("abrir una tarea de otra organización por el borde: alta perezosa de su contexto, una lectura de máquinas con él y nunca organizations/select", async () => {
  const calls: { method: string; path: string; context: string | null }[] = [];
  const request: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    calls.push({ method: req.method, path, context: req.headers.get("x-danil-session") });
    if (path === "/v1/identity/sessions") return Response.json({ default_context: "ctx_b", items: [{ contexts: [{ context_id: "ctx_a", org: "org_a" }, { context_id: "ctx_b", org: "org_b" }] }] });
    if (path === "/v1/identity/sessions/catalog") {
      const admittedA = calls.some((c) => c.path === "/v1/identity/contexts");
      return Response.json({ items: [{ session_id: "s1", contexts: [{ context_id: admittedA ? "ctx_a" : null, admission_required: !admittedA, org: "org_a", workspaces: [{ engine_workspace_id: "w_a" }] }, { context_id: "ctx_b", org: "org_b", workspaces: [] }] }] });
    }
    if (path === "/v1/identity/csrf") return Response.json({ csrf_token: "c" });
    if (path === "/v1/identity/contexts" && req.method === "POST") return Response.json({ context_id: "ctx_a" }, { status: 201 });
    if (path === "/v1/machines") {
      const ctx = req.headers.get("x-danil-session") ?? "";
      const org = ctx === "ctx_a" ? "org_a" : "org_b";
      return Response.json({ items: [{ machine_id: "mch_staff", organization_id: "org_a", name: "staff", state: "running", connection: "connected" }] }, { headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": org } });
    }
    return Response.json({ code: "not_found" }, { status: 404 });
  };
  let expired = 0;
  const plane = edgeControlPlane({ origin: "https://edge.example", timeoutMs: 1000 }, { fetch: request, context: () => "ctx_b", organization: () => "org_b", onUnauthorized: () => expired++ });
  await plane.sessions();
  const found = await plane.taskMachine("mch_staff", "w_a");
  assert.equal(found?.context, "ctx_a");
  assert.equal(found?.computer.computer_id, "mch_staff");
  const machineReads = calls.filter((c) => c.path === "/v1/machines");
  assert.equal(machineReads.length, 1, "una sola lectura de máquinas");
  assert.equal(machineReads[0].context, "ctx_a", "con el contexto de la organización de la tarea");
  assert.equal(calls.filter((c) => c.path.includes("organizations/select")).length, 0, "nunca POST /v1/identity/organizations/select");
  assert.deepEqual(calls.filter((c) => c.method !== "GET").map((c) => c.path), ["/v1/identity/contexts"], "solo el alta perezosa del contexto de esa organización; nada cambia default_context");
  assert.equal(expired, 0);
});

test("SEC-3 (a): la misma máquina en dos organizaciones son dos miembros, dos tickets y dos enlaces; la tarea de A nunca usa el de B", async (t) => {
  FakeSocket.all = [];
  const tickets: string[] = [];
  const machines = accountFleet(
    { endpoint: "wss://connect.example", admit: async (id, context) => { tickets.push(`${context}/${id}`); return { url: `wss://connect.example/v1/machines/${id}/session?ctx=${context}`, ticket: `t-${context}`, protocol: "danil.machine-session.v1" }; } },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  const SHARED = { ...STAFF, computer_id: "mch_shared", state: "online" } as Computer;
  const [inB] = machines.set([SHARED], "ctx_b");
  const inA = machines.pin(SHARED, "ctx_a", "org_a");
  await sleep(5);
  assert.notEqual(inA, inB, "dos Host");
  assert.equal(inA.context, "ctx_a");
  assert.equal(inB.context, "ctx_b");
  assert.deepEqual(tickets.sort(), ["ctx_a/mch_shared", "ctx_b/mch_shared"], "un ticket por organización");
  const sockets = FakeSocket.all.filter((s) => s.url.includes("mch_shared"));
  assert.equal(sockets.length, 2, "dos enlaces");
  for (const socket of sockets) socket.open("online");
  await sleep(5);
  await sendToTask(inA, "w_a", "", "s1");
  const sentOn = sockets.filter((s) => s.sent.some((m) => m.type === "call" && m.command === "send_message"));
  assert.deepEqual(sentOn.map((s) => s.protocols[1]), ["ticket.t-ctx_a"], "el envío de la tarea de A sale solo por el enlace con ticket de A");
  // Los eventos del enlace de A llegan solo a quien escucha el Host de A.
  const heard: string[] = [];
  const offA = inA.onEvents(() => heard.push("A"));
  const offB = inB.onEvents(() => heard.push("B"));
  const socketA = sockets.find((s) => s.protocols[1] === "ticket.t-ctx_a")!;
  socketA.onmessage?.({ data: JSON.stringify({ type: "events", runtime: "rt", cursor: 1, replay: false, events: [{ name: "chat", payload: { session: "s1", kind: "delta" } }] }) });
  await sleep(5);
  offA();
  offB();
  assert.ok(heard.includes("A"), "A oye su evento");
  assert.equal(heard.includes("B"), false, "B nunca oye los eventos del enlace de A");
  // Releer B no toca el miembro de A, y soltar A no toca el de B.
  machines.set([SHARED], "ctx_b");
  machines.unpin("mch_shared", "ctx_a");
  const listed = machines.set([SHARED], "ctx_b");
  assert.deepEqual(listed.map((h) => h.context), ["ctx_b"], "la lista de B solo trae el Host de B");
});

test("SEC-3 (c): pedir la máquina de una tarea que no es de la organización de esa tarea falla cerrado (sin fijar ni ticket)", async () => {
  // El workspace es de B; la máquina (de A) no está en la lista de B: nada se fija y no hay ticket.
  const found = await resolveTaskMachine({
    owners: async () => new Map([["w_b", { org: "org_b", context: "ctx_b", session: "s" }]]),
    machinesIn: async (ctx) => ({ kind: "ok", value: LISTED[ctx] }),
  }, STAFF.computer_id, "w_b");
  assert.equal(found, null);
});

test("falla cerrado por el borde: un 401 o 403 del ticket con el contexto de la otra organización la suelta, sin tocar la sesión de la persona", async (t) => {
  for (const status of [401, 403]) {
    FakeSocket.all = [];
    const request: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      if (path === "/v1/identity/csrf") return Response.json({ csrf_token: "c" });
      const ctx = req.headers.get("x-danil-session") ?? "";
      const echo = { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": ctx === "ctx_a" ? "org_a" : "org_b", "content-type": "application/problem+json" };
      if (path === `/v1/machines/${STAFF.computer_id}/tickets`) return Response.json({ code: status === 401 ? "unauthorized" : "forbidden" }, { status, headers: echo });
      return Response.json({ code: "not_found" }, { status: 404, headers: echo });
    };
    let expired = 0;
    const plane = edgeControlPlane({ origin: "https://edge.example", timeoutMs: 1000 }, { fetch: request, context: () => "ctx_b", organization: () => "org_b", onUnauthorized: () => expired++ });
    const revoked: string[] = [];
    let accountUnauthorized = 0;
    const machines = accountFleet(
      { endpoint: "wss://connect.example", admit: (id, context) => plane.admit(id, context), onRevoked: (m) => revoked.push(m), onUnauthorized: () => accountUnauthorized++ },
      (url, protocols) => new FakeSocket(url, protocols),
    );
    t.after(() => machines.close());
    machines.set(LISTED.ctx_b, "ctx_b");
    machines.pin({ ...STAFF, state: "online" }, "ctx_a", "org_a");
    await sleep(30);
    assert.deepEqual(revoked, [STAFF.computer_id], `${status}: la fijación se suelta`);
    assert.equal(machines.pinnedHost(STAFF.computer_id, "ctx_a"), undefined, `${status}: y sale de la flota`);
    assert.equal(accountUnauthorized + expired, 0, `${status}: la sesión de la persona no se toca`);
    machines.close();
  }
});

test("la tarea usa el Host de su organización: la de la lista si su workspace es de la activa o se resolvió con ese contexto; la fijada si es de otra; ninguna mientras no se sabe", () => {
  const listed = { id: "m", context: "ctx_b" } as never;
  const pinnedA = { id: "m", context: "ctx_a" } as never;
  const base = {
    hosts: [listed],
    listedContext: "ctx_b",
    ofActive: (ws: string) => (ws === "w_b" ? true : ws === "w_?" ? null : false),
    resolved: (_id: string, ws: string) => (ws === "w_a" ? "ctx_a" : ws === "w_new" ? "ctx_b" : undefined),
    pinnedHost: (_id: string, ctx: string) => (ctx === "ctx_a" ? pinnedA : undefined),
  };
  assert.equal(taskHostOf(base, "m"), listed, "sin workspace, solo la de la activa");
  assert.equal(taskHostOf(base, "m", "w_b"), listed);
  assert.equal(taskHostOf(base, "m", "w_a"), pinnedA, "la tarea de A usa el enlace de A aunque B tenga la misma máquina");
  assert.equal(taskHostOf(base, "m", "w_new"), listed, "un workspace de la activa fuera del directorio, resuelto con su contexto: la de la lista");
  assert.equal(taskHostOf(base, "m", "w_x"), undefined, "de otra organización sin resolver: nunca la de la lista");
  assert.equal(taskHostOf(base, "m", "w_?"), undefined, "sin directorio aún: nada");
  assert.equal(taskHostOf({ ...base, pinnedHost: () => undefined }, "m", "w_a"), undefined, "soltada (401/403): nada");
});
