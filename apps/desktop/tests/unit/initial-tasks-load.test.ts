import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { AttachmentsDeps } from "../../../../packages/features/chat/src/queries/attachments.ts";

/**
 * The tasks of an account show up when its workspace opens, without sending a message first: a
 * folder that arrives after the startup (its machine was asleep) has its tasks read too.
 */

type Fixture = typeof import("../helpers/initial-tasks-fixture.ts");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/initial-tasks-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-initial-tasks-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-initial-tasks"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  writable: true,
  value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, String(v)), removeItem: (k: string) => void memory.delete(k), clear: () => memory.clear(), key: () => null, length: 0 },
});
globalThis.window = Object.assign(new EventTarget(), { CustomEvent }) as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = Object.assign(new EventTarget(), { documentElement: element, getElementsByTagName: () => [] }) as unknown as Document;

const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 100 && !check(); i++) await wait(5);
  assert.ok(check(), what);
}

const WS = { id: "ws", name: "Danil", context_root: null, default_permission_mode: null, lengua: null, terminal_theme: null };
const STARTUP = { active: "ws", workspaces: [WS], migrations: [], bloqueo: null };
const FOLDERS = [{ id: "p1", name: "App" }, { id: "p2", name: "Site" }];
const TASKS: Record<string, { id: string }[]> = { "": [{ id: "loose" }], p1: [{ id: "t1" }], p2: [{ id: "t2" }] };

/** The window on one machine: `awake` decides if it answers, and `reads` keeps the folders whose tasks were asked for. */
function open(options: { awake: boolean; cached?: boolean }) {
  const machine = { awake: options.awake };
  const reads: string[] = [];
  f.setMachineRoute((async (command: string, args?: { project?: string }) => {
    if (command === "list_live_sessions") reads.push(args?.project ?? "");
    if (!machine.awake) throw { code: "machine_off", detail: "machine_off" };
    if (command === "list_projects") return FOLDERS;
    if (command === "list_live_sessions") return TASKS[args?.project ?? ""] ?? [];
    return command === "list_workspaces" ? STARTUP : [];
  }) as never);
  return f.createRoot((dispose) => {
    const store = f.createWorkspaceStore();
    const [sesiones, setSesiones] = f.createSignal<Record<string, { id: string }[]>>(options.cached ? { "": TASKS[""], p1: TASKS.p1 } : {});
    const [enCache, setEnCache] = f.createSignal(options.cached === true);
    const projectCatalog = f.createProjectsStore({ scope: () => ({ workspace: store.active(), machine: null }), invoke: f.invoke as never });
    const grupos = f.createMemo(() => ["", ...projectCatalog.rows().map((row) => row.id)]);
    const lists = f.sessionRefresh<{ id: string }>({
      read: (project) => f.invoke<{ id: string }[]>("list_live_sessions", { project, open: [] }),
      apply: (update) => setSesiones(update),
      projects: grupos,
      key: (row) => row.id,
      // The retry of a failed read is not what brings the tasks back here.
      schedule: () => 0,
      cancel: () => {},
    });
    const noop = () => {};
    const scoped = Object.assign(noop, { begin: () => ({}), setFor: noop, rescope: (token: unknown) => token });
    if (options.cached) projectCatalog.fromCache([FOLDERS[0]] as never);
    const attachments = f.createAttachments({
      abrirSesion: async () => {}, activeView: { reset: noop, view: () => ({ kind: "draft" }), provisionalId: () => null, talkingTo: () => null, recentTasks: () => [] },
      adjuntosEn: new Map(), asleep: f.asleep, composer: { refreshSurfaces: async () => {}, refreshCommands: noop, unavailable: noop }, confirmContext: noop,
      deLaTarea: () => undefined, documentosEn: () => false, draftOptions: () => undefined, drafts: { reset: noop, replaceAttached: noop },
      enCache, enMaquina: () => undefined, finishedTurns: { clear: noop }, pendingStarts: { clear: noop }, grupos,
      guardarCache: { save: noop, flush: noop, cancel: noop }, handoff: { reset: noop }, lifecycleRevision: 0, machineName: (id: string) => id, machines: () => [], pegadasEn: new Map(),
      projectCatalog, reconcileActiveTurns: async () => {}, refetchMachines: async () => {}, refreshSessions: lists.refresh, sesiones, sessionId: () => null, sessionLists: lists,
      setAlta: noop, setArrancando: noop, setAviso: noop, setBloqueo: noop, setCuentasTocadas: noop, setDesdeDeTurno: noop, setDraftBases: noop, setEnCache, setError: noop, setFolder: noop,
      setMaterialError: noop, setProjectReadError: scoped, setSesiones, setSettlingTurns: noop, setSources: noop, setStartupReadError: scoped, setTaskSourcesError: noop, setVentana: noop, setVivas: noop,
      shellCache: options.cached ? { workspace: "ws" } : null, soltarCola: noop, taskQueues: { workspaceChanged: noop }, threads: { saveWorkspace: noop, activateWorkspace: noop }, workspaceActivo: store.active, workspaceContext: store,
    } as unknown as AttachmentsDeps);
    return { machine, reads, sesiones, grupos, lists, projectCatalog, ...attachments, close: () => { lists.reset(); projectCatalog.dispose(); store.dispose(); f.setMachineRoute(null); dispose(); } };
  });
}
const ids = (lists: Record<string, { id: string }[]>) => Object.values(lists).flat().map((row) => row.id).sort();

test("folders that arrive once the machine wakes bring their tasks without sending a message", async () => {
  const app = open({ awake: false });
  try {
    await app.aplicar(STARTUP as never);
    assert.deepEqual(app.grupos(), [""], "asleep and with no copy, there are no folders yet");
    app.machine.awake = true;
    // What the window does when a machine wakes (`service-listeners.ts`): tasks and folders at the same time.
    await Promise.all([app.lists.refresh(app.grupos()), app.projectCatalog.changed()]);
    await until(() => ids(app.sesiones()).length === 3, `every task shows up, got ${JSON.stringify(app.sesiones())}`);
    assert.deepEqual(ids(app.sesiones()), ["loose", "t1", "t2"]);
  } finally {
    app.close();
  }
});

test("a workspace opened from the cache also reads the tasks of the folders the cache did not have", async () => {
  const app = open({ awake: true, cached: true });
  try {
    await app.aplicar(STARTUP as never);
    await until(() => ids(app.sesiones()).includes("t2"), `the new folder's tasks show up, got ${JSON.stringify(app.sesiones())}`);
  } finally {
    app.close();
  }
});

test("with the machine on, opening a workspace reads each folder once", async () => {
  const app = open({ awake: true });
  try {
    await app.aplicar(STARTUP as never);
    await wait(30);
    assert.deepEqual(ids(app.sesiones()), ["loose", "t1", "t2"]);
    assert.deepEqual([...app.reads].sort(), ["", "p1", "p2"]);
  } finally {
    app.close();
  }
});
