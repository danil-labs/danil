import assert from "node:assert/strict";
import { test } from "node:test";
import { type SocketLike, RelaySession, SUBPROTOCOL, apiUrl, cachedAt, canAct, defaultComputer, groupWorkspaces, machineContracts, isManaged, systemOf, wakes, listComputers, powerOf, sessionProbe, sessionUrl, startComputer } from "../src/index.ts";
import { EventRecovery } from "../src/event-recovery.ts";
import type { EventsPage } from "../src/relay.ts";
import { type BlobFetch, accountAssetUrl, readAccountAsset } from "../src/index.ts";
import { EdgeError, edgeIdentity, edgeTransport } from "../src/edge.ts";
import { SCREEN_SUBPROTOCOL, createScreenAccess, screenEnd, screenProtocols, screenUrl } from "../src/index.ts";

{
{
class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  url: string;
  protocols?: string[];
  /** El servidor elige el primer subprotocolo ofrecido. */
  get protocol() { return this.protocols?.[0] ?? ""; }
  constructor(url: string, protocols?: string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function session() {
  FakeSocket.all = [];
  const relay = new RelaySession(
    { endpoint: "https://computers.example", computerId: "cmp_a", getToken: () => "jwt" },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  relay.start();
  return relay;
}

test("lo que salió por un socket caído falla con machine_lost; lo que espera sale al reabrir con su id, y `cached` llega aparte", async () => {
  const relay = session();
  await tick();
  const first = FakeSocket.all[0];
  const inflight = relay.call("id-0", "list_projects", "w", null, {});
  first.open();
  assert.equal(first.sent.at(-1)?.id, "id-0");
  first.close(1006);
  // No se reenvía a ciegas: quien llama decide si reintenta (R10).
  await assert.rejects(inflight, (e: { code: string; detail?: string }) => e.code === "machine_lost" && e.detail === "link_down");
  assert.equal(relay.reconnecting(), true);
  const pending = relay.call("id-1", "list_projects", "w", null, {});
  await new Promise((r) => setTimeout(r, 600));
  const second = FakeSocket.all[1];
  second.open();
  assert.equal(relay.reconnecting(), false);
  assert.deepEqual(second.sent.filter((m) => m.type === "call").map((m) => m.id), ["id-1"]);
  second.receive({ type: "result", id: "id-1", value: [1], cached: { updated_at: "2026-10-19T10:00:00Z" } });
  const result = await pending;
  assert.deepEqual(result.value, [1]);
  assert.equal(cachedAt(result.cached), Date.parse("2026-10-19T10:00:00Z"));
  relay.close();
});

test("solo una VM administrada se despierta; apagado es neutro", () => {
  assert.equal(powerOf("online"), "on");
  assert.equal(powerOf("stopped"), "off");
  assert.equal(powerOf("provisioning"), "off");
  assert.equal(powerOf("version_mismatch"), "outdated");
  assert.equal(isManaged({ provider: "aws-ec2" }), true);
  // La regla de la web: sin proveedor es una VM de antes; `kind` y `wakeable` mandan.
  assert.equal(wakes({ provider: null }), true);
  assert.equal(wakes({ provider: null, kind: "physical" }), false);
  assert.equal(wakes({ provider: "aws-ec2", wakeable: false }), false);
  assert.equal(canAct({ provider: "aws-ec2" }, "offline"), "wakes");
  assert.equal(canAct({ kind: "physical" }, "offline"), "asleep");
  assert.equal(canAct({ kind: "physical" }, "online"), "now");
  assert.equal(canAct({ provider: "aws-ec2" }, "outdated"), "outdated");
  const mac = { computer_id: "cmp_mac", provider: null, kind: "physical" };
  const vm = { computer_id: "cmp_vm", provider: "aws-ec2" };
  assert.equal(defaultComputer([mac, vm]), vm);
  assert.equal(defaultComputer([mac]), mac);
  assert.equal(systemOf("linux"), "linux");
  assert.equal(systemOf(" Darwin "), "macos");
  assert.equal(systemOf("win32"), "windows");
  assert.equal(systemOf("freebsd"), null);
  assert.equal(systemOf(null), null);
});

test("la API dice licencia, no tuya y error sin confundirlos", async () => {
  const answer = (status: number, body: unknown = null) => async () => ({ status, ok: status < 300, json: async () => body });
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "license_required" }))).kind, "license");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: { code: "unknown_user" } }))).kind, "no_account");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "unknown_user" }))).kind, "no_account");
  assert.equal((await listComputers("x.example", "t", answer(403))).kind, "error");
  assert.equal((await listComputers("x.example", "t", answer(401))).kind, "unauthorized");
  assert.equal((await startComputer("x.example", "t", "cmp", answer(404))).kind, "missing");
  const ok = await listComputers("x.example", "t", answer(200, [{ computer_id: "cmp_a", state: "online" }, { bad: 1 }]));
  assert.deepEqual(ok.kind === "ok" ? ok.value.map((c) => c.computer_id) : null, ["cmp_a"]);
  let seen: Record<string, string> | undefined;
  await listComputers("x.example", "tok", async (_url, init) => {
    seen = init?.headers;
    return { status: 200, ok: true, json: async () => [] };
  });
  assert.equal(seen?.authorization, "Bearer tok");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "access_denied" }))).code, "access_denied");
});

test("los contratos de la familia auditada", () => {
  const base = "d4541d178c64a065c1a4a0c693817eb84ad17052fd605815295fa1696955ef8f";
  const extended = "3972c281dba1b61f9ad06fc82fbf059af3dbc55770b0a1bcb59ce786ec0a56f1";
  const credentials = "f33064bff6afb3708517c13a90f327af5333cbd82b15a589a2373c80d79e6d51";
  const activity = "93b1c32f25c4fb5fd722079a5593f8316125d91e8ecf12e64c3d7e1f7aebae98";
  assert.deepEqual(machineContracts(base), [base, extended, credentials, activity]);
  assert.deepEqual(machineContracts("unknown"), ["unknown"]);
  assert.deepEqual(machineContracts(null), []);
});

const jwt = (exp: number, n = 1) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(exp / 1000), n })).toString("base64url")}.s`;

test("la sesión manda los contratos que habla en la URL, y solo los bien formados", () => {
  assert.equal(sessionUrl("https://c.example", "cmp_x", ["abc123", "mal formado", "abc123", "def.4"]), "wss://c.example/v1/computers/cmp_x/session?contracts=abc123,def.4");
  assert.equal(sessionUrl("https://c.example", "cmp_x", []), "wss://c.example/v1/computers/cmp_x/session");
});

test("antes de que venza el token se renueva con `auth` sin reconectar; 4005 reabre con uno nuevo", async () => {
  FakeSocket.all = [];
  let n = 0;
  const tokens: string[] = [];
  const relay = new RelaySession(
    {
      endpoint: "https://c.example",
      computerId: "cmp_a",
      contracts: ["abc123"],
      getToken: () => {
        const t = jwt(Date.now() + 46_000, ++n);
        tokens.push(t);
        return t;
      },
    },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  relay.start();
  await tick();
  const socket = FakeSocket.all[0];
  assert.ok(socket.url.endsWith("?contracts=abc123"));
  socket.open();
  await new Promise((r) => setTimeout(r, 1_100));
  const auth = socket.sent.filter((m) => m.type === "auth");
  assert.equal(auth.length, 1, "a fresh token goes over the open socket");
  assert.equal(auth[0].token, tokens[1]);
  assert.equal(FakeSocket.all.length, 1, "without reconnecting");
  socket.receive({ type: "auth", expires_at: new Date(Date.now() + 600_000).toISOString() });
  socket.close(4005);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(FakeSocket.all.length, 2, "an expired session opens again");
  assert.deepEqual(FakeSocket.all[1].protocols, [SUBPROTOCOL, `bearer.${tokens.at(-1)}`], "with a new token");
  relay.close();
});

test("cada `hello` del motor llega como `engine` con su contrato", async () => {
  const relay = session();
  await tick();
  const socket = FakeSocket.all[0];
  const seen: (string | null)[] = [];
  relay.onEngine((e) => seen.push(e.contract));
  socket.open();
  socket.receive({ type: "engine", contract: "old", host_version: "0.2.82" });
  socket.receive({ type: "engine", contract: "new", host_version: "0.2.86" });
  assert.deepEqual(seen, ["old", "new"]);
  assert.deepEqual(relay.engine(), { contract: "new", host_version: "0.2.86" });
  relay.close();
});

test("un upgrade que no abre pregunta por qué: con licencia faltante se detiene; si no lo sabe, reintenta", async () => {
  FakeSocket.all = [];
  let answer: "license_required" | null = "license_required";
  const relay = new RelaySession(
    { endpoint: "https://c.example", computerId: "cmp_a", getToken: () => "jwt", probe: async () => answer },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  relay.start();
  await tick();
  FakeSocket.all[0].close(1006);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(relay.blocked(), "license_required");
  assert.equal(FakeSocket.all.length, 1);
  answer = null;
  relay.retry();
  await tick();
  FakeSocket.all[1].close(1006);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(relay.blocked(), null);
  assert.equal(FakeSocket.all.length, 3, "an unknown failure reconnects as before");
  relay.close();
});

test("la sonda de la sesión dice license_required con el 403 del relay", async () => {
  const reply = (status: number) => async () => ({ status, ok: false, json: async () => ({ error: status === 403 ? "license_required" : "websocket_required" }) });
  assert.equal(await sessionProbe("https://c.example", "t", "cmp_a", reply(403)), "license_required");
  assert.equal(await sessionProbe("https://c.example", "t", "cmp_a", reply(426)), null);
});

test("un bloque MCP con valores escritos no sale al socket; uno con marcadores sale revisado", async () => {
  const relay = session();
  await tick();
  const socket = FakeSocket.all[0];
  socket.open();
  const plain = JSON.stringify({ mcpServers: { acme: { command: "npx", env: { ACME_TOKEN: "abc123" } } } });
  await assert.rejects(relay.call("m-1", "add_mcp_servers", "w", null, { bloque: plain }), (e: { code: string }) => e.code === "mcp_values_over_relay");
  await assert.rejects(relay.call("m-2", "set_memory_provider", "w", null, { id: "m", block: plain, readWrite: true }), (e: { code: string }) => e.code === "mcp_values_over_relay");
  await assert.rejects(relay.call("m-3", "add_mcp_servers", "w", null, { bloque: "{ ACME_TOKEN: abc" }), (e: { code: string }) => e.code === "mcp_block_invalid");
  assert.equal(socket.sent.filter((m) => m.type === "call").length, 0, "nada llegó al socket");
  // Con la clave repetida `JSON.parse` se queda con la última: viaja eso, no el texto original.
  const repeated = '{"acme":{"command":"npx","env":{"T":"${secret:mcp/acme/env/T}"},"args":[],"env":{"T":"${secret:mcp/acme/env/T}"}}}';
  const pending = relay.call("m-4", "add_mcp_servers", "w", null, { bloque: repeated });
  const sent = socket.sent.find((m) => m.id === "m-4") as { args: { bloque: string } };
  assert.equal(sent.args.bloque, JSON.stringify(JSON.parse(repeated)));
  socket.receive({ type: "result", id: "m-4", value: 1 });
  assert.equal((await pending).value, 1);
  relay.close();
});

/** Un relay con ticket que vence en `ms` (reloj simulado), con un contador de tickets. */
function admissionSession(ms: number, extra: { renewInChannel?: () => boolean } = {}) {
  FakeSocket.all = [];
  let n = 0;
  const relay = new RelaySession(
    {
      endpoint: "https://computers.example",
      computerId: "cmp_a",
      getAdmission: async () => ({ url: "wss://connect.danil.ai/v1/machines/cmp_a/session", ticket: `t${++n}`, protocol: "danil.machine-session.v1", session_expires_at: new Date(Date.now() + ms).toISOString() }),
      ...extra,
    },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  relay.start();
  return relay;
}
const turns = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test("renovación en el canal: un error del relay reabre; sin la capacidad, nunca manda auth", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const relay = admissionSession(60_000, { renewInChannel: () => true });
  await turns();
  FakeSocket.all[0].open();
  t.mock.timers.tick(55_000); await turns();
  FakeSocket.all[0].receive({ type: "auth", error: { code: "ticket_invalid" } });
  await turns();
  assert.equal(FakeSocket.all.length, 2);
  relay.close();
  const plain = admissionSession(60_000);
  t.after(() => plain.close());
  await turns();
  FakeSocket.all[0].open();
  t.mock.timers.tick(55_000); await turns();
  assert.ok(!FakeSocket.all[0].sent.some((m) => m.type === "auth"));
  assert.equal(FakeSocket.all.length, 2);
});
}

// Merged from event-recovery.test.ts
{
const page = (cursor: number, complete: boolean, events: number[], id = "epoch"): EventsPage => ({ cursor, runtime: "rt", replay: true,
  recovery: { id, through: 9, complete }, events: events.map(seq => ({ seq, name: "chat", payload: { text: "legitimately identical text" } })) });

test("malformed boundaries, missing sequence, overflow and explicit errors become a gap without advancing the resume cursor", () => {
  for (const invalid of [page(9, false, [9]), { ...page(9, true, [9]), recovery: "invalid" }, { ...page(9, true, []), events: [{ name: "chat", payload: {} }] }, { ...page(9, true, []), recovery: { id: "epoch", failed: true } }]) {
    const result = new EventRecovery().receive(invalid as EventsPage);
    assert.ok(result.handled && result.page); assert.equal(result.page.gap, true); assert.equal(result.page.cursor, null);
  }
  const overflow = new EventRecovery(1).receive(page(9, true, [9]));
  assert.ok(overflow.handled && overflow.page); assert.equal(overflow.page.gap, true);
});

test("a failed recovery cannot commit only its later suffix", () => {
  const recovery = new EventRecovery();
  recovery.receive(page(3, false, [1, 2, 3]));
  const failed = recovery.receive({ ...page(6, false, []), recovery: { id: "epoch", failed: true } });
  assert.ok(failed.handled && failed.page?.gap);
  assert.deepEqual(recovery.receive(page(9, true, [7, 8, 9])), { handled: true });
  const fresh = recovery.receive(page(9, true, [1, 2, 3, 7, 8, 9], "retry-epoch"));
  assert.ok(fresh.handled && fresh.page);
  assert.deepEqual(fresh.page.events?.map(event => event.seq), [1, 2, 3, 7, 8, 9]);
});
}

// Merged from assets.test.ts
{
const ENDPOINT = "https://computers.test";
const LOGO = `${ENDPOINT}/v1/workspaces/w1/logo`;
const serve = (status: number, blob: Blob, seen: { url?: string; auth?: string } = {}): BlobFetch => async (input, init) => {
  seen.url = input;
  seen.auth = init?.headers?.authorization;
  return { status, ok: status >= 200 && status < 300, blob: async () => blob };
};
const png = (bytes = 8) => new Blob([new Uint8Array(bytes)], { type: "image/png" });

test("el logo de la cuenta se lee con la sesión y solo del plano de control", async () => {
  const seen: { url?: string; auth?: string } = {};
  const blob = await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, png(), seen));
  assert.equal(blob?.type, "image/png");
  assert.equal(seen.url, LOGO);
  assert.equal(seen.auth, "Bearer jwt");
  // Otro origen: la sesión no sale.
  let asked = false;
  assert.equal(await readAccountAsset(ENDPOINT, "https://elsewhere.example/logo.png", "logo", "jwt", async () => { asked = true; throw new Error("no"); }), null);
  assert.equal(asked, false);
  assert.equal(accountAssetUrl(ENDPOINT, "no es una url"), null);
  assert.equal(accountAssetUrl(ENDPOINT, null), null);
});

test("lo que no se puede pintar es null, sin error", async () => {
  let unauthorized = 0;
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(401, png()), () => unauthorized++), null);
  assert.equal(unauthorized, 1);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(404, png())), null);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, new Blob(["<svg/>"], { type: "image/svg+xml" }))), null);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, png(1024 * 1024 + 1))), null);
  assert.ok(await readAccountAsset(ENDPOINT, LOGO, "background", "jwt", serve(200, png(1024 * 1024 + 1))));
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", async () => { throw new Error("red"); }), null);
});
}
}

// Merged from edge.test.ts
{
/**
 * El borde `/v1` desde un navegador (`edge.ts`): la cookie de la página, CSRF en cada
 * escritura, nunca un Bearer, y la persona de `identity/me` leída con tolerancia.
 *
 *   node --test packages/computers/test/edge.test.ts
 */

const ORIGIN = "https://edge.example";

function recorder(answer: (request: Request) => Response | Promise<Response>) {
  const calls: Request[] = [];
  const request: typeof fetch = async (input, init) => {
    const r = new Request(input, init);
    calls.push(r);
    return answer(r);
  };
  return { calls, request };
}

test("la persona: id obligatorio; nombre, correo, workspace y organizaciones opcionales; campos nuevos se ignoran", async () => {
  const bodies: unknown[] = [
    { id: "user_A", name: "Ana", email: "ana@example.com", workspace: "11", organizations: [{ id: "org_1", name: "Danil" }], extra: { nested: true } },
    { id: "user_B" },
  ];
  const { request } = recorder(async () => Response.json(bodies.shift()));
  const identity = edgeIdentity(edgeTransport({ origin: ORIGIN, timeoutMs: 1000 }, request), ORIGIN);
  assert.deepEqual(await identity.me(), { id: "user_A", name: "Ana", email: "ana@example.com", workspace: "11", organizations: [{ id: "org_1", name: "Danil" }] });
  assert.deepEqual(await identity.me(), { id: "user_B", name: null, email: null, workspace: null, organizations: [] });
});

}

// Merged from screen.test.ts
{
test("el visor va a /screen del mismo relay, con el token en el subprotocolo", () => {
  assert.equal(screenUrl("computers.test", "c_1"), "wss://computers.test/v1/computers/c_1/screen");
  assert.equal(screenUrl("https://computers-dev.danil.ai/", "a b"), "wss://computers-dev.danil.ai/v1/computers/a%20b/screen");
  assert.deepEqual(screenProtocols("t0k"), [SCREEN_SUBPROTOCOL, "bearer.t0k"]);
});

test("los cierres del relay dicen por qué no hay pantalla", () => {
  assert.equal(screenEnd(4010), "offline");
  assert.equal(screenEnd(4011), "unavailable");
  assert.equal(screenEnd(4013), "busy");
  assert.equal(screenEnd(1000), "ended");
  assert.equal(screenEnd(1006), "ended");
});

function access() {
  const known = new Set(["vm", "own", "self"]);
  const opened: { url: string; protocols: string[]; closes: number }[] = [];
  let finish: ((token: string) => void) | null = null;
  const screens = createScreenAccess({
    endpoint: "https://relay.test",
    knows: (id) => known.has(id),
    getToken: () => new Promise((resolve) => { finish = resolve; }),
    socket: (url, protocols) => {
      const entry = { url, protocols, closes: 0 };
      opened.push(entry);
      return Object.assign(new EventTarget(), { close() { entry.closes++; } }) as unknown as WebSocket;
    },
  });
  return { screens, known, opened, token: () => finish?.("account-token") };
}

test("cada pantalla apunta a su máquina registrada, incluida la propia y la local", async () => {
  const f = access();
  assert.equal(f.screens.opener("local"), null);
  assert.equal(f.screens.opener("stranger"), null);
  for (const id of ["vm", "own", "self"]) {
    const pending = f.screens.opener(id)!();
    f.token();
    await pending;
    assert.equal(f.opened.at(-1)?.url, `wss://relay.test/v1/computers/${id}/screen`);
    assert.deepEqual(f.opened.at(-1)?.protocols, ["danil.screen.v1", "bearer.account-token"]);
  }
  f.screens.close();
  assert.ok(f.opened.every((socket) => socket.closes === 1));
});

test("cambiar de cuenta cierra las pantallas y revoca los callbacks anteriores", async () => {
  const f = access();
  const open = f.screens.opener("vm")!;
  const pending = open();
  f.token();
  await pending;
  f.screens.close();
  assert.equal(f.opened[0].closes, 1);
  assert.equal(f.screens.opener("vm"), null);
  await assert.rejects(open(), /screen_unavailable/);
  assert.equal(f.opened.length, 1);
});

}
