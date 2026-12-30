/**
 * El Router IA gratis en `/m/` con la VM apagada: la flota real del teléfono sobre un socket de mentira y el cliente del
 * pase que comparte con la web. El teléfono lo pide y lo renueva solo; nada de eso enciende la máquina. Un mensaje que la
 * enciende espera el pase y sale al llegar.
 *
 *   node --test apps/mobile/scripts/free-router-wake.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_COMMANDS } from "@danil/protocol";
import { formatStatusPhrase } from "@danil/design";
import { FREE_ROUTER_OPENCODE } from "@danil/tasks";
import type { SocketLike } from "../../../packages/features/machines/src/model/relay-frames.ts";
import type { Computer } from "../../../packages/platform-client/src/api.ts";
import { answerQuestion, createTask, freeModelsOf, freePolicyOf, type PendingQuestion, sendToTask } from "../src/lib/engine.ts";
import { mobileErrorStatus } from "../src/lib/failureNotice.ts";
import { closeSession, hasRouter, installFreeRouter, isPreparing, requestPass, watchRouter } from "../src/lib/free-router-pass.ts";
import { freeRouterState } from "../src/lib/free-router.ts";
import type { EdgeWorkspace } from "../src/lib/edge-workspaces.ts";
import { accountFleet, type Host, type HostError } from "../src/lib/hosts.ts";

const PASS = ["set_free_router_union", "free_router_binding", "prove_free_router_binding", "set_free_router_grant", "release_free_router_owner"];
const MODEL = "danil-free/reflection/beam-free";
const VM = { computer_id: "mch_1", name: "VM", state: "stopped", provider: null, wakeable: true } as Computer;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const policy = { workspace_id: "w1", version: 3, providers: ["kilo", "vercel", "reflection"], lines: [{ clave: "x" }], terms: [], acceptance_ref: "", enabled: true, accepted: true, authority: "platform" };
/** El motor de la VM: la dueña y el pase viven en su memoria; cada encendido empieza sin ellos y rechaza el turno. */
const engine = { owner: null as string | null, granted: false, turns: [] as string[], child: null as { writesFirst: boolean; turns: { id: string; role: string; text: string }[] } | null };
const start = () => { engine.owner = null; engine.granted = false; };
function answer(command: string, args: Record<string, unknown>): { value: unknown } | { error: { code: string; detail: string } } {
  const reject = (detail: string) => ({ error: { code: "command_failed", detail } });
  if (command === "list_workspaces") return { value: { active: "w1", workspaces: [{ id: "w1", name: "W" }], free_model_policy: { ...policy, accepted: engine.granted } } };
  if (command === "list_surfaces") return { value: [{ id: "danil-free", provider: FREE_ROUTER_OPENCODE, label: "Router", catalogo: "gratuitos", usable: engine.granted, marca: null, porque: null }] };
  if (command === "list_providers") return { value: [] };
  if (command === "list_models") return { value: { provider: FREE_ROUTER_OPENCODE, models: [{ id: MODEL, label: "Beam", efforts: [], default_effort: null, gratis: true, note: null }] } };
  if (command === "set_free_router_union") { engine.owner = (args.sub as string) ?? null; return { value: { owner: !!engine.owner } }; }
  if (command === "free_router_binding") return engine.owner ? { value: { jkt: "jkt", nonce: "local-nonce" } } : reject("free_router.owner_required");
  if (command === "prove_free_router_binding") return { value: { jwk: { kty: "EC" }, sig: "sig" } };
  if (command === "set_free_router_grant") { engine.granted = true; return { value: { sealed: true } }; }
  if (command === "release_free_router_owner") { start(); return { value: { released: [{ workspace: "w1", platformAccount: "42", bindings: ["frb_1"] }] } }; }
  if (command === "send_message") {
    // En una subtarea, un motor puede guardar el turno antes de rechazar la entrega a la tarea que la abrió.
    if (engine.child && (engine.child.writesFirst || engine.granted)) engine.child.turns.push({ id: `u${engine.child.turns.length}`, role: "user", text: String(args.prompt).trim() });
    if (!engine.granted) return reject("free_router.platform_required");
    engine.turns.push(String(args.clientMessageId));
    return { value: "session_1" };
  }
  if (command === "list_active_turns" || command === "list_live_turns") return { value: [] };
  if (command === "pending_requests") return { value: null };
  if (command === "load_session" && engine.child) return { value: { id: "s1", provider: FREE_ROUTER_OPENCODE, model: MODEL, subagent: "call_1", turns: engine.child.turns } };
  if (command === "load_session") return { value: { id: "s1", provider: FREE_ROUTER_OPENCODE, model: MODEL, turns: [{ id: "t1", role: "assistant", text: "", questions: [{ id: "q1" }] }] } };
  return { value: { ok: true } };
}

class Socket implements SocketLike {
  static last: Socket | null = null;
  static commands: string[] = [];
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  protocols: string[];
  constructor(_url: string, protocols: string[] = []) {
    this.protocols = protocols;
    Socket.last = this;
  }
  get protocol() { return this.protocols[0]; }
  open() { this.readyState = 1; this.onopen?.({}); this.push({ type: "state", state: "online" }); }
  push(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  send(data: string) {
    const m = JSON.parse(data) as { type: string; id?: string; command?: string; args?: Record<string, unknown> };
    if (m.type !== "call") return;
    Socket.commands.push(m.command!);
    setTimeout(() => this.push({ type: "result", id: m.id, ...answer(m.command!, m.args ?? {}) }), 0);
  }
  close(code = 1000, reason?: string) { this.readyState = 3; this.onclose?.({ code, reason }); }
}

function lab() {
  let awake = false;
  let woke = 0;
  start();
  engine.turns = [];
  engine.child = null;
  Socket.commands = [];
  const machines = accountFleet({
    endpoint: "wss://connect.example",
    admit: async (id) => {
      if (!awake) throw Object.assign(new Error("machine_stopped"), { code: "machine_stopped" });
      return { url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" };
    },
    wake: async () => { woke++; awake = true; start(); setTimeout(() => Socket.last?.open(), 10); return true; },
  }, (url, protocols) => new Socket(url, protocols));
  const [host] = machines.set([VM]);
  const edge = { calls: [] as string[], hold: null as Promise<void> | null, consent: true, down: false };
  installFreeRouter({
    person: "user_A",
    hosts: () => [host],
    registry: () => [{ id: "w1", name: "W", account_id: "42", organization_id: "org_A" }] as unknown as EdgeWorkspace[],
    policy: (h, workspace) => freePolicyOf(h, workspace, true),
    edge: async (method, path) => {
      edge.calls.push(`${method} ${path}`);
      if (edge.down) return { status: 403, body: { code: "no_access" } };
      if (path.endsWith("/free-router")) return { status: 200, body: { offered: true, policy: { version: 3, policy_id: "p", providers: policy.providers }, consent: { accepted: edge.consent, revision: 1 } } };
      if (path.endsWith("/challenge")) return { status: 200, body: { nonce: "central-nonce" } };
      if (path.endsWith("/grant")) { await edge.hold; return { status: 200, body: { grant: "jws", expires_at: new Date(Date.now() + 120_000).toISOString() } }; }
      if (method === "DELETE") return { status: 204 };
      return { status: 200, body: { assignment_id: "fra_1", binding_id: "frb_1" } };
    },
  });
  return { host, edge, woke: () => woke, close: () => { installFreeRouter(null); machines.close(); } };
}
const send = (host: Host, provider = FREE_ROUTER_OPENCODE as string) =>
  createTask(host, "w1", { folder: "", prompt: "hola", provider, model: provider ? MODEL : null, effort: null, permissionMode: null, clientMessageId: "m1" } as Parameters<typeof createTask>[2]);

test("asking for the pass never wakes a sleeping VM on /m/, however long the page stays open", async () => {
  assert.deepEqual(PASS.filter((command) => !(APP_COMMANDS as readonly string[]).includes(command)), [], "the phone may send every order of the pass");
  const w = lab();
  try {
    await sleep(15);
    for (let i = 0; i < 300; i++) {
      assert.equal(await requestPass(w.host, "w1"), "unavailable");
      assert.deepEqual(await freeModelsOf(w.host, "w1"), []);
    }
    assert.equal(w.woke(), 0);
    assert.deepEqual(Socket.commands, []);
    assert.deepEqual(w.edge.calls, []);
  } finally {
    w.close();
  }
});

test("the first message wakes the VM once, says the Router is being prepared and enters when the pass arrives", async () => {
  // Con el modelo ya elegido, y desde un teléfono frío que aún no sabe qué hay en la máquina.
  for (const provider of [FREE_ROUTER_OPENCODE, ""]) {
    const w = lab();
    const shown: boolean[] = [];
    const stop = watchRouter(() => { const now = isPreparing(w.host.id); if (shown.at(-1) !== now) shown.push(now); });
    try {
      let arrive = () => {};
      w.edge.hold = new Promise((resolve) => { arrive = resolve; });
      const sending = send(w.host, provider);
      await sleep(120);
      assert.equal(shown.at(-1), true, "the screen says it is being prepared");
      assert.deepEqual(engine.turns, []);
      arrive();
      assert.equal(await sending, "session_1");
      assert.equal(engine.turns.length, 1);
      assert.equal(shown.at(-1), false);
      assert.equal(w.woke(), 1);
      assert.equal(engine.owner, "user_A");
      assert.equal(hasRouter(w.host.id, "w1"), true);
      assert.equal(freeRouterState(await freeModelsOf(w.host, "w1")), "ready");
    } finally {
      stop();
      w.close();
    }
  }
});

test("without the Router the phone still asks to connect an account, and the message is not sent", async () => {
  const w = lab();
  try {
    w.edge.consent = false;
    await assert.rejects(send(w.host, ""), (e: HostError) => e.detail === "new.no_provider");
    assert.deepEqual(engine.turns, []);
    assert.equal(engine.owner, null);
    assert.equal(hasRouter(w.host.id, "w1"), false);
  } finally {
    w.close();
  }
});

test("a pass that does not arrive says so, not that an account is missing", async (t) => {
  const w = lab();
  try {
    await w.host.wake();
    w.edge.hold = new Promise(() => {});
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const provider of [FREE_ROUTER_OPENCODE, ""]) {
      let error: unknown;
      const sending = send(w.host, provider).catch((e) => { error = e; });
      for (let i = 0; i < 130 && !error; i++) { for (let k = 0; k < 20; k++) await new Promise((r) => setImmediate(r)); t.mock.timers.tick(500); }
      await sending;
      assert.equal((error as HostError).detail, "surfaces.free_late");
      const status = mobileErrorStatus(error, { lang: "es" }, { hasKey: () => false, translate: (key) => key });
      assert.match(formatStatusPhrase(status, "es"), /^El Router IA gratis está tardando/);
    }
    assert.deepEqual(engine.turns, []);
  } finally {
    t.mock.timers.reset();
    w.close();
  }
});

test("a reply and an answer to a question wait for the pass too, and only that task says so", async () => {
  const w = lab();
  try {
    await w.host.wake();
    const draft = { prompt: "sigue", provider: FREE_ROUTER_OPENCODE, model: MODEL, effort: null, permissionMode: null, attachments: [], clientMessageId: "r1" };
    const question = { turn: "t1", questions: [{ id: "q1" }] } as unknown as PendingQuestion;
    for (const reply of [() => sendToTask(w.host, "w1", "", "s1", draft), () => answerQuestion(w.host, "w1", "", "s1", question, {}, {})]) {
      start();
      let arrive = () => {};
      w.edge.hold = new Promise((resolve) => { arrive = resolve; });
      const before = engine.turns.length;
      const sending = reply();
      await sleep(60);
      assert.equal(isPreparing(w.host.id, "s1"), true);
      assert.equal(isPreparing(w.host.id, "s2"), false);
      assert.equal(isPreparing(w.host.id), false);
      arrive();
      await sending;
      assert.equal(engine.turns.length, before + 1);
      assert.equal(isPreparing(w.host.id, "s1"), false);
    }
  } finally {
    w.close();
  }
});

test("a reply to a subtask that was saved and then rejected is not sent twice; one that was not saved goes out once", async () => {
  const w = lab();
  try {
    await w.host.wake();
    const draft = { prompt: "sigue", provider: FREE_ROUTER_OPENCODE, model: MODEL, effort: null, permissionMode: null, attachments: [], clientMessageId: "r1", subtask: { afterTurn: "a0" } };
    const reply = () => sendToTask(w.host, "w1", "", "s1", draft);
    const says = (error: unknown) => {
      const status = mobileErrorStatus(error, {}, { hasKey: () => false, translate: (key) => key });
      assert.notEqual(status.retryable, true);
      return formatStatusPhrase(status, "es");
    };
    const fresh = (writesFirst: boolean) => { start(); engine.turns = []; engine.child = { writesFirst, turns: [{ id: "a0", role: "assistant", text: "hecho" }] }; };

    fresh(true);
    assert.match(says(await reply().then(() => null, (e: unknown) => e)), /^Tu mensaje quedó guardado en esta conversación/);
    assert.equal(engine.child!.turns.filter((turn) => turn.role === "user").length, 1);
    assert.equal(engine.turns.length, 0);

    fresh(false);
    await reply();
    assert.equal(engine.child!.turns.filter((turn) => turn.role === "user").length, 1);
    assert.equal(engine.turns.length, 1);
  } finally {
    w.close();
  }
});

test("a reply to a subtask of a sleeping machine wakes it and waits for the pass before sending", async () => {
  const w = lab();
  try {
    engine.child = { writesFirst: true, turns: [{ id: "a0", role: "assistant", text: "hecho" }] };
    await sendToTask(w.host, "w1", "", "s1", { prompt: "sigue", provider: FREE_ROUTER_OPENCODE, model: MODEL, effort: null, permissionMode: null, attachments: [], clientMessageId: "r1", subtask: { afterTurn: "a0" } });
    assert.equal(Socket.commands.filter((command) => command === "send_message").length, 1);
    assert.equal(engine.child.turns.filter((turn) => turn.role === "user").length, 1);
  } finally {
    w.close();
  }
});

test("a cut does not make the phone forget that the person has the Router", async () => {
  const w = lab();
  try {
    await w.host.wake();
    assert.equal(await requestPass(w.host, "w1"), "accepted");
    w.edge.down = true;
    assert.equal(await requestPass(w.host, "w1"), "unavailable");
    assert.equal(hasRouter(w.host.id, "w1"), true);
  } finally {
    w.close();
  }
});

test("signing out on the phone releases the person before the session closes, and nothing links them again", async () => {
  const w = lab();
  try {
    await w.host.wake();
    assert.equal(await requestPass(w.host, "w1"), "accepted");
    await closeSession({ signOut: async () => {
      assert.equal(engine.owner, null);
      assert.equal(await requestPass(w.host, "w1"), "unavailable");
      return true;
    } });
    assert.equal(engine.owner, null);
    assert.ok(w.edge.calls.some((call) => call.startsWith("DELETE") && call.endsWith("/bindings/frb_1")));
    await assert.rejects(closeSession({ signOut: async () => false }), /sign_out_unconfirmed/);
  } finally {
    w.close();
  }
});

test("signing out does not touch a machine this phone never linked, like the person's own Mac", async () => {
  const w = lab();
  try {
    await w.host.wake();
    engine.owner = "user_A";
    engine.granted = true;
    await closeSession({ signOut: async () => true });
    assert.equal(engine.owner, "user_A");
    assert.equal(Socket.commands.includes("release_free_router_owner"), false);
  } finally {
    w.close();
  }
});

test("a workspace of another organization has no pass on the phone", async () => {
  const w = lab();
  try {
    await w.host.wake();
    assert.equal(await requestPass(w.host, "w_ajeno"), "not_offered");
    assert.deepEqual(w.edge.calls, []);
  } finally {
    w.close();
  }
});
