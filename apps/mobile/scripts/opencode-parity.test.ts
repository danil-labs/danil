/**
 * OpenCode como en la ventana: el modelo del chip y el consentimiento de los
 * modelos gratuitos (`src/lib/engine.ts`).
 *
 *   node --test apps/mobile/scripts/opencode-parity.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_COMMANDS } from "@danil/protocol";
import { subscribeFreeCatalog, changeFreeModels, consentText, consented, freeModelsOf, setProviderConsent, setSessionModel, surfacesOf, type TaskView, taskDefaults } from "../src/lib/engine.ts";
import { failureKey } from "../src/lib/failureNotice.ts";
import type { Host } from "../src/lib/hosts.ts";

function machine(answers: Record<string, unknown>) {
  const calls: { command: string; workspace: string | null; args?: object }[] = [];
  const host = {
    id: "mac",
    label: "Mac",
    power: () => "on",
    call: async (command: string, workspace: string | null, args?: object) => {
      calls.push({ command, workspace, args });
      const value = typeof answers[command] === "function" ? (answers[command] as (a?: object) => unknown)(args) : answers[command];
      return { value: value ?? null, cachedAt: null };
    },
  } as unknown as Host;
  return { host, calls };
}

const view = (session: Partial<TaskView["session"]>) => ({ session: { id: "t", provider: "opencode-zen", model: null, turns: [], ...session } }) as unknown as TaskView;

test("activar y desactivar los gratuitos manda `set_provider_consent` con el agente y dice lo que quedó guardado", async () => {
  const { host, calls } = machine({ set_provider_consent: (args?: object) => ({ consents: (args as { accepted: boolean }).accepted ? [{ provider: "opencode-zen", version: 2 }] : [] }) });
  assert.equal(await setProviderConsent(host, "w1", "opencode-zen", true), true);
  assert.equal(await setProviderConsent(host, "w1", "opencode-zen", false), false);
  assert.deepEqual(calls, [
    { command: "set_provider_consent", workspace: "w1", args: { provider: "opencode-zen", accepted: true } },
    { command: "set_provider_consent", workspace: "w1", args: { provider: "opencode-zen", accepted: false } },
  ]);
});

test("vale el sí de la versión de hoy: quien aceptó un texto anterior lo vuelve a ver", async () => {
  assert.equal(consented({ consents: [{ provider: "opencode-zen", version: 2 }] }, "opencode-zen", 2), true);
  assert.equal(consented({ consents: [{ provider: "opencode-zen", version: 1 }] }, "opencode-zen", 2), false);
  assert.equal(consented({}, "opencode-zen", 2), false);

  const free = { id: "opencode-zen:free", provider: "opencode-zen", label: "Modelos Free", catalogo: "gratuitos", usable: false, marca: "sin activar", porque: null };
  const paid = { id: "opencode-zen", provider: "opencode-zen", label: "OpenCode", catalogo: "de_pago", usable: true, marca: null, porque: null };
  const lines = [{ clave: "workspaces.consent.free_models.accept" }, { clave: "workspaces.consent.free_models.responsibility" }];
  const { host, calls } = machine({
    list_surfaces: [paid, free],
    consent_text: [lines, 2],
    list_workspaces: { active: "w1", workspaces: [{ id: "w1", name: "W", consents: [{ provider: "opencode-zen", version: 1 }] }] },
  });
  assert.deepEqual((await surfacesOf(host, "w1")).map((s) => s.id), ["opencode-zen", "opencode-zen:free"]);
  assert.deepEqual(await consentText(host, "w1"), { lines, version: 2 });
  const rows = await freeModelsOf(host, "w1");
  assert.deepEqual(rows, []);
  // En orden: primero el texto (la versión), luego el consentimiento guardado.
  assert.deepEqual(calls.map((c) => c.command), ["list_surfaces", "consent_text", "list_workspaces"]);
});

test("los rechazos de set_session_model y model_required tienen frase", () => {
  for (const key of [
    "chat.session_model.not_offered",
    "chat.session_model.effort_not_offered",
    "chat.session_model.catalog_unavailable",
    "chat.session_model.agent_changed",
    "cli.error.model_required",
  ]) {
    // `i18n.ts` trae `expo-localization`: se contrasta el texto, como en `failure-notice.test.ts`.
    const [spanish, english] = readFileSync(new URL("../src/lib/i18n.ts", import.meta.url), "utf8").split("const en");
    for (const block of [spanish, english]) assert.ok(block.includes(`  "${key}": "`), key);
  }
  assert.equal(failureKey({ detail: { what: { clave: "chat.session_model.not_offered" } } }), "chat.session_model.not_offered");
  assert.equal(failureKey({ message_key: "cli.error.model_required", detail: { free_models_accepted: false, account_connected: false } }), "cli.error.model_required");
});

const policy = { workspace_id: "w1", version: 3, providers: ["kilo", "vercel", "reflection"], lines: ["Terms"], acceptance_ref: "opaque-ref", enabled: true, accepted: true, terms: [{ label: "Kilo", url: "https://kilo.ai/terms" }] };
const surface = { id: "free", provider: "opencode-zen", catalogo: "gratuitos", usable: true };
function freeMachine(models: unknown[], extra: Record<string, unknown> = {}) {
  return machine({ list_workspaces: { free_model_policy: policy }, list_surfaces: [surface, surface], list_models: { models }, ...extra });
}
const LIVE_ROUTER_MODEL = "danil-free/reflection/beam-contributor";
test("v3 envía acceptance_ref por la máquina y refresca superficies y modelos", async () => {
  const { host, calls } = freeMachine([{ id: LIVE_ROUTER_MODEL, label: "Reflection: Beam 1.0 Contributor", gratis: true }], {
    set_provider_consent: { free_model_consent: { ...policy, policy_id: "policy", acceptance_id: "acceptance" } },
  });
  const row = (await freeModelsOf(host, "w1"))[0];
  assert.equal(row.modelId, LIVE_ROUTER_MODEL);
  assert.equal(row.label, "Reflection: Beam 1.0 Contributor");
  calls.length = 0;
  const refreshed: string[] = [];
  const unsubscribe = subscribeFreeCatalog((host, workspace) => refreshed.push(`${host}/${workspace}`));
  assert.equal((await changeFreeModels(host, "w1", row, true))[0].usable, true);
  unsubscribe();
  assert.deepEqual(refreshed, ["mac/w1"]);
  assert.deepEqual(calls.map((c) => c.command), ["list_workspaces", "set_provider_consent", "list_workspaces", "list_surfaces", "list_models"]);
  assert.deepEqual(calls[1], { command: "set_provider_consent", workspace: "w1", args: { provider: "opaque-ref", accepted: true } });
});
test("v3 rechaza política cambiada y copias que puedan autorizar", async () => {
  const { host } = freeMachine([{ id: LIVE_ROUTER_MODEL, gratis: true }]);
  const row = (await freeModelsOf(host, "w1"))[0];
  await assert.rejects(changeFreeModels(host, "w1", { ...row, policy: { ...policy, destination_host: "other-host" } }, true));
  const liveCall = host.call.bind(host);
  host.call = (async (...args: Parameters<Host["call"]>) => ({ ...await liveCall(...args), cachedAt: 10 })) as Host["call"];
  assert.deepEqual(await freeModelsOf(host, "w1"), []);
});

test("una política sin referencia todavía se ofrece y al aceptar usa la que ya publicó el motor", async () => {
  let published = false;
  const { host, calls } = freeMachine([{ id: LIVE_ROUTER_MODEL, gratis: true }], {
    list_workspaces: () => ({ active: "w1", free_model_policy: { ...policy, accepted: false, acceptance_ref: published ? "late-ref" : "" } }),
    set_provider_consent: { free_model_consent: { ...policy, policy_id: "policy", acceptance_id: "acceptance" } },
  });
  const shown = (await freeModelsOf(host, "w1"))[0];
  assert.ok(shown, "sin referencia el Router sigue ofrecido");
  assert.equal(shown.accepted, false);
  await assert.rejects(changeFreeModels(host, "w1", shown, true));
  published = true;
  await changeFreeModels(host, "w1", shown, true);
  const mutation = calls.find((call) => call.command === "set_provider_consent");
  assert.deepEqual(mutation?.args, { provider: "late-ref", accepted: true });
});
