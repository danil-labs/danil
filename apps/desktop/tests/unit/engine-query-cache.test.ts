import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRoot, createSignal } from "solid-js";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import {
  clearEngineQueries,
  createDanilQueryClient,
  ENGINE_STALE_MS,
  engineQueryKeys,
  fetchEngineQuery,
  invalidateEngineDomain,
  setEngineQueryClient,
} from "../../../../packages/engine-client/src/queries.ts";
import { agentsReadKey, sharedRead } from "../../../../packages/engine-client/src/shared-read.ts";
import { modoInicial } from "../../../../packages/features/chat/src/model/modes.ts";
import { createComposerStore } from "../../../../packages/features/composer/src/index.ts";
import {
  createProjectsStore as projectsStore,
  type ProjectsScope,
} from "../../../../packages/features/projects/src/queries/store.ts";
import type { Agent, AgentModels, ModoDePermiso, Project } from "../../src/lib/model.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

const row = (id: string): Project => ({
  id,
  name: id,
  node: null,
  sources: [],
  created_at: 0,
  updated_at: 0,
  sessions: 0,
  kind: "folder",
});

test("createProjectsStore shares cached list_projects by (machine, workspace) and invalidates on mutation", async () => {
  const queries = createDanilQueryClient();
  let calls = 0;
  let version = 1;
  const seenHeaders: Record<string, string>[] = [];
  const scope: ProjectsScope = { workspace: "ws_alpha", machine: null };

  const store = createRoot((dispose) => {
    const inner = projectsStore({
      scope: () => scope,
      queries,
      invoke: async <T>(command: string, _args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => {
        if (command === "list_projects") {
          calls++;
          seenHeaders.push(options?.headers ?? {});
          const machine = options?.headers?.["x-danil-machine"] ?? "local";
          return [row(`${machine}-v${version}`)] as T;
        }
        if (command === "rename_project") {
          version++;
          return null as T;
        }
        return null as T;
      },
    });
    return { ...inner, dispose: () => { inner.dispose(); dispose(); } };
  });

  // Dos lecturas del mismo (local, ws_alpha) dentro de staleTime solo ejecutan 1 RPC.
  await store.refresh();
  await store.refresh();
  assert.equal(calls, 1);
  assert.equal(store.rows()[0].id, "local-v1");

  // Una lectura en otra máquina usa su propia clave y no pisa ni colisiona con local.
  const remoteRows = await store.readForMachine("mach_remote");
  assert.equal(calls, 2);
  assert.equal(remoteRows[0].id, "mach_remote-v1");
  assert.equal(store.rows()[0].id, "local-v1");

  // Segunda lectura de mach_remote reutiliza caché.
  const remoteCached = await store.readForMachine("mach_remote");
  assert.equal(calls, 2);
  assert.equal(remoteCached[0].id, "mach_remote-v1");

  // Mutación (`rename`) invalida `projects` del workspace y relee fresco del motor.
  await store.rename("local-v1", "Renamed");
  assert.equal(calls, 3);
  assert.equal(store.rows()[0].id, "local-v2");

  // Invalidación externa (`changed()`) también fuerza lectura fresca.
  version++;
  await store.changed();
  assert.equal(calls, 4);
  assert.equal(store.rows()[0].id, "local-v3");

  assert.equal(seenHeaders.length, 4);
  store.dispose();
});

test("agents cache shares reads between fetchEngineQuery and sharedRead and clears cleanly per machine", async () => {
  const queries = createDanilQueryClient();
  setEngineQueryClient(queries);
  try {
    let calls = 0;
    const read = async () => ({ agents: [{ name: `h-${++calls}` }] });

    const first = await fetchEngineQuery(queries, {
      queryKey: engineQueryKeys.agents("mach_a", "prj_1"),
      queryFn: read,
      staleTime: ENGINE_STALE_MS.agents,
    });
    const second = await sharedRead(agentsReadKey("prj_1", "mach_a"), read);
    assert.equal(calls, 1);
    assert.deepEqual(first, second);

    // Máquina distinta no comparte entrada.
    const otherMachine = await sharedRead(agentsReadKey("prj_1", "mach_b"), read);
    assert.equal(calls, 2);
    assert.deepEqual(otherMachine, { agents: [{ name: "h-2" }] });

    // Invalidar solo prj_1 en mach_a conserva mach_b en caché.
    invalidateEngineDomain(queries, "agents", { machineId: "mach_a", projectId: "prj_1" });
    const refreshedA = await sharedRead(agentsReadKey("prj_1", "mach_a"), read);
    const cachedB = await sharedRead(agentsReadKey("prj_1", "mach_b"), read);
    assert.equal(calls, 3);
    assert.deepEqual(refreshedA, { agents: [{ name: "h-3" }] });
    assert.deepEqual(cachedB, { agents: [{ name: "h-2" }] });

    // Desconexión de mach_b limpia solo mach_b.
    clearEngineQueries(queries, "mach_b");
    const freshB = await sharedRead(agentsReadKey("prj_1", "mach_b"), read);
    const stillCachedA = await sharedRead(agentsReadKey("prj_1", "mach_a"), read);
    assert.equal(calls, 4);
    assert.deepEqual(freshB, { agents: [{ name: "h-4" }] });
    assert.deepEqual(stillCachedA, { agents: [{ name: "h-3" }] });
  } finally {
    setEngineQueryClient(null);
  }
});

test("query-client window listeners invalidate engine and composer domains without over-invalidating on service-resync", async () => {
  const target = new EventTarget();
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = target;
  try {
    const queryClientUrl = "../../../../packages/shell/src/app/query-client.ts?window_events_test=1";
    const mod = await import(queryClientUrl) as typeof import("../../../../packages/shell/src/app/query-client.ts");
    const client = mod.queryClient;
    const reads = { agents: 0, projects: 0, liveTurns: 0, providers: 0, surfaces: 0, models: 0, permissionModes: 0, slashMenu: 0 };
    const seedAll = async () => {
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.agents("mach_w", "prj_w"), queryFn: async () => ++reads.agents, staleTime: ENGINE_STALE_MS.agents });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.projects("mach_w", "ws_w"), queryFn: async () => ++reads.projects, staleTime: ENGINE_STALE_MS.projects });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.liveTurns("mach_w"), queryFn: async () => ++reads.liveTurns, staleTime: ENGINE_STALE_MS.liveTurns });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.providers("mach_w", "ws_w"), queryFn: async () => ++reads.providers, staleTime: ENGINE_STALE_MS.providers });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.surfaces("mach_w", "ws_w"), queryFn: async () => ++reads.surfaces, staleTime: ENGINE_STALE_MS.surfaces });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.models("mach_w", "ws_w", "claude"), queryFn: async () => ++reads.models, staleTime: ENGINE_STALE_MS.models });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.permissionModes("mach_w", "ws_w", "claude"), queryFn: async () => ++reads.permissionModes, staleTime: ENGINE_STALE_MS.permissionModes });
      await fetchEngineQuery(client, { queryKey: engineQueryKeys.slashMenu("mach_w", "ws_w", "claude"), queryFn: async () => ++reads.slashMenu, staleTime: ENGINE_STALE_MS.slashMenu });
    };

    await seedAll();
    assert.deepEqual(reads, { agents: 1, projects: 1, liveTurns: 1, providers: 1, surfaces: 1, models: 1, permissionModes: 1, slashMenu: 1 });

    // `harness:service-resync` (p. ej. slice `attention`) no invalida las cachés RPC1.
    target.dispatchEvent(new Event("harness:service-resync"));
    await seedAll();
    assert.deepEqual(reads, { agents: 1, projects: 1, liveTurns: 1, providers: 1, surfaces: 1, models: 1, permissionModes: 1, slashMenu: 1 });

    // `harness:profiles` invalida solo `agents`.
    target.dispatchEvent(new Event("harness:profiles"));
    await seedAll();
    assert.deepEqual(reads, { agents: 2, projects: 1, liveTurns: 1, providers: 1, surfaces: 1, models: 1, permissionModes: 1, slashMenu: 1 });

    // `harness:consentimiento` invalida solo `providers`, `surfaces` y `models`.
    target.dispatchEvent(new Event("harness:consentimiento"));
    await seedAll();
    assert.deepEqual(reads, { agents: 2, projects: 1, liveTurns: 1, providers: 2, surfaces: 2, models: 2, permissionModes: 1, slashMenu: 1 });

    // `harness:sources` invalida solo `slashMenu`.
    target.dispatchEvent(new Event("harness:sources"));
    await seedAll();
    assert.deepEqual(reads, { agents: 2, projects: 1, liveTurns: 1, providers: 2, surfaces: 2, models: 2, permissionModes: 1, slashMenu: 2 });

    // `harness:workspace-relisted` invalida `agents`, `projects` y los 5 dominios del composer, manteniendo `liveTurns`.
    target.dispatchEvent(new Event("harness:workspace-relisted"));
    await seedAll();
    assert.deepEqual(reads, { agents: 3, projects: 2, liveTurns: 1, providers: 3, surfaces: 3, models: 3, permissionModes: 2, slashMenu: 3 });

    // `harness:service-gap` invalida todos los dominios tras un hueco del stream.
    target.dispatchEvent(new Event("harness:service-gap"));
    await seedAll();
    assert.deepEqual(reads, { agents: 4, projects: 3, liveTurns: 2, providers: 4, surfaces: 4, models: 4, permissionModes: 3, slashMenu: 4 });

    // `harness:machines` invalida todos los dominios al cambiar/conectar máquinas.
    target.dispatchEvent(new Event("harness:machines"));
    await seedAll();
    assert.deepEqual(reads, { agents: 5, projects: 4, liveTurns: 3, providers: 5, surfaces: 5, models: 5, permissionModes: 4, slashMenu: 5 });

    // `harness:machine-slices` invalida selectivamente `projects` y `liveTurns` sin tocar `agents` ni composer.
    target.dispatchEvent(new CustomEvent("harness:machine-slices", { detail: { changes: ["projects", "sessions"] } }));
    await seedAll();
    assert.deepEqual(reads, { agents: 5, projects: 5, liveTurns: 4, providers: 5, surfaces: 5, models: 5, permissionModes: 4, slashMenu: 5 });
  } finally {
    setEngineQueryClient(null);
    if (hadWindow) (globalThis as { window?: unknown }).window = prevWindow;
    else delete (globalThis as { window?: unknown }).window;
  }
});

test("composer stores share TanStack Query cache across providers, surfaces, models, permissionModes and slashMenu", async () => {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = new EventTarget();
  const queries = createDanilQueryClient();
  const counts: Record<string, number> = {};
  const surface: Superficie = { id: "claude", provider: "claude", label: "Claude", catalogo: "todo", usable: true, marca: null, porque: null };
  const agentRow: Agent = { id: "claude", label: "Claude", available: true, path: null, version: null, driver: true, limits: true };
  const modelCatalog: AgentModels = { provider: "claude", models: [{ id: "sonnet", label: "Sonnet", efforts: ["low", "high"], default_effort: "low", gratis: false, note: null }], fallback: false };
  const modes: ModoDePermiso[] = [{ id: "auto", label: { clave: "agents.mode.auto" }, falta: null, por_omision: true }];
  const invoke = async <T>(command: string): Promise<T> => {
    counts[command] = (counts[command] ?? 0) + 1;
    if (command === "list_surfaces") return [surface] as T;
    if (command === "list_providers") return [agentRow] as T;
    if (command === "list_models") return modelCatalog as T;
    if (command === "list_permission_modes") return modes as T;
    if (command === "list_slash_menu") return { commands: [{ name: "help", description: "Help" }], skills: [] } as T;
    return [] as T;
  };
  const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const make = () =>
    createRoot((dispose) => {
      const [workspace] = createSignal<string | null>("ws_comp");
      const [machine] = createSignal<string | null>("m_comp");
      const [machineOn] = createSignal<boolean | undefined>(true);
      const [connected] = createSignal(true);
      const [session] = createSignal<string | null>(null);
      const [workspaceMode] = createSignal<string | null>(null);
      const store = createComposerStore({
        invoke,
        withLastAnswer: async (_m, _k, read) => read(),
        scope: { workspace, machine, machineOn, connected, session },
        workspaceMode,
        draftConfiguration: () => undefined,
        modoInicial,
        recordarModo: () => {},
        queries,
      });
      store.installEffects();
      return { store, dispose: () => { store.dispose(); dispose(); } };
    });

  const a = make();
  const b = make();
  try {
    await a.store.refreshSurfaces(true);
    a.store.wantCommands();
    await tick();

    await b.store.refreshSurfaces(true);
    b.store.wantCommands();
    await tick();

    assert.equal(counts.list_surfaces, 1);
    assert.equal(counts.list_providers, 1);
    assert.equal(counts.list_models, 1);
    assert.equal(counts.list_permission_modes, 1);
    assert.equal(counts.list_slash_menu, 1);
    assert.equal(b.store.cliCommands().length, 1);

    // Refresco explícito (`refreshSurfaces(false)`, `refreshProviders()`, `refreshCommands`) omite la caché.
    await b.store.refreshSurfaces(false);
    await b.store.refreshProviders();
    b.store.refreshCommands("claude");
    await tick();
    assert.equal(counts.list_surfaces, 2);
    assert.equal(counts.list_providers, 2);
    assert.equal(counts.list_models, 2);
    assert.equal(counts.list_slash_menu, 2);
  } finally {
    a.dispose();
    b.dispose();
    if (hadWindow) (globalThis as { window?: unknown }).window = prevWindow;
    else delete (globalThis as { window?: unknown }).window;
  }
});

test("carry checkCarry shares cached list_projects with createProjectsStore and bypasses cache when force is true", async () => {
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (err) {
        if (specifier.startsWith(".") && context.parentURL) {
          const candidate = new URL(`${specifier}.ts`, context.parentURL);
          if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
        }
        throw err;
      }
    },
    load(url, context, nextLoad) {
      if (url.endsWith("/packages/ui/src/locales/workPhrases.ts")) {
        return { format: "module", source: "export {};", shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
  const queries = createDanilQueryClient();
  setEngineQueryClient(queries);
  let listProjectsCalls = 0;
  let version = 1;
  const project: Project = { ...row("prj_carry"), working_directory: "/repo/prj_carry" };
  setMachineRoute(async (command) => {
    if (command === "list_projects") {
      listProjectsCalls++;
      return [{ ...project, working_directory: `/repo/prj_carry_v${version}` }];
    }
    if (command === "work_status") {
      return {
        branch: "main", head: "abcdef1", upstream: "origin/main", remoteBase: "abcdef1",
        remoteUrl: "https://example.com/repo.git", ahead: 1, changed: 0, untracked: 0,
        largeUntracked: [], ignored: [], ignoredSkipped: [], lfs: false, submodules: false, takenAt: 1,
      };
    }
    if (command === "work_key") return { publicKey: "pk_test" };
    return null;
  });
  try {
    const { checkCarry } = await import("../../../../packages/features/machines/src/queries/carry.ts");
    const store = createRoot((dispose) => {
      const inner = projectsStore({
        scope: () => ({ workspace: "ws_carry", machine: null }),
        queries,
        invoke: async <T>(command: string) => {
          if (command === "list_projects") {
            listProjectsCalls++;
            return [{ ...project, working_directory: `/repo/prj_carry_v${version}` }] as T;
          }
          return null as T;
        },
      });
      return { ...inner, dispose: () => { inner.dispose(); dispose(); } };
    });

    // `createProjectsStore.readForMachine` calienta `["engine", "mach_dst", "projects", "ws_carry"]`.
    await store.readForMachine("mach_dst");
    assert.equal(listProjectsCalls, 1);

    // `checkCarry(..., false)` reutiliza la caché compartida sin repetir `list_projects`.
    const cachedCheck = await checkCarry({ workspace: "ws_carry", project: row("prj_carry"), source: "mach_src", target: "mach_dst" }, false);
    assert.equal(listProjectsCalls, 1);
    assert.equal(cachedCheck?.hasProject, true);

    // `checkCarry(..., true)` (`force = true`) fuerza lectura fresca de `list_projects`.
    version = 2;
    const forcedCheck = await checkCarry({ workspace: "ws_carry", project: row("prj_carry"), source: "mach_src", target: "mach_dst" }, true);
    assert.equal(listProjectsCalls, 2);
    assert.equal(forcedCheck?.hasProject, true);

    store.dispose();
  } finally {
    setMachineRoute(null);
    setEngineQueryClient(null);
    hook.deregister();
  }
});
