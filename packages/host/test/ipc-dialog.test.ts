// Los diálogos de `@tauri-apps/plugin-dialog` en la web (`plugin:dialog|message` atendido por installIpc).
import assert from "node:assert/strict";
import test from "node:test";
import { installIpc } from "../src/ipc.ts";

type Internals = { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };

function setup(accept: boolean) {
  const calls: string[] = [];
  const handled: string[] = [];
  const target = {
    confirm: (t: string) => (calls.push(`confirm:${t}`), accept),
    alert: (t: string) => void calls.push(`alert:${t}`),
  };
  installIpc(target as never, { handle: async (c: string) => (handled.push(c), "transport") } as never);
  const invoke = (target as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__.invoke;
  return { calls, handled, invoke };
}

// Réplica de lo que arman confirm/ask/message del plugin (dist-js/index.js 2.8.4).
const msg = (message: string, buttons?: unknown) => ({ message, buttons });

test("confirm: aceptar da la etiqueta Ok, cancelar Cancel", async () => {
  const yes = setup(true);
  assert.equal((await yes.invoke("plugin:dialog|message", msg("¿Seguro?", "OkCancel"))) === "Ok", true);
  const no = setup(false);
  assert.equal((await no.invoke("plugin:dialog|message", msg("¿Seguro?", "OkCancel"))) === "Ok", false);
  assert.deepEqual(yes.calls, ["confirm:¿Seguro?"]);
  assert.deepEqual(yes.handled, []);
});

test("confirm con etiquetas propias compara con la etiqueta de aceptar", async () => {
  const yes = setup(true);
  assert.equal(await yes.invoke("plugin:dialog|message", msg("x", { OkCancelCustom: ["Desconectar", "No"] })), "Desconectar");
  const no = setup(false);
  assert.equal(await no.invoke("plugin:dialog|message", msg("x", { OkCancelCustom: ["Desconectar", "No"] })), "No");
});

test("ask: YesNo da Yes o No", async () => {
  assert.equal(await setup(true).invoke("plugin:dialog|message", msg("x", "YesNo")), "Yes");
  assert.equal(await setup(false).invoke("plugin:dialog|message", msg("x", "YesNo")), "No");
});

test("message: solo avisa y responde Ok (o la etiqueta propia)", async () => {
  const a = setup(false);
  assert.equal(await a.invoke("plugin:dialog|message", msg("Listo")), "Ok");
  assert.deepEqual(a.calls, ["alert:Listo"]);
  assert.equal(await setup(false).invoke("plugin:dialog|message", msg("Listo", "Ok")), "Ok");
  assert.equal(await setup(false).invoke("plugin:dialog|message", msg("Listo", { OkCustom: "Entendido" })), "Entendido");
});

test("open y save siguen al transporte", async () => {
  const t = setup(true);
  await t.invoke("plugin:dialog|open", {});
  await t.invoke("plugin:dialog|save", {});
  assert.deepEqual(t.handled, ["plugin:dialog|open", "plugin:dialog|save"]);
});
