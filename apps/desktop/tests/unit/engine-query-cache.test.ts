import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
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
import {
  createProjectsStore as projectsStore,
  type ProjectsScope,
} from "../../../../packages/features/projects/src/queries/store.ts";
import type { Project } from "../../src/lib/model.ts";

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
          const machine = options?.headers?.["x-terminus-machine"] ?? "local";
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

test("query-client window listeners invalidate agents, projects and liveTurns on reconnect/profile/machine events", async () => {
  const target = new EventTarget();
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = target;
  try {
    const mod = await import("../../../../packages/shell/src/app/query-client.ts?window_events_test=1");
    const client = mod.queryClient;
    let agentReads = 0;
    let projectReads = 0;
    let turnReads = 0;
    const seedAll = async () => {
      await fetchEngineQuery(client, {
        queryKey: engineQueryKeys.agents("mach_w", "prj_w"),
        queryFn: async () => ({ v: ++agentReads }),
        staleTime: ENGINE_STALE_MS.agents,
      });
      await fetchEngineQuery(client, {
        queryKey: engineQueryKeys.projects("mach_w", "ws_w"),
        queryFn: async () => [{ id: `p-${++projectReads}` }],
        staleTime: ENGINE_STALE_MS.projects,
      });
      await fetchEngineQuery(client, {
        queryKey: engineQueryKeys.liveTurns("mach_w"),
        queryFn: async () => [{ id: `t-${++turnReads}` }],
        staleTime: ENGINE_STALE_MS.liveTurns,
      });
    };

    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [1, 1, 1]);

    // `harness:profiles` invalida solo `agents`.
    target.dispatchEvent(new Event("harness:profiles"));
    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [2, 1, 1]);

    // `harness:workspace-relisted` invalida `agents` y `projects`, manteniendo `liveTurns`.
    target.dispatchEvent(new Event("harness:workspace-relisted"));
    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [3, 2, 1]);

    // `harness:service-gap` invalida los 3 dominios tras un hueco del stream.
    target.dispatchEvent(new Event("harness:service-gap"));
    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [4, 3, 2]);

    // `harness:machines` invalida los 3 dominios al cambiar/conectar máquinas.
    target.dispatchEvent(new Event("harness:machines"));
    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [5, 4, 3]);

    // `harness:machine-slices` invalida selectivamente `projects` y `liveTurns` sin invalidar `agents`.
    target.dispatchEvent(new CustomEvent("harness:machine-slices", { detail: { changes: ["projects", "sessions"] } }));
    await seedAll();
    assert.deepEqual([agentReads, projectReads, turnReads], [5, 5, 4]);
  } finally {
    setEngineQueryClient(null);
    if (hadWindow) (globalThis as { window?: unknown }).window = prevWindow;
    else delete (globalThis as { window?: unknown }).window;
  }
});
