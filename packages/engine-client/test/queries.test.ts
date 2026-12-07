import assert from "node:assert/strict";
import test from "node:test";
import {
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
