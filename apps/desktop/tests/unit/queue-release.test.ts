import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { ConversationScope } from "../../../../packages/features/conversation-handoff/src/index.ts";
import { resendKey, type Encolado } from "../../../../packages/ui/src/lib/queue.ts";

/**
 * This window asks the engine to send a queue and is told it does not send it. The chosen message is then sent
 * here once, or goes back to be seen in the queue: never hidden behind «Preparando…». And what was asked for a
 * task stays with that task, whatever the person looks at while it travels.
 */

type Fixture = typeof import("../helpers/queue-release-fixture.ts");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/queue-release-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-queue-release-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-queue-release"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
globalThis.window = Object.assign(new EventTarget(), { CustomEvent }) as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = { documentElement: element, getElementsByTagName: () => [] } as unknown as Document;
const { createConversationHandoff, createRoot, createSendNow, createShellCommand, createSignal, createTaskQueues }: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 0)); };
/** Lo que el bloque recibe y esta prueba no usa. */
const rest = <T,>(given: Record<string, unknown>): T => new Proxy(given, { get: (target, key) => (key in target ? target[key as string] : () => undefined) }) as T;
const message = (id: string): Encolado => ({ id, text: id, provider: "codex", model: null, effort: null, permission_mode: null, attachments: [] });
const REFUSED = "service.error.command";
type Order = { command: "save" | "resume"; workspace: string | null; project: string; session: string; machine?: string };

/** The window on task `s1` with one queued message, before knowing whether its engine sends the queue. */
async function desk() {
  const d = createRoot((dispose) => {
    const [at, setAt] = createSignal({ workspace: "A" as string | null, generation: 1, project: "p1", session: "s1" });
    const [settling, setSettling] = createSignal<string[]>([]);
    const [injecting, setInjecting] = createSignal<{ session: string; id: string }[]>([]);
    const orders: Order[] = [], sent: { id?: string; project: string; session: string }[] = [], failures: unknown[] = [];
    const engine = new Map([["s1", [message("q1")]]]);
    const hooks: { resume: () => unknown; save: () => unknown; enviar: () => boolean } = { resume: () => { throw REFUSED; }, save: () => {}, enviar: () => true };
    const machine = (workspace: string | null) => ({ headers: { "x-danil-machine": `vm-${workspace}` } });
    const taskQueues = createTaskQueues({
      scope: at, route: (scope) => machine(scope.workspace), readQueue: async (scope) => engine.get(scope.session!) ?? [], onSaveFailure: (error) => { failures.push(error); },
      writeQueue: async (scope, items, route) => {
        orders.push({ command: "save", workspace: scope.workspace, project: scope.project, session: scope.session!, machine: route?.headers["x-danil-machine"] });
        await hooks.save();
        engine.set(scope.session!, items);
      },
    });
    const conversationScope = (session: string, project = session === at().session ? at().project : taskQueues.saved(session)?.project ?? at().project): ConversationScope =>
      ({ workspace: at().workspace, generation: at().generation, project, session, route: machine(at().workspace) });
    let shell!: ReturnType<Fixture["createShellCommand"]>;
    const handoff = createConversationHandoff({
      current: at, runtime: { active: () => false, stop: async () => undefined },
      queue: { message: (scope, id) => taskQueues.saved(scope.session)?.items.find((item) => item.id === id), select: () => true, release: (scope) => shell.mandarElegido(scope.session), failed: () => {} },
    });
    const handoffAt = (id: string | null) => (id ? handoff.view(conversationScope(id)) : null);
    const common = {
      cola: taskQueues.items, conversationScope, handoff, handoffAt, injecting, setInjecting, taskQueues, sessionId: () => at().session, project: () => at().project, workspaceActivo: () => at().workspace,
      engineCanDispatch: () => false, mayDispatch: () => true, vivas: () => [], enFondo: () => [], busy: () => false, settlingTurns: settling,
      threads: { appendLive: (_id: string, rows: unknown[]) => { failures.push(...rows); } },
      enviar: async (_item: Encolado, _answers: unknown, to: { project: string; session: string } | undefined, _carry: unknown, id: string) => {
        sent.push({ id, project: to?.project ?? at().project, session: to?.session ?? at().session });
        return hooks.enviar();
      },
    };
    const { pedirDespacho } = createSendNow(rest({
      ...common, resumeQueue: async (scope: ConversationScope) => {
        orders.push({ command: "resume", workspace: scope.workspace, project: scope.project, session: scope.session, machine: scope.route?.headers["x-danil-machine"] });
        await hooks.resume();
      },
    }));
    shell = createShellCommand(rest({
      ...common, pedirDespacho, releerCola: () => {}, projectCatalog: { readyScope: () => null }, composer: { installEffects: () => {} }, workspaceContext: { generation: () => at().generation },
      machines: () => [], grupos: () => [], sesiones: () => ({}),
    }));
    return { at, setAt, setSettling, orders, sent, failures, engine, hooks, taskQueues, handoff, pedirDespacho, shell, dispose,
      /** The person chose the message while a turn ran and that turn has just closed. */
      choose: () => void handoff.replaceWithQueued(conversationScope("s1"), "q1"),
      pending: () => handoffAt("s1")?.pending ?? null,
      look: (session: string) => { taskQueues.detach(); setAt({ ...at(), session }); } };
  });
  await d.taskQueues.openSession("s1", "p1");
  return d;
}
/** Holds an order of the engine until `go()`. */
function held(answer: () => unknown = () => {}) {
  let go!: () => void;
  const until = new Promise<void>((done) => { go = done; });
  return { go, wait: () => until.then(answer) };
}
const refusal = () => held(() => { throw REFUSED; });

test("the refusal arrives back in the task, before its queue is in hand: the message goes out once", async () => {
  const d = await desk(), reply = refusal();
  d.hooks.resume = reply.wait;
  d.choose(); await settle();
  assert.equal(d.pending()?.phase, "submitting");
  d.look("s2"); d.look("s1");
  assert.deepEqual(d.taskQueues.items(), [], "its queue is not in hand yet");
  reply.go(); await settle();
  assert.deepEqual(d.sent, [{ id: resendKey(message("q1"), 1), project: "p1", session: "s1" }]);
  assert.deepEqual(d.taskQueues.saved("s1")?.items, []);
  d.dispose();
});

test("a send that cannot start after the refusal leaves the message in the queue, and «Enviar» sends it once", async () => {
  const d = await desk(), reply = refusal();
  d.hooks.resume = reply.wait;
  d.choose(); await settle();
  d.setSettling(["s1"]); reply.go(); await settle();
  assert.deepEqual(d.sent, [], "a turn is still settling");
  assert.equal(d.pending(), null, "hidden behind «Preparando…»");
  assert.deepEqual(d.taskQueues.items().map((item) => item.id), ["q1"]);
  d.setSettling([]); d.hooks.resume = () => { throw REFUSED; };
  d.shell.mandarCola(); await settle();
  assert.equal(d.sent.length, 1);
  d.dispose();
});

test("a send that gives up without failing leaves the message in the queue, and it can be sent again", async () => {
  const d = await desk();
  d.hooks.enviar = () => false;
  d.choose(); await settle();
  assert.equal(d.sent.length, 1);
  assert.equal(d.handoff.presentation({ ...d.at() }), null, "hidden behind «Preparando…»");
  assert.deepEqual(d.taskQueues.items().map((item) => item.id), ["q1"]);
  d.hooks.enviar = () => true;
  d.shell.mandarCola(); await settle();
  assert.equal(d.sent.length, 2); assert.equal(d.sent[0].id, d.sent[1].id, "the same key: the engine takes it once");
  assert.deepEqual(d.taskQueues.items(), []);
  d.dispose();
});

test("a message that left the queue while it was asked for is no longer pending", async () => {
  const d = await desk(), reply = refusal();
  d.hooks.resume = reply.wait;
  d.choose(); await settle();
  d.taskQueues.remove("q1"); reply.go(); await settle();
  assert.deepEqual(d.sent, []); assert.equal(d.pending(), null);
  d.dispose();
});

/** The engine's own refusal (queue.rs:870) as it reaches this window; `machine-router.test.ts` proves the two of the web. */
const ENGINE_SAYS: [string, unknown][] = [
  ["Desk, over IPC", REFUSED],
  ["web, today's connector", { what: { clave: "shell.service.command" }, detail: REFUSED, code: "command", clase: "error" }],
  ["web, a connector before 2026-12-17", { what: REFUSED, detail: REFUSED, code: "command", clase: "error" }],
];
const phrase = { what: { clave: "shell.service.command" } };
/** Anything else may have been said without reaching the queue, which may be armed. */
const OTHERS: [string, unknown][] = [
  ...["unsupported", "command_not_allowed", "command", "unknown_command", "brand_new_code"].flatMap((code): [string, unknown][] => [
    [`${code} as code`, { code }],
    [`${code} as code, with the phrase`, { ...phrase, detail: code, code }],
    [`${code} as text detail`, { ...phrase, detail: code }],
    [`${code} as detail.code`, { ...phrase, detail: { code, detail: { command: "queue_resume" } } }],
  ]),
  ["only the phrase", phrase],
  ["the key under another code", { ...phrase, detail: REFUSED, code: "unsupported" }],
  ["a text that mentions the key", new Error(`failed: ${REFUSED}`)],
];
for (const [name, error, sends] of [...ENGINE_SAYS.map(([name, error]) => [name, error, 1] as const), ...OTHERS.map(([name, error]) => [name, error, 0] as const)]) {
  test(`${sends ? "the engine's own refusal makes this window send" : "a refusal that is not the engine's leaves the message in the queue, and says so"}: ${name}`, async () => {
    const d = await desk();
    d.hooks.resume = () => { throw error; };
    d.choose(); await settle();
    assert.equal(d.sent.length, sends);
    assert.equal(d.failures.length, 1 - sends);
    if (!sends) { assert.equal(d.pending(), null); assert.deepEqual(d.taskQueues.items().map((item) => item.id), ["q1"]); }
    d.dispose();
  });
}

test("asking for a queue goes to the task it was asked for, even if the person moves on while it is saved", async () => {
  for (const next of [{ workspace: "B", generation: 2, project: "p9", session: "s9" }, { workspace: "A", generation: 1, project: "p2", session: "s2" }]) {
    const d = await desk(), saving = held();
    d.hooks.save = saving.wait; d.hooks.resume = () => {};
    const asked = d.pedirDespacho("s1"); await settle();
    d.taskQueues.detach(); if (next.workspace === "B") d.taskQueues.workspaceChanged();
    d.setAt(next); saving.go(); await asked;
    assert.deepEqual(d.orders, (["save", "resume"] as const).map((command) => ({ command, workspace: "A", project: "p1", session: "s1", machine: "vm-A" })));
    d.dispose();
  }
});
