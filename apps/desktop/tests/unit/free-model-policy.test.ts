import assert from "node:assert/strict";
import test from "node:test";
import { acceptedFreeModelPolicy, freeModelPolicy, sameFreeModelPolicy, type FreeModelConsent, type FreeModelPolicy } from "../../src/lib/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../src/lib/free-model-policy-load.ts";
import { confirmWorkspaceSelection } from "../../../../packages/session/src/workspace-context.ts";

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
        "x-danil-workspace": "workspace-a", "x-danil-machine": "machine-a",
      } } },
    ]);
  });
});

test("el loader evita un workspaces_startup sin destino cuando ya hay workspace confirmado", async () => {
  confirmWorkspaceSelection("workspace-a", null);
  try {
    await withIpc(({ command }) => {
      if (command === "machine_list") return [{ id: "machine-a", active: true }];
      return { active: "workspace-a", free_model_policy: policy() };
    }, async (calls) => {
      assert.deepEqual(await loadFreeModelPolicy(), policy({ destination_machine: "machine-a" }));
      assert.deepEqual(calls, [
        { command: "machine_list", options: undefined },
        { command: "workspaces_startup", options: { headers: {
          "x-danil-workspace": "workspace-a", "x-danil-machine": "machine-a",
        } } },
      ]);
    });
  } finally {
    confirmWorkspaceSelection(null, null);
  }
});

}
