import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import type { ConversationScope } from "../../../../packages/features/conversation-handoff/src/index.ts";

/**
 * «Preparando…» goes below the message it prepares. A queued message the engine takes by itself after a Stop
 * used to stay as a pending bubble under the row of its own turn.
 */

type Fixture = typeof import("../helpers/handoff-order-fixture.ts");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/handoff-order-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-handoff-order-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-handoff-order"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
globalThis.window = Object.assign(new EventTarget(), { CustomEvent }) as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible", documentElement: element, getElementsByTagName: () => [] }) as unknown as Document;
const { batch, createActivityProjection, createChatBlocksCache, createChatEvents, createConversationHandoff, createResync, createRoot, createSignal, createThreadsStore, setMachineRoute }: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const scope: ConversationScope = { workspace: "A", generation: 1, project: "p", session: "s" };
const rest = <T,>(given: Record<string, unknown>): T => new Proxy(given, { get: (target, key) => (key in target ? target[key as string] : () => undefined) }) as T;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 0)); };
const first: Msg = { role: "user", text: "haz la propuesta", turno: "u1", clave: "u1:0" };
const answer: Msg = { role: "agent", text: "Lista.", turno: "a1", clave: "a1:0", duration_ms: 900 };
const files: Msg = { role: "system", text: "", clave: "a1:1", artefactos: [{ name: "propuesta.pdf" }] as never };
const second: Msg = { role: "user", text: "¿qué nombre propones?", turno: "u2", clave: "u2:0" };

/** The window on a cloud task whose engine sends the queue by itself. Stop answers when `stopAck` is called. */
function cloudTask() {
  return createRoot((dispose) => {
    const [alive, setAlive] = createSignal<string[]>([]);
    const [queue, setQueue] = createSignal([{ id: "q1", text: second.text }]);
    const liveThreads = new Set<string>(), released: string[] = [], rereads: string[] = [];
    let stopAck!: () => void;
    const threads = createThreadsStore({ scope: { workspace: () => "A", generation: () => 1, paged: () => false }, activeSession: () => "s", project: () => "p",
      invoke: async <T>() => ({ turns: [] }) as T, route: () => undefined, liveThreads: () => liveThreads });
    const handoff = createConversationHandoff({ current: () => ({ workspace: "A", generation: 1 }),
      runtime: { active: () => alive().includes("s"), dispatches: () => true, stop: () => new Promise<void>((done) => { stopAck = done; }) },
      queue: { message: (_scope, id) => queue().find((item) => item.id === id), select: () => true, release: (_scope, id) => { released.push(id); }, failed: () => {} } });
    const begin = (id: string, _at?: number, confirmed = false, input: string | null = null) => batch(() => {
      liveThreads.add(`A/${id}`); setAlive((ids) => [...new Set([...ids, id])]); threads.beginActivity(id, null, confirmed, input);
    });
    const { alEventoDeChat } = createChatEvents(rest({
      handoff, threads, liveThreads, marcarViva: begin, conversationScope: () => scope, workspaceActivo: () => "A", sessionId: () => "s",
      esDelWorkspaceAbierto: () => true, liveThreadKey: (ws: string, id: string) => `${ws}/${id}`, pendingStarts: new Map(), finishedTurns: new Map(), permissionReads: new Map(),
      firmas: {}, modelosEnVivo: {}, cola: queue, enFondo: () => [], permissions: () => [], reintento: () => null, editando: () => false, carpetasDeTarea: () => [],
      releerUna: (id: string) => { rereads.push(id); }, refreshSessionsOnEvent: async () => {},
      settleTurn: async () => { batch(() => { liveThreads.delete("A/s"); setAlive([]); threads.finishActivity("s"); handoff.observe({ kind: "terminal", scope }); }); },
    }));
    const blocks = createChatBlocksCache();
    return {
      threads, handoff, released, rereads, alive, begin, setQueue, stopAck: () => stopAck(),
      event: (kind: string, more: Record<string, unknown> = {}) => alEventoDeChat({ payload: { workspace: "A", session: "s", kind, text: "", ...more } } as never),
      /** The person stopped: the window shows it at once (`detener`). */
      stop: () => { const done = handoff.requestStop(scope); batch(() => { liveThreads.delete("A/s"); setAlive([]); threads.finishActivity("s", undefined, "interrupted"); }); return done; },
      /** What the thread shows, top to bottom, as `HiloConScroll` puts it. */
      shown: () => {
        const msgs = threads.messages(), activities = threads.activities("s", msgs), pending = handoff.presentation(scope);
        const owners = new Map(activities.flatMap((row) => row.messages.map((message) => [message, row] as const)));
        const rows = blocks.build({ msgs, activities, activityOwners: owners, busy: alive().length > 0, hasHandoff: Boolean(pending), mcpNoticeLabels: {} as never,
          helpers: { isInterruption: () => false, systemStep: () => null } as never }, undefined);
        return [...rows.map((row) => row.activity ? (row.activity.active ? "preparing" : "work") : row.tipo === "msg" && row.msg.role === "user" ? `user:${row.msg.text}` : "answer"),
          ...(pending?.phase === "waiting-close" ? [`user:${pending.pendingMessage.text}`] : []), ...(pending && !activities.some((row) => row.active) ? ["preparing"] : [])];
      },
      dispose: () => { handoff.dispose(); threads.dispose(); dispose(); },
    };
  });
}

for (const ack of ["before", "after"] as const) test(`the engine sends the queued message with the Stop receipt ${ack} its start: «Preparing» stays below it`, async () => {
  const f = cloudTask();
  f.threads.replaceHistory("s", [first], true);
  f.begin("s", 1_000, true, "u1");
  const stopping = f.stop();
  void f.handoff.replaceWithQueued(scope, "q1");
  assert.deepEqual(f.shown().slice(-2), [`user:${second.text}`, "preparing"], "while the turn closes, the pending message and its status");
  f.threads.replaceHistory("s", [first, answer, files], true);
  if (ack === "before") { f.stopAck(); await stopping; }
  f.event("done", { ok: true });
  f.event("started", { input_turn_id: "u2" });
  assert.deepEqual(f.alive(), ["s"], "the turn of the queued message is running");
  assert.deepEqual(f.rereads, ["s"], "and its message is read");
  assert.equal(f.handoff.presentation(scope), null, "it is no longer waiting for anything to close");
  assert.equal(f.shown().at(-1), "preparing", "no bubble hangs below the row of its own turn");
  if (ack === "after") { f.stopAck(); await stopping; }
  await settle();
  f.threads.replaceHistory("s", [first, answer, files, second], false);
  assert.deepEqual(f.shown().slice(-2), [`user:${second.text}`, "preparing"]);
  assert.equal(f.handoff.blocked(scope), false);
  assert.ok(f.released.length <= 1);
  f.dispose();
});

test("a late start of the turn being stopped is still ignored", () => {
  const f = cloudTask();
  f.threads.replaceHistory("s", [first], true);
  f.begin("s", 1_000);
  void f.stop();
  f.event("started", { input_turn_id: "u1" });
  assert.deepEqual(f.alive(), []);
  assert.equal(f.handoff.view(scope).stopping, true);
  f.dispose();
});

/** The same window when an event was lost on the way: only the list of running turns says what happened. */
async function reconciled(f: ReturnType<typeof cloudTask>, active: string[]) {
  setMachineRoute((async (command: string) => (command === "list_active_turns" ? active : [])) as never);
  const reads: string[] = [], settled: string[] = [];
  const [resync, dispose] = createRoot((done) => [createResync(rest({
    handoff: { ...f.handoff, presenceSnapshot: () => 0, presenceApplied: () => {}, hasPendingStopVerification: () => false }, threads: f.threads, liveThreads: new Set(), marcarViva: f.begin,
    conversationScope: () => scope, workspaceActivo: () => "A", workspaceContext: { generation: () => 1 }, sessionId: () => "s", vivas: f.alive, settlingTurns: () => [], pendingStarts: new Map(),
    machines: () => [], terminales: () => ({}), lifecycleRevision: 0, esDeLaAbierta: () => true, project: () => "p", loadResult: () => true,
    leerTarea: async (_project: string, id: string) => { reads.push(id); return { turns: [] }; }, settleTurn: async (id: string) => { settled.push(id); f.handoff.observe({ kind: "terminal", scope }); },
    createServiceStream: () => ({ start() {}, dispose() {}, filterChanged() {} }), serviceListenersReady: Promise.resolve(),
  })), done] as const);
  await resync.reconcileActiveTurns(); await settle();
  dispose(); setMachineRoute(null as never);
  return { reads, settled };
}

test("a turn whose start was lost reads the message that opened it", async () => {
  const f = cloudTask();
  f.threads.replaceHistory("s", [first, answer, files], true);
  const { reads } = await reconciled(f, ["s"]);
  assert.deepEqual(f.alive(), ["s"]);
  assert.ok(reads.includes("s"), "the message is on disk and not in the thread");
  f.dispose();
});

test("a Stop whose close was lost ends when the engine no longer runs the turn", async () => {
  const f = cloudTask();
  f.threads.replaceHistory("s", [first], true);
  f.begin("s", 1_000, true, "u1");
  const stopping = f.stop(); void f.handoff.replaceWithQueued(scope, "q1"); f.stopAck(); await stopping;
  const { settled } = await reconciled(f, []);
  assert.ok(settled.length > 0);
  assert.equal(f.handoff.view(scope).stopping, false);
  assert.deepEqual(f.released, ["q1"], "and the chosen message goes out once");
  f.dispose();
});

test("a system line that arrives before the message does not keep the running row above it", () => {
  const model = createActivityProjection();
  model.begin("A", "s", null, [first, answer], true);
  const line: Msg = { role: "system", text: "", contexto: { entraron: ["src"] } } as Msg, sent: Msg = { role: "user", text: second.text };
  model.observe("A", "s", [first, answer], [first, answer, line, sent]);
  assert.equal(model.project("A", "s", [first, answer, line, sent])[0].anchorIndex, 4);
});
