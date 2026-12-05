import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { AttachmentsDeps } from "../../../../packages/features/chat/src/queries/attachments.ts";
import type { Startup } from "../../../../packages/features/chat/src/queries/types.ts";

type Fixture = typeof import("../helpers/same-reapply-fixture.ts");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/same-reapply-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-same-reapply-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __TERMINUS_VERSION__: '"0.0.0-same-reapply"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
const { createAttachments, createEffect, createRoot, createSignal, createWorkspaceStore, rememberWorkspaceSnapshot, setActiveWorkspaceContext, setMachineRoute }: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

/**
 * PR-2 (A1, A3, A5, A10, B5): volver a aplicar el mismo workspace —un relay que
 * rebota, una máquina que vuelve, la lista que confirma el arranque— no es una
 * mudanza. Ni la vista, ni el borrador, ni las tareas del riel, ni el esqueleto,
 * ni la generación. Cambiar de A a B sí lo reinicia todo.
 */

type Row = { id: string; name: string; context_root: string | null; default_permission_mode: string | null; lengua: string | null; terminal_theme: string | null };
const row = (id: string): Row => ({ id, name: id.toUpperCase(), context_root: null, default_permission_mode: null, lengua: null, terminal_theme: null });
const startup = (active: string | null, ids: string[], migrations: unknown[] = []) => ({ active, workspaces: ids.map(row), migrations, bloqueo: null }) as unknown as Startup;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

function harness() {
  const count: Record<string, number> = {};
  const hit = (name: string) => { count[name] = (count[name] ?? 0) + 1; };
  const spy = (name: string, value?: unknown) => (..._args: unknown[]) => { hit(name); return value; };
  const asyncSpy = (name: string) => async (..._args: unknown[]) => { hit(name); };
  const engineCalls: string[] = [];
  let list = startup("a", ["a"]);
  setMachineRoute(async (command) => {
    engineCalls.push(command);
    if (command === "list_workspaces" || command === "workspaces_startup") return list;
    if (command === "list_sources") return [];
    throw { code: "command" };
  });
  const scoped = (name: string) => Object.assign((value: unknown) => { if (value === null) hit(`${name}:clear`); return value; }, {
    begin: () => ({}),
    setFor: () => {},
    rescope: (token: unknown) => token,
  });
  let loadingTrue = 0;
  const [sesiones, setSesionesRaw] = createSignal<Record<string, unknown[]>>({ "": [{ id: "t1" }] });
  const setSesiones = (value: unknown) => {
    if (value && typeof value === "object" && Object.keys(value).length === 0) hit("setSesiones({})");
    return setSesionesRaw(value as never);
  };
  const store = createWorkspaceStore();
  const deps = {
    abrirSesion: asyncSpy("abrirSesion"),
    activeView: {
      reset: spy("activeView.reset"),
      view: () => ({ kind: "task" }),
      provisionalId: () => null,
      talkingTo: () => null,
    },
    adjuntosEn: new Map(),
    asleep: () => false,
    composer: { refreshSurfaces: (inicial: boolean) => { hit(`refreshSurfaces(${inicial})`); return Promise.resolve(); } },
    confirmContext: (token: Parameters<typeof store.confirmContext>[0], root: string | null, listed: { id: string; root: boolean; missing: boolean }[]) => { store.confirmContext(token, root, listed); },
    deLaTarea: () => undefined,
    documentosEn: () => false,
    draftOptions: () => undefined,
    drafts: { reset: spy("drafts.reset"), replaceAttached: spy("drafts.replaceAttached") },
    enCache: () => false,
    enMaquina: () => undefined,
    finishedTurns: { clear: spy("finishedTurns.clear") },
    grupos: () => [""],
    guardarCache: { save: () => {}, flush: spy("guardarCache.flush"), cancel: () => {} },
    handoff: { reset: spy("handoff.reset") },
    lifecycleRevision: 0,
    machineName: (id: string) => id,
    machines: () => [],
    pegadasEn: new Map(),
    projectCatalog: {
      workspaceChanged: spy("projectCatalog.workspaceChanged"),
      refresh: async () => { hit("projectCatalog.refresh"); return []; },
      changed: async () => { hit("projectCatalog.changed"); return []; },
    },
    reconcileActiveTurns: asyncSpy("reconcileActiveTurns"),
    refetchMachines: async () => { hit("refetchMachines"); },
    // Lo que haría el riel: leer las tareas del workspace y fusionarlas.
    refreshSessions: async () => { hit("refreshSessions"); setSesionesRaw((rows) => ({ ...rows, "": [{ id: "t1" }] })); },
    sesiones,
    sessionId: () => "t1",
    sessionLists: { reset: spy("sessionLists.reset") },
    setAlta: spy("setAlta"),
    setAviso: spy("setAviso"),
    setBloqueo: spy("setBloqueo"),
    setCuentasTocadas: spy("setCuentasTocadas"),
    setDesdeDeTurno: spy("setDesdeDeTurno"),
    setDraftBases: spy("setDraftBases"),
    setEnCache: spy("setEnCache"),
    setError: spy("setError"),
    setFolder: spy("setFolder"),
    setMaterialError: () => {},
    setProjectReadError: scoped("projectReadError"),
    setSesiones,
    setSettlingTurns: spy("setSettlingTurns"),
    setSources: spy("setSources"),
    setStartupReadError: scoped("startupReadError"),
    setTaskSourcesError: spy("setTaskSourcesError"),
    setVentana: spy("setVentana"),
    setVivas: spy("setVivas"),
    shellCache: null,
    soltarCola: spy("soltarCola"),
    taskQueues: { workspaceChanged: spy("taskQueues.workspaceChanged") },
    threads: { saveWorkspace: spy("threads.saveWorkspace"), activateWorkspace: spy("threads.activateWorkspace") },
    workspaceActivo: store.active,
    workspaceContext: store,
  } as unknown as AttachmentsDeps;
  const attachments = createAttachments(deps);
  // Cada vez que el esqueleto de carga se enciende.
  createEffect(() => { if (attachments.loadingWorkspace()) loadingTrue++; });
  return {
    attachments, store, count, engineCalls, sesiones,
    setList: (next: Startup) => { list = next; },
    loadingTrue: () => loadingTrue,
    snapshot: () => ({ ...count }),
  };
}

/** Lo que una mudanza hace y una relectura no debe hacer. */
const DESTRUCTIVE = ["activeView.reset", "drafts.reset", "setSesiones({})", "setVivas", "finishedTurns.clear", "sessionLists.reset", "handoff.reset", "threads.activateWorkspace", "projectCatalog.workspaceChanged", "taskQueues.workspaceChanged", "soltarCola", "guardarCache.flush", "refreshSurfaces(true)", "abrirSesion"];
const delta = (before: Record<string, number>, after: Record<string, number>, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, (after[name] ?? 0) - (before[name] ?? 0)]).filter(([, n]) => n !== 0));

test("reaplicar el mismo workspace con la misma lista no reinicia nada (none)", async () => {
  await createRoot(async (dispose) => {
    const h = harness();
    await h.attachments.aplicar(startup("a", ["a"]));
    await settle();
    assert.equal(h.count["activeView.reset"], 1, "la primera aplicación sí es una mudanza");
    const generation = h.store.generation();
    const before = h.snapshot();
    const calls = h.engineCalls.length;
    const loadingBefore = h.loadingTrue();
    assert.ok(loadingBefore >= 1, "la mudanza sí enciende el esqueleto");

    await h.attachments.aplicar(startup("a", ["a"]));
    await settle();

    assert.deepEqual(delta(before, h.snapshot(), DESTRUCTIVE), {}, "ninguna limpieza de mudanza");
    assert.equal(h.store.generation(), generation, "la generación sigue intacta");
    assert.equal(h.loadingTrue(), loadingBefore, "no aparece el esqueleto de carga");
    assert.equal(h.store.active(), "a");
    assert.deepEqual(Object.keys(h.sesiones()), [""], "el riel conserva sus tareas");
    assert.ok(h.engineCalls.slice(calls).includes("list_sources"), "se relee el material");
    assert.equal((h.count.reconcileActiveTurns ?? 0) - (before.reconcileActiveTurns ?? 0), 1, "se reconcilian los turnos");
    assert.equal((h.count.refreshSessions ?? 0) - (before.refreshSessions ?? 0), 0, "none no relee el riel");
    h.store.dispose();
    dispose();
  });
});

test("el mismo workspace con otra lista o una migración relee riel, máquinas y superficies sin reiniciar (refresh)", async () => {
  await createRoot(async (dispose) => {
    const h = harness();
    await h.attachments.aplicar(startup("a", ["a"]));
    await settle();
    const generation = h.store.generation();
    const before = h.snapshot();

    h.setList(startup("a", ["a", "b"]));
    await h.attachments.aplicar(startup("a", ["a", "b"]));
    await settle();
    await h.attachments.aplicar(startup("a", ["a", "b"], [{ version: 2 }]));
    await settle();

    assert.deepEqual(delta(before, h.snapshot(), DESTRUCTIVE), {});
    assert.equal(h.store.generation(), generation);
    const after = h.snapshot();
    assert.equal((after.refreshSessions ?? 0) - (before.refreshSessions ?? 0), 2, "relee las tareas del riel, sin vaciarlas");
    assert.equal((after.refetchMachines ?? 0) - (before.refetchMachines ?? 0), 2);
    assert.equal((after["refreshSurfaces(false)"] ?? 0) - (before["refreshSurfaces(false)"] ?? 0), 2, "las superficies se releen sin forzar la elección");
    h.store.dispose();
    dispose();
  });
});

test("relecturas que llegan juntas se juntan en una más (single-flight)", async () => {
  await createRoot(async (dispose) => {
    const h = harness();
    await h.attachments.aplicar(startup("a", ["a"]));
    await settle();
    const before = h.snapshot();
    h.setList(startup("a", ["a", "b"]));
    await Promise.all([
      h.attachments.aplicar(startup("a", ["a", "b"])),
      h.attachments.aplicar(startup("a", ["a", "b"], [1])),
      h.attachments.aplicar(startup("a", ["a", "b"], [1, 2])),
    ]);
    await settle();
    const after = h.snapshot();
    assert.equal((after.refreshSessions ?? 0) - (before.refreshSessions ?? 0), 2, "una en vuelo y una más por lo que llegó mientras");
    h.store.dispose();
    dispose();
  });
});

test("cambiar de A a B sí reinicia vista, borrador, riel y generación (switch)", async () => {
  await createRoot(async (dispose) => {
    const h = harness();
    await h.attachments.aplicar(startup("a", ["a", "b"]));
    await settle();
    const generation = h.store.generation();
    const before = h.snapshot();

    h.setList(startup("b", ["a", "b"]));
    await h.attachments.aplicar(startup("b", ["a", "b"]));
    await settle();

    const changed = delta(before, h.snapshot(), DESTRUCTIVE);
    for (const name of ["activeView.reset", "drafts.reset", "setSesiones({})", "setVivas", "finishedTurns.clear", "refreshSurfaces(true)"]) {
      assert.equal(changed[name], 1, `${name} corre al mudar`);
    }
    assert.equal(h.store.generation(), generation + 1);
    assert.equal(h.store.active(), "b");
    h.store.dispose();
    dispose();
  });
});

test("el mismo id de workspace en otra organización es una mudanza (clave context|active)", async () => {
  await createRoot(async (dispose) => {
    const h = harness();
    setActiveWorkspaceContext("ctx_a");
    try {
      await h.attachments.aplicar(rememberWorkspaceSnapshot(startup("a", ["a"]), "ctx_a"));
      await settle();
      const before = h.snapshot();
      await h.attachments.aplicar(rememberWorkspaceSnapshot(startup("a", ["a"]), "ctx_a"));
      await settle();
      assert.deepEqual(delta(before, h.snapshot(), DESTRUCTIVE), {}, "misma organización: relectura");

      setActiveWorkspaceContext("ctx_b");
      await h.attachments.aplicar(rememberWorkspaceSnapshot(startup("a", ["a"]), "ctx_b"));
      await settle();
      assert.equal(delta(before, h.snapshot(), ["activeView.reset"])["activeView.reset"], 1, "otra organización: mudanza");
    } finally {
      setActiveWorkspaceContext(null);
      h.store.dispose();
      dispose();
    }
  });
});
