import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

/** A task whose turn ended is free again: while the window takes it for busy, what the person writes goes to the queue. */

type Fixture = typeof import("../helpers/stuck-turn-fixture.ts");
type Headers = { headers?: Record<string, string> };
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/stuck-turn-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-stuck-turn-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-stuck-turn"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
globalThis.window = Object.assign(new EventTarget(), { CustomEvent }) as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible", documentElement: element, getElementsByTagName: () => [] }) as unknown as Document;
const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done)); };
const rest = <T,>(given: Record<string, unknown>): T => new Proxy(given, { get: (target, key) => (key in target ? target[key as string] : () => undefined) }) as T;
const scopeOf = (session: string) => ({ workspace: "A", generation: 1, project: "p", session, route: { headers: session.startsWith("vm~") ? { "x-danil-machine": "vm" } : {} } });

/** The window with tasks it takes for busy, and what each machine answers about its running turns. */
function windowWith(busy: string[], machines: Record<string, string[] | "off">, features = ["light_state_v1"], stopping: string[] = [], drawn: string[] = []) {
  const calls: string[] = [];
  f.setCapabilities({ ...f.capabilities(), windowMachine: () => ({ id: "local", name: "Mac", local: true }) });
  f.setMachineRoute((async (command: string, _args: unknown, options?: Headers) => {
    if (command !== "list_active_turns") return [];
    const machine = options?.headers?.["x-danil-machine"];
    calls.push(machine ?? "all");
    const asked = machine ? [machines[machine]] : Object.values(machines);
    // As `readActiveTurns`: every machine asked has to answer.
    if (asked.includes("off")) throw { what: "off", detail: "machine_off" };
    return asked.flat();
  }) as never);
  return f.createRoot((dispose) => {
    const [alive, setAlive] = f.createSignal(busy);
    const settled: string[] = [], stopped: string[] = [], verified: string[] = [], pendingStarts = new Map<string, symbol>();
    const deps = { lifecycleRevision: 0 };
    const handoff = { observe() {}, view: () => ({ stopping: false }), presenceSnapshot: () => 0, stopsToVerify: () => stopping, hasPendingStopVerification: () => false,
      presenceApplied: (_: number, known?: (id: string) => boolean) => { verified.push(...stopping.filter((id) => !known || known(id))); } };
    const given = {
      handoff, liveThreads: new Set(), conversationScope: scopeOf, workspaceActivo: () => "A", workspaceContext: { generation: () => 1 }, sessionId: () => busy[0] ?? null,
      marcarViva: (id: string) => setAlive((ids) => [...new Set([...ids, id])]), vivas: alive, settlingTurns: () => [], pendingStarts, terminales: () => ({}),
      machines: () => [{ id: "local", local: true, on: true, features }, { id: "vm", on: true, features }], threads: { rows: () => ({}), resetService() {}, flush() {}, runningActivities: () => drawn, finishActivity: (id: string) => { stopped.push(id); } },
      settleTurn: async (id: string) => { settled.push(id); setAlive((ids) => ids.filter((x) => x !== id)); },
      createServiceStream: () => ({ start() {}, dispose() {}, filterChanged() {} }), serviceListenersReady: Promise.resolve(),
    };
    Object.defineProperty(given, "lifecycleRevision", { get: () => deps.lifecycleRevision, set: (value) => { deps.lifecycleRevision = value; } });
    const resync = f.createResync(rest(given));
    return { ...resync, alive, settled, stopped, verified, calls, pendingStarts, deps, dispose };
  });
}

test("a machine that is off does not keep the finished tasks of this computer busy", async () => {
  const w = windowWith(["mac-done", "mac-running", "vm~t1"], { local: ["mac-running"], vm: "off" });
  await settle(); await w.reconcileActiveTurns();
  assert.deepEqual(w.settled, ["mac-done"]);
  assert.deepEqual(w.alive(), ["mac-running", "vm~t1"], "what nobody answered for stays as it was");
  w.dispose();
});

test("a Stop in a task that is not open is checked on its own machine while another is off", async () => {
  const w = windowWith([], { local: [], vm: "off" }, ["light_state_v1"], ["mac-stopped", "vm~stopped"]);
  await settle(); w.verified.length = 0; await w.reconcileActiveTurns();
  assert.deepEqual(w.verified, ["mac-stopped"]);
  w.dispose();
});

test("a turn whose close was lost ends without waiting for the person to come back to the window", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const w = windowWith(["t1"], { local: ["t1"], vm: [] });
  await settle();
  // The turn ends, and neither its `done` nor any other notice arrives.
  f.setMachineRoute((async () => []) as never);
  t.mock.timers.tick(31_000); await settle();
  assert.deepEqual(w.settled, ["t1"]);
  w.dispose();
});

test("with nothing running the window does not poll", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const w = windowWith([], { local: [], vm: [] });
  await settle(); const before = w.calls.length;
  t.mock.timers.tick(120_000); await settle();
  assert.equal(w.calls.length, before);
  w.dispose();
});

test("a read overtaken by another task's turn is asked again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const w = windowWith(["t1"], { local: [], vm: [] });
  w.deps.lifecycleRevision++;
  await settle(); assert.deepEqual(w.settled, []);
  t.mock.timers.tick(2_500); await settle();
  assert.deepEqual(w.settled, ["t1"]);
  w.dispose();
});

test("an accepted send protects its turn for a while, not forever; one still on its way, as long as it takes", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const w = windowWith(["accepted", "travelling"], { local: [], vm: [] });
  w.pendingStarts.set("accepted", Symbol("accepted")); w.pendingStarts.set("travelling", Symbol());
  await settle(); await w.reconcileActiveTurns();
  assert.deepEqual(w.settled, [], "a slow machine has not listed it yet");
  t.mock.timers.tick(61_000); await settle(); await w.reconcileActiveTurns();
  assert.deepEqual(w.settled, ["accepted"]);
  w.dispose();
});

test("coming back to the window brings the answer whose turn was never announced, without reading what is running or lives elsewhere", async () => {
  const back = async (open: string, busy: string[]) => {
    const read: string[] = [], painted: [string, boolean][] = [];
    const dispose = f.createRoot((done) => {
      f.createResync(rest({
        handoff: { observe() {}, view: () => ({ stopping: false }), presenceSnapshot: () => 0, presenceApplied() {}, stopsToVerify: () => [], hasPendingStopVerification: () => false },
        liveThreads: new Set(), conversationScope: scopeOf, workspaceActivo: () => "A", workspaceContext: { generation: () => 1 }, sessionId: () => open, project: () => "p", vivas: () => busy,
        settlingTurns: () => [], pendingStarts: new Map(), terminales: () => ({}), machines: () => [], threads: { rows: () => ({}), runningActivities: () => [] },
        leerTarea: async (_project: string, id: string) => { read.push(id); return { turns: [] }; }, loadResult: (id: string, _s: unknown, clear: boolean) => { painted.push([id, clear]); },
        createServiceStream: () => ({ start() {}, dispose() {}, filterChanged() {} }), serviceListenersReady: Promise.resolve(),
      }));
      return done;
    });
    f.setMachineRoute((async (command: string) => (command === "list_active_turns" ? busy : [])) as never);
    await settle(); read.length = 0; painted.length = 0;
    window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); await settle();
    dispose();
    return { read, painted };
  };
  assert.deepEqual(await back("t1", []), { read: ["t1"], painted: [["t1", false]] }, "one read, even with both notices, and what is live stays");
  assert.deepEqual((await back("t1", ["t1"])).read, []);
  assert.deepEqual((await back("vm~t1", [])).read, []);
});

/** `enviar` to an open task, with the engine's events arriving where `during` puts them. */
async function send(during: (w: { pendingStarts: Map<string, symbol> }) => void) {
  const pendingStarts = new Map<string, symbol>();
  f.setMachineRoute((async (command: string) => { if (command === "send_message") { during({ pendingStarts }); return "t1"; } return null; }) as never);
  const dispose = await f.createRoot(async (done) => {
    const { enviar } = f.createSend(rest({
      pendingStarts, finishedTurns: new Map(), sessionId: () => "t1", project: () => "p", claveAbierta: () => "t1", workspaceActivo: () => "A", workspaceContext: { generation: () => 1 },
      conversationScope: scopeOf, sourceIds: () => [], excludedSourceIds: () => [], taskSources: () => [], draftBases: () => ({}), machines: () => [{ id: "local", local: true, on: true, features: [] }],
      machineWaits: () => ({}), apagadas: () => ({}), traspasos: () => ({}), catalogos: () => ({}), firmas: {}, modelosEnVivo: {}, drafts: { peek: () => undefined, sentSources() {}, acceptSources() {} },
      threads: { rows: () => ({}), activityCloser: () => () => {}, appendOptimistic() {}, acknowledgeOptimistic() {}, reviseOptimistic() {}, rejectOptimistic() {}, outboxHas: () => false, markMachineWait() {}, appendLive() {} },
      handoff: { observe() {} }, taskQueues: { born() {}, adopt() {} }, attachmentsFor: async (paths: string[]) => paths, leerTarea: async () => ({ turns: [] }), reconcileActiveTurns: async () => {},
      activeView: { workspaceProjectId: () => null, sessionId: () => "t1" }, hablandoCon: () => null, grupos: () => [], vivas: () => ["t1"],
    }));
    assert.equal(await enviar({ text: "hola", provider: "codex", model: null, effort: null, permission_mode: null, attachments: [] } as never), true);
    return done;
  });
  await settle(); dispose();
  return pendingStarts;
}

test("a turn that started before its send was answered is not protected again", async () => {
  assert.equal((await send(({ pendingStarts }) => { pendingStarts.delete("t1"); })).has("t1"), false, "nothing would ever lift it");
  assert.equal((await send(() => {})).has("t1"), true, "without a start, the accepted turn is protected");
});

test("closing a turn frees the task even when something else moved its revision", async () => {
  let answer!: () => void;
  const [settling, setSettling] = f.createSignal<string[]>([]);
  let revision = 0;
  let api!: ReturnType<Fixture["createAttachmentsMount"]>;
  // Its `onMount` starts the whole window, which this test does not have.
  assert.throws(() => f.createRoot(() => { api = f.createAttachmentsMount(rest({ hilos: () => null,
    workspaceContext: { generation: () => 1 }, workspaceActivo: () => "A", advanceTurn: () => ++revision, turnRevisions: { get: () => revision }, finishedTurns: new Map(), setSettlingTurns: setSettling,
    conversationScope: scopeOf, handoff: { observe() {}, view: () => ({}) }, threads: { finishSteps() {}, replay() {}, appendLive() {} }, sessionId: () => "t1", project: () => "p", grupos: () => [], taskQueues: { saved: () => undefined },
    leerTarea: () => new Promise((resolve) => { answer = () => resolve({ turns: [] }); }), createBatchDelivery: () => () => {}, bloqueo: () => null, activeView: {}, enCache: () => false,
  })); }));
  const closing = api.settleTurn("t1", true);
  assert.deepEqual(settling(), ["t1"]);
  revision++; answer(); await closing;
  assert.deepEqual(settling(), []);
});

test("changing workspace while a first turn starts leaves the new one free", async () => {
  const starting: boolean[] = [], pendingStarts = new Map([["t1", Symbol()]]);
  await f.createRoot(async (dispose) => {
    const { aplicar } = f.createAttachments(rest({
      pendingStarts, setArrancando: (value: boolean) => { starting.push(value); }, finishedTurns: new Map(), sesiones: () => ({}), grupos: () => [], machines: () => [], enCache: () => false,
      workspaceActivo: () => "A", sessionId: () => null, pastedMachineByPath: new Map(), attachmentMachineByPath: new Map(), handoff: { reset() {} }, sessionLists: { reset() {} }, taskQueues: { workspaceChanged() {} },
      threads: { saveWorkspace() {}, activateWorkspace() {} }, drafts: { reset() {}, replaceAttached() {} }, activeView: { reset() {}, view: () => ({ kind: "draft" }) }, composer: { refreshSurfaces: async () => {} },
      projectCatalog: { workspaceChanged() {}, readyScope: () => null }, shellCache: null, guardarCache: { cancel() {}, save() {}, flush() {} }, lifecycleRevision: 0,
      workspaceContext: { classify: () => "switch", beginTransition: () => ({ previous: "A" }), generation: () => 2, activate() {} },
    }));
    await aplicar({ active: null, workspaces: [], migrations: [], bloqueo: null } as never);
    dispose();
  });
  assert.deepEqual(starting, [false]);
  assert.equal(pendingStarts.size, 0);
});

/** `enviar` with the real conversation store, an attachment that fails, and what happens while it travels. */
async function failedSend(during: (w: { setWorkspace: (id: string) => void; setGeneration: (n: number) => void; setAlive: (ids: string[]) => void; threads: ReturnType<Fixture["createThreadsStore"]> }) => void) {
  return f.createRoot(async (dispose) => {
    const [workspace, setWorkspace] = f.createSignal("A"), [generation, setGeneration] = f.createSignal(1), [alive, setAlive] = f.createSignal<string[]>([]);
    const threads = f.createThreadsStore({ scope: { workspace, generation, paged: () => false }, activeSession: () => "vm~t1", project: () => "p",
      invoke: async <T,>() => ({ turns: [] }) as T, route: () => undefined, liveThreads: () => new Set() });
    const running = () => threads.activities("vm~t1", threads.messages()).filter((row) => row.active).length;
    const { enviar } = f.createSend(rest({
      threads, vivas: alive, workspaceActivo: workspace, workspaceContext: { generation },
      marcarViva: (id: string, at?: number) => { setAlive((ids) => [...new Set([...ids, id])]); threads.beginActivity(id, at ?? null); },
      marcarQuieta: (id: string, outcome?: "failed") => { threads.finishActivity(id, undefined, outcome); setAlive((ids) => ids.filter((x) => x !== id)); },
      attachmentsFor: async () => { assert.equal(running(), 1, "the clock runs while the file travels"); during({ setWorkspace, setGeneration, setAlive, threads }); throw { what: "No such file", detail: "io" }; },
      pendingStarts: new Map(), finishedTurns: new Map(), sessionId: () => "vm~t1", project: () => "p", claveAbierta: () => "vm~t1", conversationScope: scopeOf,
      sourceIds: () => [], excludedSourceIds: () => [], taskSources: () => [], draftBases: () => ({}), machines: () => [], agents: () => [], machineWaits: () => ({}), apagadas: () => ({}), traspasos: () => ({}), catalogos: () => ({}),
      firmas: {}, modelosEnVivo: {}, drafts: { peek: () => undefined }, handoff: { observe() {} }, reconcileActiveTurns: async () => {}, activeView: { workspaceProjectId: () => null, sessionId: () => "vm~t1" }, hablandoCon: () => null,
    }));
    assert.equal(await enviar({ text: "mira", provider: "codex", model: null, effort: null, permission_mode: null, attachments: ["/Users/ana/protocolo.pdf"] } as never), false);
    return { running, threads, setWorkspace, dispose: () => { threads.dispose(); dispose(); } };
  });
}

test("a send whose attachment fails stops its clock under the error", async () => {
  const w = await failedSend(() => {});
  assert.equal(w.running(), 0);
  assert.equal(w.threads.messages().at(-1)?.meta, "fallo"); w.dispose();
});

test("a send that fails after moving to another workspace has no clock running on the way back", async () => {
  const w = await failedSend(({ setWorkspace, setGeneration, setAlive, threads }) => {
    threads.saveWorkspace("A"); setWorkspace("B"); setGeneration(2); threads.activateWorkspace("B"); setAlive([]);
  });
  w.threads.saveWorkspace("B"); w.setWorkspace("A"); w.threads.activateWorkspace("A");
  assert.equal(w.running(), 0); w.dispose();
});

test("a send that fails after moving to another organization has no clock running on the way back", async () => {
  f.setDisplayWorkspaceContext("org-a");
  const w = await failedSend(({ setWorkspace, setGeneration, setAlive, threads }) => {
    threads.saveWorkspace("A"); f.setDisplayWorkspaceContext("org-b"); setWorkspace("B"); setGeneration(2); threads.activateWorkspace("B"); setAlive([]);
  });
  w.threads.saveWorkspace("B"); f.setDisplayWorkspaceContext("org-a"); w.setWorkspace("A"); w.threads.activateWorkspace("A");
  assert.equal(w.running(), 0); w.dispose(); f.setDisplayWorkspaceContext(null);
});

test("a turn started here again after coming back keeps its clock when the old send fails", async () => {
  const w = await failedSend(({ setGeneration }) => { setGeneration(3); });
  assert.equal(w.running(), 1); w.dispose();
});

test("a clock nobody keeps alive stops with the next answer of its machine, and not before", async () => {
  const w = windowWith([], { local: [], vm: [] }, ["light_state_v1"], [], ["vm~t1"]);
  await settle(); w.stopped.length = 0; await w.reconcileActiveTurns();
  assert.deepEqual(w.stopped, ["vm~t1"]);
  w.pendingStarts.set("vm~t1", Symbol()); w.stopped.length = 0; await w.reconcileActiveTurns();
  assert.deepEqual(w.stopped, [], "a send on its way keeps it"); w.dispose();
  const off = windowWith([], { local: [], vm: "off" }, ["light_state_v1"], [], ["vm~t1"]);
  await settle(); await off.reconcileActiveTurns(); assert.deepEqual(off.stopped, []); off.dispose();
});
