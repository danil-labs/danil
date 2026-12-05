import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleFixture } from "../helpers/vite-fixture.mjs";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/refetch-machines-fixture.ts");

test("one notice fanned out to several modules in the same turn reads machine_list once; a later turn reads again", async () => {
  const { mod, dispose } = await bundleFixture(FIXTURE, { name: "refetch-machines" });
  let reads = 0;
  mod.setMachineRoute(async (command) => {
    if (command !== "machine_list") throw new Error(`unexpected ${command}`);
    reads++;
    return [{ id: `m${reads}`, local: false, active: false, on: true }];
  });
  try {
    const burst = [mod.refetchMachines(), mod.refetchMachines(), mod.refetchMachines(), mod.refetchMachines()];
    assert.equal(new Set(burst).size, 1, "the same turn shares one promise");
    await Promise.all(burst);
    assert.equal(reads, 1);
    assert.equal(mod.machines()[0]?.id, "m1");
    await mod.refetchMachines();
    assert.equal(reads, 2, "a later turn opens its own read");
    assert.equal(mod.machines()[0]?.id, "m2");
  } finally {
    mod.setMachineRoute(null);
    await dispose();
  }
});
