import assert from "node:assert/strict";
import test from "node:test";
import { acceptedFreeModelPolicy, freeModelPolicy, sameFreeModelPolicy, type FreeModelConsent, type FreeModelPolicy } from "../../src/lib/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../src/lib/free-model-policy-load.ts";
import { isDanilSessionMcpServer, managedMcpBadgeKey } from "../../../../packages/features/settings/src/model/mcp-session.ts";

{
const policy = (changes: Partial<FreeModelPolicy> = {}): FreeModelPolicy => ({
  workspace_id: "workspace-a",
  version: 3,
  providers: ["kilo", "vercel", "reflection"],
  lines: [{ clave: "consent.free_model_router" }],
  acceptance_ref: "opaque-policy-reference",
  enabled: true,
  terms: [{ label: "Reflection", url: "https://reflection.ai/terms" }],
  accepted: false,
  ...changes,
});

const consent = (changes: Partial<FreeModelConsent> = {}): FreeModelConsent => ({
  workspace_id: "workspace-a",
  version: 3,
  providers: ["kilo", "vercel", "reflection"],
  policy_id: "policy-v2",
  acceptance_id: "acceptance-a",
  ...changes,
});

test("el modal solo recibe una política habilitada del workspace activo y versión vigente", () => {
  const current = policy();
  assert.equal(freeModelPolicy({ active: "workspace-a", free_model_policy: current }), current);
  for (const changes of [
    { workspace_id: "workspace-b" },
    { version: 1 }, { version: 2 },
    { version: 4 },
    { enabled: false },
    { acceptance_ref: "" },
    { lines: [] },
  ]) {
    assert.equal(freeModelPolicy({ active: "workspace-a", free_model_policy: policy(changes) }), null);
  }
});

test("agregar, quitar o duplicar proveedores requiere otra política", () => {
  for (const providers of [
    [],
    ["kilo", "vercel"],
    ["kilo", "vercel", "reflection", "nvidia"],
    ["kilo", "vercel", "paid-provider"],
    ["kilo", "kilo", "reflection"],
  ]) {
    assert.equal(freeModelPolicy({ active: "workspace-a", free_model_policy: policy({ providers }) }), null);
    assert.equal(acceptedFreeModelPolicy(policy(), consent({ providers })), false);
    assert.equal(sameFreeModelPolicy(policy(), policy({ providers })), false);
  }
});

test("el consentimiento ausente, v1 o de otro workspace no autoriza", () => {
  assert.equal(acceptedFreeModelPolicy(policy()), false);
  assert.equal(acceptedFreeModelPolicy(policy(), consent()), true);
  for (const changes of [{ version: 1 }, { version: 2 }, { version: 4 }, { workspace_id: "workspace-b" }]) {
    assert.equal(acceptedFreeModelPolicy(policy(), consent(changes)), false);
  }
});

test("un modal pendiente detecta cambio de workspace o versión y ausencia de política", () => {
  assert.equal(sameFreeModelPolicy(policy(), null), false);
  assert.equal(sameFreeModelPolicy(policy(), policy({ workspace_id: "workspace-b" })), false);
  assert.equal(sameFreeModelPolicy(policy(), policy({ version: 4 })), false);
  assert.equal(sameFreeModelPolicy(policy(), policy()), true);
});
}

// Merged from free-model-policy-load.test.ts
{
const policy = (changes: Partial<FreeModelPolicy> = {}): FreeModelPolicy => ({
  workspace_id: "workspace-a", version: 3, providers: ["kilo", "vercel", "reflection"],
  lines: [{ clave: "consent.free_model_router" }], acceptance_ref: "opaque-reference",
  enabled: true, accepted: false, terms: [], ...changes,
});

type Call = { command: string; options?: { headers?: HeadersInit } };

async function withIpc(
  answer: (call: Call) => unknown,
  run: (calls: Call[]) => Promise<void>,
) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls: Call[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    __TAURI_INTERNALS__: { invoke: async (command: string, _args: unknown, options: Call["options"]) => {
      const call = { command, options };
      calls.push(call);
      return answer(call);
    } },
  } });
  try { await run(calls); }
  finally {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("el loader relee en el workspace y máquina capturados y descarta la política fusionada", async () => {
  await withIpc(({ command, options }) => {
    if (command === "machine_list") return [{ id: "machine-a", active: true }];
    if (!options) return { active: "workspace-a", free_model_policy: policy({ acceptance_ref: "merged-reference" }) };
    return { active: "workspace-a", free_model_policy: policy() };
  }, async (calls) => {
    assert.deepEqual(await loadFreeModelPolicy(), policy({ destination_machine: "machine-a" }));
    assert.deepEqual(calls, [
      { command: "workspaces_startup", options: undefined },
      { command: "machine_list", options: undefined },
      { command: "workspaces_startup", options: { headers: {
        "x-terminus-workspace": "workspace-a", "x-terminus-machine": "machine-a",
      } } },
    ]);
  });
});

}

// Merged from danil-in-app-mcp-tools.test.ts
{
test("built-in Danil in-app MCP server is distinguished from Harness-governed servers", () => {
  const builtIn = {
    name: "danil",
    detalle: "https://edge.danil.ai/v1/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(builtIn), true);
  assert.equal(managedMcpBadgeKey(builtIn), "settings.tools.danil_session");

  const apiHostBuiltIn = {
    name: "danil",
    detalle: "https://api.danil.ai/v1/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(apiHostBuiltIn), true);
  assert.equal(managedMcpBadgeKey(apiHostBuiltIn), "settings.tools.danil_session");

  const harnessOther = {
    name: "jira",
    detalle: "https://mcp.atlassian.com/v1/sse",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessOther), false);
  assert.equal(managedMcpBadgeKey(harnessOther), "settings.tools.harness");

  const harnessNamedDanil = {
    name: "danil",
    detalle: "https://corp.internal/mcp",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessNamedDanil), false);
  assert.equal(managedMcpBadgeKey(harnessNamedDanil), "settings.tools.harness");

  const manualDanil = {
    name: "danil",
    detalle: "https://edge.danil.ai/v1/mcp (Danil session)",
    managed: false,
  };
  assert.equal(isDanilSessionMcpServer(manualDanil), false);
  assert.equal(managedMcpBadgeKey(manualDanil), "settings.tools.harness");

  const connectorsBuiltIn = {
    name: "danil-connectors",
    detalle: "https://edge.danil.ai/v1/credentials/relay/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(connectorsBuiltIn), true);
  assert.equal(managedMcpBadgeKey(connectorsBuiltIn), "settings.tools.danil_session");

  const harnessNamedConnectors = {
    name: "danil-connectors",
    detalle: "https://corp.internal/relay/mcp",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessNamedConnectors), false);
  assert.equal(managedMcpBadgeKey(harnessNamedConnectors), "settings.tools.harness");
});
}
