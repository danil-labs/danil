/**
 * F5: las credenciales de la cuenta no se leen al cambiar de workspace si Configuración nunca se abrió. Si ya se
 * leyeron, la vista queda vieja (cargando) y solo se relee al momento si hay alguien en pantalla mirándola.
 */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleFixture } from "../helpers/vite-fixture.mjs";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/eager-reads-fixture.ts");
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
let bundle;
before(async () => {
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true, writable: true });
  bundle = await bundleFixture(FIXTURE, { name: "credentials-store" });
});
after(() => bundle?.dispose());

test("F5: harness:workspace reads nothing until Settings reads the credentials, then only for whoever is watching", async () => {
  const { setMachineRoute, reloadCredentials, credentialsView, createRoot, createEffect } = bundle.mod;
  const calls = [];
  let release = null;
  setMachineRoute(async (command) => {
    calls.push(command);
    if (command === "list_workspaces") return { workspaces: [{ id: "w1", name: "W" }], active: "w1" };
    if (command === "account_credentials_list") {
      if (release === "hold") await new Promise((resolve) => { release = resolve; });
      return { credentials: [], recipients: [] };
    }
    throw new Error(`unexpected ${command}`);
  });
  const move = () => window.dispatchEvent(new Event("harness:workspace"));

  for (let i = 0; i < 5; i++) move();
  await settle();
  assert.deepEqual(calls, [], "Settings never opened: a workspace change reads nothing");

  await reloadCredentials(false);
  assert.deepEqual(calls, ["list_workspaces", "account_credentials_list"]);
  assert.equal(credentialsView().kind, "ready");

  move();
  await settle();
  assert.equal(calls.length, 2, "nobody watching: no read now");
  assert.equal(credentialsView().kind, "loading", "the previous workspace's credentials are not shown on the next open");

  await reloadCredentials(false);
  assert.equal(calls.length, 4, "the next open reads the stale view");

  const stop = createRoot((dispose) => {
    createEffect(() => credentialsView());
    return dispose;
  });
  move();
  await settle();
  assert.equal(calls.length, 6, "Settings on screen: the move rereads at once");

  release = "hold";
  const reading = reloadCredentials();
  await settle();
  move();
  release();
  await reading;
  await settle();
  assert.equal(calls.length, 10, "a move during a read rereads once that read lands");
  assert.equal(credentialsView().kind, "ready");

  stop();
  move();
  await settle();
  assert.equal(calls.length, 10, "Settings closed again: nothing");
  setMachineRoute(null);
});
