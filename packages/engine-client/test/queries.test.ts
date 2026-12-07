import assert from "node:assert/strict";
import test from "node:test";
import {
  COMPOSER_ENGINE_DOMAINS,
  clearEngineQueries,
  createDanilQueryClient,
  DEFAULT_ENGINE_MACHINE,
  ENGINE_STALE_MS,
  engineQueryKeys,
  fetchEngineQuery,
  invalidateEngineDomain,
  setEngineQueryClient,
} from "../src/queries.ts";
import { agentsReadKey, sharedRead } from "../src/shared-read.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("fetchEngineQuery reuses cached value within staleTime and bypasses cache with fresh: true", async () => {
  const client = createDanilQueryClient();
  let calls = 0;
  const queryKey = engineQueryKeys.agents("m1", "prj_1", "ws_1");
  const read = async () => ({ agents: [{ name: `a-${++calls}` }] });

  const first = await fetchEngineQuery(client, { queryKey, queryFn: read, staleTime: ENGINE_STALE_MS.agents });
  const second = await fetchEngineQuery(client, { queryKey, queryFn: read, staleTime: ENGINE_STALE_MS.agents });
  assert.equal(calls, 1);
  assert.deepEqual(first, { agents: [{ name: "a-1" }] });
  assert.deepEqual(second, { agents: [{ name: "a-1" }] });

  const refreshed = await fetchEngineQuery(client, {
    queryKey,
    queryFn: read,
    staleTime: ENGINE_STALE_MS.agents,
    fresh: true,
  });
  assert.equal(calls, 2);
  assert.deepEqual(refreshed, { agents: [{ name: "a-2" }] });
});

test("fetchEngineQuery deduplicates concurrent in-flight reads and isolates returned copies via structuredClone", async () => {
  const client = createDanilQueryClient();
  const gate = deferred<{ items: { id: string }[] }>();
  let calls = 0;
  const queryKey = engineQueryKeys.projects("m1", "ws_1");

  const p1 = fetchEngineQuery(client, {
    queryKey,
    queryFn: () => {
      calls++;
      return gate.promise;
    },
    staleTime: ENGINE_STALE_MS.projects,
  });
  const p2 = fetchEngineQuery(client, {
    queryKey,
    queryFn: () => {
      calls++;
      return gate.promise;
    },
    staleTime: ENGINE_STALE_MS.projects,
    fresh: true,
  });

  assert.equal(calls, 1);
  gate.resolve({ items: [{ id: "p1" }] });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1, { items: [{ id: "p1" }] });
  assert.deepEqual(r2, { items: [{ id: "p1" }] });

  // Mutar la copia de un caller nunca corrompe la copia del otro ni el caché.
  r1.items.push({ id: "mutated" });
  r1.items[0].id = "corrupted";
  assert.deepEqual(r2, { items: [{ id: "p1" }] });
  const r3 = await fetchEngineQuery(client, {
    queryKey,
    queryFn: async () => {
      calls++;
      return { items: [] };
    },
    staleTime: ENGINE_STALE_MS.projects,
  });
  assert.equal(calls, 1);
  assert.deepEqual(r3, { items: [{ id: "p1" }] });
});

test("engineQueryKeys isolates reads strictly by machineId, workspaceId and projectId", async () => {
  const client = createDanilQueryClient();
  const seen: string[] = [];

  const localA = await fetchEngineQuery(client, {
    queryKey: engineQueryKeys.projects(null, "ws_1"),
    queryFn: async () => {
      seen.push("local:ws_1");
      return ["local-1"];
    },
    staleTime: ENGINE_STALE_MS.projects,
  });
  const remoteA = await fetchEngineQuery(client, {
    queryKey: engineQueryKeys.projects("mach_2", "ws_1"),
    queryFn: async () => {
      seen.push("mach_2:ws_1");
      return ["remote-1"];
    },
    staleTime: ENGINE_STALE_MS.projects,
  });
  const localB = await fetchEngineQuery(client, {
    queryKey: engineQueryKeys.projects(undefined, "ws_2"),
    queryFn: async () => {
      seen.push("local:ws_2");
      return ["local-2"];
    },
    staleTime: ENGINE_STALE_MS.projects,
  });

  assert.deepEqual(engineQueryKeys.machine(null), ["engine", DEFAULT_ENGINE_MACHINE]);
  assert.deepEqual(localA, ["local-1"]);
  assert.deepEqual(remoteA, ["remote-1"]);
  assert.deepEqual(localB, ["local-2"]);
  assert.deepEqual(seen, ["local:ws_1", "mach_2:ws_1", "local:ws_2"]);
});

test("fetchEngineQuery never caches errors and retries cleanly on next call", async () => {
  const client = createDanilQueryClient();
  const queryKey = engineQueryKeys.liveTurns("m1");
  let attempts = 0;

  await assert.rejects(
    fetchEngineQuery(client, {
      queryKey,
      queryFn: async () => {
        attempts++;
        throw new Error("engine_down");
      },
      staleTime: ENGINE_STALE_MS.liveTurns,
    }),
    /engine_down/,
  );
  assert.equal(attempts, 1);

  const recovered = await fetchEngineQuery(client, {
    queryKey,
    queryFn: async () => {
      attempts++;
      return [{ session: "s1", workspace: "ws_1", started_at: 10 }];
    },
    staleTime: ENGINE_STALE_MS.liveTurns,
  });
  assert.equal(attempts, 2);
  assert.equal(recovered.length, 1);
});

test("invalidateEngineDomain invalidates scoped or cross-machine domains without disturbing other domains", async () => {
  const client = createDanilQueryClient();
  let m1Agents = 0;
  let m2Agents = 0;
  let m1Projects = 0;

  const readM1Agents = () =>
    fetchEngineQuery(client, {
      queryKey: engineQueryKeys.agents("m1", "p1"),
      queryFn: async () => ++m1Agents,
      staleTime: ENGINE_STALE_MS.agents,
    });
  const readM2Agents = () =>
    fetchEngineQuery(client, {
      queryKey: engineQueryKeys.agents("m2", "p1"),
      queryFn: async () => ++m2Agents,
      staleTime: ENGINE_STALE_MS.agents,
    });
  const readM1Projects = () =>
    fetchEngineQuery(client, {
      queryKey: engineQueryKeys.projects("m1", "ws_1"),
      queryFn: async () => ++m1Projects,
      staleTime: ENGINE_STALE_MS.projects,
    });

  assert.equal(await readM1Agents(), 1);
  assert.equal(await readM2Agents(), 1);
  assert.equal(await readM1Projects(), 1);

  // Invalidación acotada solo a m1/agents: m2/agents y m1/projects siguen vigentes.
  invalidateEngineDomain(client, "agents", { machineId: "m1" });
  assert.equal(await readM1Agents(), 2);
  assert.equal(await readM2Agents(), 1);
  assert.equal(await readM1Projects(), 1);

  // Invalidación global de dominio `agents` (sin machineId): invalida m1 y m2, pero no projects.
  invalidateEngineDomain(client, "agents");
  assert.equal(await readM1Agents(), 3);
  assert.equal(await readM2Agents(), 2);
  assert.equal(await readM1Projects(), 1);
});

test("clearEngineQueries clears one machine or all engine entries without touching platform queries", async () => {
  const client = createDanilQueryClient();
  let platformCalls = 0;
  let m1Calls = 0;
  let m2Calls = 0;

  await client.fetchQuery({
    queryKey: ["identity", "me", "sub_1"],
    staleTime: 60_000,
    queryFn: async () => ++platformCalls,
  });
  await fetchEngineQuery(client, {
    queryKey: engineQueryKeys.projects("m1", "ws_1"),
    staleTime: ENGINE_STALE_MS.projects,
    queryFn: async () => ++m1Calls,
  });
  await fetchEngineQuery(client, {
    queryKey: engineQueryKeys.projects("m2", "ws_1"),
    staleTime: ENGINE_STALE_MS.projects,
    queryFn: async () => ++m2Calls,
  });

  clearEngineQueries(client, "m1");
  assert.equal(
    await fetchEngineQuery(client, {
      queryKey: engineQueryKeys.projects("m1", "ws_1"),
      staleTime: ENGINE_STALE_MS.projects,
      queryFn: async () => ++m1Calls,
    }),
    2,
  );
  assert.equal(
    await fetchEngineQuery(client, {
      queryKey: engineQueryKeys.projects("m2", "ws_1"),
      staleTime: ENGINE_STALE_MS.projects,
      queryFn: async () => ++m2Calls,
    }),
    1,
  );

  clearEngineQueries(client);
  assert.equal(
    await fetchEngineQuery(client, {
      queryKey: engineQueryKeys.projects("m2", "ws_1"),
      staleTime: ENGINE_STALE_MS.projects,
      queryFn: async () => ++m2Calls,
    }),
    2,
  );
  // La caché de plataforma permanece intacta.
  assert.equal(
    await client.fetchQuery({
      queryKey: ["identity", "me", "sub_1"],
      staleTime: 60_000,
      queryFn: async () => ++platformCalls,
    }),
    1,
  );
});

test("sharedRead with agentsReadKey delegates to the shared engine QueryClient cache", async () => {
  const client = createDanilQueryClient();
  setEngineQueryClient(client);
  try {
    let calls = 0;
    const fromShared = await sharedRead(agentsReadKey("prj_shared", "m9"), async () => ({
      agents: [{ name: `agent-${++calls}` }],
    }));
    const fromQuery = await fetchEngineQuery(client, {
      queryKey: engineQueryKeys.agents("m9", "prj_shared"),
      staleTime: ENGINE_STALE_MS.agents,
      queryFn: async () => ({ agents: [{ name: `agent-${++calls}` }] }),
    });
    assert.equal(calls, 1);
    assert.deepEqual(fromShared, { agents: [{ name: "agent-1" }] });
    assert.deepEqual(fromQuery, { agents: [{ name: "agent-1" }] });
  } finally {
    setEngineQueryClient(null);
  }
});

test("composer engine domains isolate keys by machine, workspace and provider with 60s staleTime", async () => {
  for (const domain of COMPOSER_ENGINE_DOMAINS) {
    assert.equal(ENGINE_STALE_MS[domain], 60_000);
  }
  assert.deepEqual(engineQueryKeys.providers(null, "ws_1"), ["engine", DEFAULT_ENGINE_MACHINE, "providers", "ws_1"]);
  assert.deepEqual(engineQueryKeys.surfaces("m1", null), ["engine", "m1", "surfaces", ""]);
  assert.deepEqual(engineQueryKeys.models("m1", "ws_1", "claude"), ["engine", "m1", "models", "ws_1", "claude"]);
  assert.deepEqual(engineQueryKeys.permissionModes("m1", "ws_1", "codex"), ["engine", "m1", "permissionModes", "ws_1", "codex"]);
  assert.deepEqual(engineQueryKeys.slashMenu(undefined, "ws_2", "claude"), ["engine", DEFAULT_ENGINE_MACHINE, "slashMenu", "ws_2", "claude"]);

  const client = createDanilQueryClient();
  const seen: string[] = [];
  const read = (label: string, queryKey: ReturnType<typeof engineQueryKeys.models>) =>
    fetchEngineQuery(client, {
      queryKey,
      staleTime: ENGINE_STALE_MS.models,
      queryFn: async () => {
        seen.push(label);
        return label;
      },
    });

  assert.equal(await read("m1:w1:claude", engineQueryKeys.models("m1", "w1", "claude")), "m1:w1:claude");
  assert.equal(await read("m1:w1:codex", engineQueryKeys.models("m1", "w1", "codex")), "m1:w1:codex");
  assert.equal(await read("m1:w2:claude", engineQueryKeys.models("m1", "w2", "claude")), "m1:w2:claude");
  assert.equal(await read("m2:w1:claude", engineQueryKeys.models("m2", "w1", "claude")), "m2:w1:claude");
  // Relecturas calientes no vuelven a ejecutar queryFn.
  assert.equal(await read("again", engineQueryKeys.models("m1", "w1", "claude")), "m1:w1:claude");
  assert.deepEqual(seen, ["m1:w1:claude", "m1:w1:codex", "m1:w2:claude", "m2:w1:claude"]);
});

test("invalidateEngineDomain scopes provider and workspace invalidations precisely for composer domains", async () => {
  const client = createDanilQueryClient();
  const counts = {
    m1w1Claude: 0,
    m1w1Codex: 0,
    m1w2Claude: 0,
    m2w1Claude: 0,
    m1w1SlashClaude: 0,
    m1w1PermClaude: 0,
    m1w1Surfaces: 0,
    m1w2Surfaces: 0,
  };
  const readAll = async () => ({
    m1w1Claude: await fetchEngineQuery(client, { queryKey: engineQueryKeys.models("m1", "w1", "claude"), staleTime: ENGINE_STALE_MS.models, queryFn: async () => ++counts.m1w1Claude }),
    m1w1Codex: await fetchEngineQuery(client, { queryKey: engineQueryKeys.models("m1", "w1", "codex"), staleTime: ENGINE_STALE_MS.models, queryFn: async () => ++counts.m1w1Codex }),
    m1w2Claude: await fetchEngineQuery(client, { queryKey: engineQueryKeys.models("m1", "w2", "claude"), staleTime: ENGINE_STALE_MS.models, queryFn: async () => ++counts.m1w2Claude }),
    m2w1Claude: await fetchEngineQuery(client, { queryKey: engineQueryKeys.models("m2", "w1", "claude"), staleTime: ENGINE_STALE_MS.models, queryFn: async () => ++counts.m2w1Claude }),
    m1w1SlashClaude: await fetchEngineQuery(client, { queryKey: engineQueryKeys.slashMenu("m1", "w1", "claude"), staleTime: ENGINE_STALE_MS.slashMenu, queryFn: async () => ++counts.m1w1SlashClaude }),
    m1w1PermClaude: await fetchEngineQuery(client, { queryKey: engineQueryKeys.permissionModes("m1", "w1", "claude"), staleTime: ENGINE_STALE_MS.permissionModes, queryFn: async () => ++counts.m1w1PermClaude }),
    m1w1Surfaces: await fetchEngineQuery(client, { queryKey: engineQueryKeys.surfaces("m1", "w1"), staleTime: ENGINE_STALE_MS.surfaces, queryFn: async () => ++counts.m1w1Surfaces }),
    m1w2Surfaces: await fetchEngineQuery(client, { queryKey: engineQueryKeys.surfaces("m1", "w2"), staleTime: ENGINE_STALE_MS.surfaces, queryFn: async () => ++counts.m1w2Surfaces }),
  });

  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 1, m1w1Codex: 1, m1w2Claude: 1, m2w1Claude: 1, m1w1SlashClaude: 1, m1w1PermClaude: 1, m1w1Surfaces: 1, m1w2Surfaces: 1 });

  // Invalidación exacta por (machineId, workspaceId, provider).
  invalidateEngineDomain(client, "models", { machineId: "m1", workspaceId: "w1", provider: "claude" });
  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 2, m1w1Codex: 1, m1w2Claude: 1, m2w1Claude: 1, m1w1SlashClaude: 1, m1w1PermClaude: 1, m1w1Surfaces: 1, m1w2Surfaces: 1 });

  // Invalidación por (machineId, provider) sin workspace: alcanza w1 y w2 en m1, no m2 ni codex.
  invalidateEngineDomain(client, "models", { machineId: "m1", provider: "claude" });
  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 3, m1w1Codex: 1, m1w2Claude: 2, m2w1Claude: 1, m1w1SlashClaude: 1, m1w1PermClaude: 1, m1w1Surfaces: 1, m1w2Surfaces: 1 });

  // Invalidación por provider en todas las máquinas (sin machineId ni workspaceId).
  invalidateEngineDomain(client, "models", { provider: "claude" });
  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 4, m1w1Codex: 1, m1w2Claude: 3, m2w1Claude: 2, m1w1SlashClaude: 1, m1w1PermClaude: 1, m1w1Surfaces: 1, m1w2Surfaces: 1 });

  // Invalidación por (machineId, workspaceId) sin provider: alcanza claude y codex de (m1, w1).
  invalidateEngineDomain(client, "models", { machineId: "m1", workspaceId: "w1" });
  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 5, m1w1Codex: 2, m1w2Claude: 3, m2w1Claude: 2, m1w1SlashClaude: 1, m1w1PermClaude: 1, m1w1Surfaces: 1, m1w2Surfaces: 1 });

  // Invalidación de surfaces por (machineId, workspaceId) y slashMenu/permissionModes por provider.
  invalidateEngineDomain(client, "surfaces", { machineId: "m1", workspaceId: "w1" });
  invalidateEngineDomain(client, "slashMenu", { provider: "claude" });
  invalidateEngineDomain(client, "permissionModes", { machineId: "m1", workspaceId: "w1", provider: "claude" });
  await readAll();
  assert.deepEqual(counts, { m1w1Claude: 5, m1w1Codex: 2, m1w2Claude: 3, m2w1Claude: 2, m1w1SlashClaude: 2, m1w1PermClaude: 2, m1w1Surfaces: 2, m1w2Surfaces: 1 });
});
