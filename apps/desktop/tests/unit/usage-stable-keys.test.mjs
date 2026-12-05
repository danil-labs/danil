/**
 * F7 y F8: la franja de consumo pide `account_status` solo cuando cambian las tarjetas activas, no con cada
 * relectura idéntica de `list_accounts`; y resolver el contexto de arranque (`null` → contexto) no vacía lo leído.
 */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleFixture } from "../helpers/vite-fixture.mjs";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/eager-reads-fixture.ts");
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
let bundle;
before(async () => {
  const target = new EventTarget();
  Object.assign(target, { innerWidth: 1280, innerHeight: 800, setTimeout, clearTimeout, setInterval, clearInterval });
  Object.defineProperty(globalThis, "window", { value: target, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false }), configurable: true, writable: true });
  bundle = await bundleFixture(FIXTURE, { name: "usage" });
});
after(() => bundle?.dispose());

test("F7/F8: identical account lists and the boot context resolution do not repeat account reads", async () => {
  const { setMachineRoute, setDisplayWorkspaceContext, createRoot, createSignal, createUsage } = bundle.mod;
  const calls = { list_accounts: 0, account_limits: 0, account_status: 0 };
  setMachineRoute(async (command, args) => {
    calls[command] = (calls[command] ?? 0) + 1;
    if (command === "list_accounts") return { provider: args.provider, env_var: "", active: "acc-1", accounts: [{ id: "acc-1", label: "Cuenta 1", created_at: 1, email: null }] };
    if (command === "account_limits") return { mode: "read", windows: [], at: 1 };
    if (command === "account_status") return { email: "one@example.com" };
    throw new Error(`unexpected ${command}`);
  });
  setDisplayWorkspaceContext(null);
  const [reload, setReload] = createSignal(0);
  let usage;
  const dispose = createRoot((dispose) => {
    usage = createUsage({
      agents: () => [{ id: "claude", label: "Claude Code", limits: true }],
      agent: () => "claude",
      busy: () => false,
      reload,
      workspace: () => "w",
    });
    return dispose;
  });
  await settle();
  assert.deepEqual(calls, { list_accounts: 1, account_limits: 1, account_status: 1 });
  const rows = usage.accountsByAgent();

  for (let i = 1; i <= 5; i++) setReload(i);
  await settle();
  assert.equal(calls.list_accounts, 6);
  assert.equal(calls.account_status, 1, "F7: an identical list does not re-ask account_status");
  assert.equal(usage.accountsByAgent(), rows, "the same rows keep their identity");

  setDisplayWorkspaceContext("ctx_A");
  await settle();
  assert.equal(calls.account_limits, 1, "F8: the boot context resolution keeps the read usage");
  assert.equal(calls.account_status, 1);
  assert.ok(Object.keys(usage.reads()).length === 1, "reads are not emptied");
  assert.ok(Object.keys(usage.statuses()).length === 1, "statuses are not emptied");
  assert.equal(usage.accountsByAgent(), rows);

  setDisplayWorkspaceContext("ctx_B");
  await settle();
  assert.equal(calls.account_limits, 2, "a real context change reads again");
  assert.equal(calls.account_status, 2);
  dispose();
  setMachineRoute(null);
});
