import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";

const target = new EventTarget();
globalThis.window = target as unknown as Window & typeof globalThis;
const { createMachineRetry } = await import("../../../../packages/session/src/machineRetry.ts");

const OFF = { code: "machine_off", detail: "machine_off" };
const back = () => target.dispatchEvent(new Event("harness:service-resync"));
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a list a sleeping machine did not answer asks to wake it once and is read again when it is back", async () => {
  let awake = false;
  let reads = 0;
  let actions = 0;
  const count = () => { actions++; };
  target.addEventListener("harness:machine-action", count);
  const retry = createMachineRetry(async () => { reads++; if (!awake) retry.missed(OFF); });
  await retry.run();
  back();
  await settle();
  assert.deepEqual([reads, actions], [2, 1], "still asleep: read again, never asked to wake twice");
  awake = true;
  back();
  await settle();
  back();
  await settle();
  assert.equal(reads, 3, "once answered, later notices do not read again");
  retry.stop();
  target.removeEventListener("harness:machine-action", count);
});

test("a machine that comes back while the failed read was still on its way is read again", async () => {
  let reads = 0;
  const retry = createMachineRetry(async () => {
    if (++reads > 1) return;
    back();
    await settle();
    retry.missed(OFF);
  });
  await retry.run();
  assert.equal(reads, 2);
  retry.stop();
});

test("a failure that is not a sleeping machine, or a closed list, is not read again", async () => {
  let reads = 0;
  const refused = createMachineRetry(async () => { reads++; refused.missed({ what: { clave: "providers.error.not_connected" }, detail: "" }); });
  await refused.run();
  back();
  await settle();
  assert.equal(reads, 1);
  refused.stop();
  const closed = createMachineRetry(async () => { reads++; closed.missed(OFF); });
  await closed.run();
  closed.stop();
  back();
  await settle();
  assert.equal(reads, 2);
});
