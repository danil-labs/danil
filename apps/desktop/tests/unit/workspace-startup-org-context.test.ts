import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { AttachmentsDeps } from "../../../../packages/features/chat/src/queries/attachments.ts";
import type { AttachmentsMountDeps } from "../../../../packages/features/chat/src/queries/attachments-mount.ts";
import type { Link } from "../../../../packages/features/machines/src/model/fleet/index.ts";

/**
 * Desk cold start: the startup selection confirms `(workspace, context)` before the machines router
 * exists; when it installs, the open workspace is read by its organization without a switch.
 */

type Fixture = typeof import("../helpers/startup-org-context-fixture.ts");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/startup-org-context-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-startup-org-context-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-startup-org-context"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});

type Call = { command: string; args: Record<string, unknown>; context: string | null };
const native: Call[] = [];
const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  writable: true,
  value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, String(v)), removeItem: (k: string) => void memory.delete(k), clear: () => memory.clear(), key: () => null, length: 0 },
});
const WS = { id: "ws", name: "Danil", context_root: null, default_permission_mode: null, lengua: null, terminal_theme: null, account: { org: "org" } };
const headerOf = (options: unknown) => {
  const headers = (options as { headers?: Record<string, string> } | undefined)?.headers;
  return headers && "x-danil-context" in headers ? headers["x-danil-context"] : null;
};
async function engine(command: string, args: Record<string, unknown> = {}, options?: unknown): Promise<unknown> {
  native.push({ command, args, context: headerOf(options) });
  if (command === "list_workspaces" || command === "workspaces_startup") return { active: "ws", workspaces: [WS], migrations: [], bloqueo: null };
  if (command === "list_live_sessions") return [{ id: "t-local", title: "Local", machine: null }];
  if (command === "list_projects" || command === "list_sources" || command === "machine_list") return [];
  return null;
}
const window = Object.assign(new EventTarget(), { CustomEvent, __TAURI_INTERNALS__: { invoke: engine } });
globalThis.window = window as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = Object.assign(new EventTarget(), {
  documentElement: element,
  getElementsByTagName: () => [],
}) as unknown as Document;

const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(rounds = 10) {
  for (let i = 0; i < rounds; i++) await tick();
}
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), what);
}

function harness(view: { kind: "draft" | "task"; sessionId: string | null }) {
  const count: Record<string, number> = {};
  const hit = (name: string) => { count[name] = (count[name] ?? 0) + 1; };
  const spy = (name: string) => () => { hit(name); };
  const opened: string[] = [];
  const store = f.createWorkspaceStore();
  const [sesiones, setSesiones] = f.createSignal<Record<string, { id: string }[]>>({});
  const grupos = () => [""];
  const lists = f.sessionRefresh<{ id: string }>({
    read: (project) => f.callEngine<{ id: string }[]>("list_live_sessions", { project, open: [] }),
    apply: (update) => setSesiones(update),
    projects: grupos,
    key: (row) => row.id,
  });
  const refreshSessions = (projects: string[]) => lists.refresh(projects);
  // The window rereads the rail when another machine's slice changes (`service-listeners.ts`).
  const slices = () => void refreshSessions(grupos());
  window.addEventListener("harness:machine-slices", slices);
  const scoped = Object.assign(() => {}, { begin: () => ({}), setFor: () => {}, rescope: (token: unknown) => token });
  const composer = { refreshSurfaces: async (first: boolean) => hit(`refreshSurfaces(${first})`), refreshProviders: async () => {}, refreshCommands: () => {}, unavailable: () => {} };
  const activeView = { reset: spy("activeView.reset"), view: () => ({ kind: view.kind }), provisionalId: () => null, talkingTo: () => null, recentTasks: () => [] };
  const projects = () => f.callEngine<unknown[]>("list_projects");
  const projectCatalog = { workspaceChanged: spy("projectCatalog.workspaceChanged"), refresh: projects, changed: projects, discardUnconfirmedCache: () => {} };
  const threads = { saveWorkspace: () => {}, activateWorkspace: spy("threads.activateWorkspace"), replay: () => {} };
  const attachments = f.createAttachments({
    abrirSesion: async (_project: string, id: string) => { opened.push(id); },
    activeView, attachmentMachineByPath: new Map(), asleep: () => false, composer,
    confirmContext: (token: Parameters<typeof store.confirmContext>[0], root: string | null, listed: { id: string; root: boolean; missing: boolean }[]) => { store.confirmContext(token, root, listed); },
    deLaTarea: () => undefined, supportsDocumentAttachments: () => false, draftOptions: () => undefined,
    drafts: { reset: spy("drafts.reset"), replaceAttached: () => {} },
    enCache: () => false, enMaquina: () => undefined, finishedTurns: { clear: spy("finishedTurns.clear") }, grupos,
    guardarCache: { save: () => {}, flush: () => {}, cancel: () => {} },
    handoff: { reset: () => {} }, lifecycleRevision: 0, machineName: (id: string) => id, machines: () => [], pastedMachineByPath: new Map(), projectCatalog,
    reconcileActiveTurns: async () => {}, refetchMachines: async () => {}, refreshSessions,
    sesiones, sessionId: () => view.sessionId, sessionLists: { reset: spy("sessionLists.reset") },
    setAlta: () => {}, setAviso: () => {}, setBloqueo: () => {}, setCuentasTocadas: () => {}, setDesdeDeTurno: () => {}, setDraftBases: () => {},
    setEnCache: () => {}, setError: () => {}, setFolder: () => {}, setMaterialError: () => {}, setProjectReadError: scoped,
    setSesiones: (value: unknown) => { if (value && typeof value === "object" && !Object.keys(value).length) hit("setSesiones({})"); return setSesiones(value as never); },
    setSettlingTurns: () => {}, setSources: () => {}, setStartupReadError: scoped, setTaskSourcesError: () => {}, setVentana: () => {}, setVivas: spy("setVivas"),
    shellCache: null, soltarCola: () => {}, taskQueues: { workspaceChanged: () => {} }, threads, workspaceActivo: store.active, workspaceContext: store,
  } as unknown as AttachmentsDeps);
  let skeletons = 0;
  f.createEffect(() => { if (attachments.loadingWorkspace()) skeletons++; });
  f.createAttachmentsMount({
    activeView, agent: () => "", aplicar: attachments.aplicar, asleep: () => false, bloqueo: () => null, composer,
    createBatchDelivery: () => () => {}, enCache: () => false, grupos, hilos: () => ({}), listaBasta: () => true, projectCatalog,
    recargarMaterial: attachments.recargarMaterial, reconciliar: f.reconciliar, refreshSessions,
    sessionId: () => view.sessionId, setBloqueo: () => {}, setEnCache: () => {}, setSesiones, setSettings: () => {}, setStartupReadError: scoped,
    threads, vivas: () => [], workspaceContext: store,
  } as unknown as AttachmentsMountDeps);
  const workspaces = f.createWorkspaces();
  return { count, opened, sesiones, store, workspaces, skeletons: () => skeletons, close: () => window.removeEventListener("harness:machine-slices", slices) };
}

/** What `install()` in `account.tsx` does once `/v1/machines` answered: the router, its route and the first list. */
async function installRouter(seen: Call[], remote: Call[]) {
  const fleet = new f.Fleet({ self: "local", connect(info) {
    return { state: () => "online", start() {}, close() {}, subscribe() {}, onState: () => () => {}, onEvents: () => () => {},
      async call(_id, command, workspace) {
        remote.push({ command, args: { workspace }, context: info.context ?? null });
        return { value: command === "list_live_sessions" ? [{ id: "cloud-task", title: "Nube" }] : command === "list_workspaces" ? { workspaces: [{ id: "ws", name: "Danil" }], active: "ws" } : [], cached: null };
      },
    } satisfies Link;
  } });
  fleet.setMachines([{ id: "vm", name: "Nube", wakes: true, kind: "organization", organizationId: "org", context: "ctx", linked: new Set(["ws"]) }]);
  fleet.setListing("vm", [{ id: "ws", name: "Danil" }], "ctx");
  const router = f.createRouter({ self: "local", fleet, native: engine, onSlices: f.slicesChanged, contextInfo: (context) => (context === "ctx" ? { org: "org", plan: "teams" } : null) });
  const autoWake = f.createDeskAutoWakeController({ fleet: () => fleet, router, hasContextInfo: (context) => context === "ctx", isCloudMachine: () => false });
  autoWake.wakeActive();
  // `setMachineRoute(autoWake.route)`, with a spy on what the window sends.
  f.setMachineRoute(((command: string, args?: Record<string, unknown>, options?: unknown) => {
    seen.push({ command, args: args ?? {}, context: headerOf(options) });
    return autoWake.route(command, args, options as never);
  }) as never);
  await router.handle("list_workspaces", {}).catch(() => null);
  autoWake.wakeActive();
  f.refresh();
  f.relistRestoredContext(router.activeContext());
  return () => { autoWake.close(); router.close(); f.setMachineRoute(null); };
}

async function coldStart(view: { kind: "draft" | "task"; sessionId: string | null }) {
  native.length = 0;
  memory.clear();
  f.confirmWorkspaceSelection(null, null);
  f.setDisplayWorkspaceContext(null);
  // The task open before quitting, saved while the window showed the organization.
  f.saveLastTask("ws", { id: "t-local", project: "" }, "ctx");
  return f.createRoot(async (dispose) => {
    const h = harness(view);
    await settle();
    assert.equal(h.store.active(), "ws", "the first list opens the workspace");
    // `WorkspaceColumn` picks the organization's workspace before `startAccountMachines` installed anything.
    await h.workspaces.cambiarA("ws", "ctx");
    await settle();
    assert.equal(f.displayWorkspaceContext(), null, "without the router the window still shows no context");
    const before = { ...h.count };
    const generation = h.store.generation();
    const skeletons = h.skeletons();
    const seen: Call[] = [];
    const remote: Call[] = [];
    const uninstall = await installRouter(seen, remote);
    return { h, before, generation, skeletons, seen, remote, dispose: () => { uninstall(); h.close(); h.store.dispose(); dispose(); } };
  });
}

const delta = (before: Record<string, number>, now: Record<string, number>, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, (now[name] ?? 0) - (before[name] ?? 0)]).filter(([, n]) => n !== 0));
const SWITCH = ["activeView.reset", "drafts.reset", "setSesiones({})", "setVivas", "finishedTurns.clear", "sessionLists.reset", "threads.activateWorkspace", "projectCatalog.workspaceChanged", "refreshSurfaces(true)"];

test("router installed after the startup selection: reads go by the organization, its machines appear and the last task reopens", async () => {
  const run = await coldStart({ kind: "draft", sessionId: null });
  try {
    await until(() => f.displayWorkspaceContext() === "ctx", "the window shows the organization of the open workspace");
    await until(() => run.seen.some((c) => c.command === "list_live_sessions" && c.context === "ctx"), "list_live_sessions goes with x-danil-context = ctx");
    await until(() => run.seen.some((c) => c.command === "list_projects" && c.context === "ctx"), "list_projects goes with x-danil-context = ctx");
    await until(() => run.remote.some((c) => c.command === "list_live_sessions" && c.context === "ctx"), "the organization's machine is asked");
    await until(() => (run.h.sesiones()[""] ?? []).some((row) => row.id === "vm~cloud-task"), "the org machine's task appears in the rail");
    await until(() => run.h.opened.includes("t-local"), "the task saved under the organization reopens");
    assert.deepEqual(delta(run.before, run.h.count, SWITCH), {}, "the context arriving is a reread, not a switch");
    assert.equal(run.h.store.generation(), run.generation);
    assert.equal(run.h.skeletons(), run.skeletons, "no loading skeleton");
  } finally {
    run.dispose();
  }
});

test("router installed after the startup selection keeps the open task open", async () => {
  const run = await coldStart({ kind: "task", sessionId: "t-open" });
  try {
    await until(() => f.displayWorkspaceContext() === "ctx", "the window shows the organization of the open workspace");
    await until(() => (run.h.sesiones()[""] ?? []).some((row) => row.id === "vm~cloud-task"), "the org machine's task appears in the rail");
    assert.deepEqual(delta(run.before, run.h.count, SWITCH), {}, "nothing of the open task is reset");
    assert.deepEqual(run.h.opened, [], "an open task is not replaced by the saved one");
  } finally {
    run.dispose();
  }
});
