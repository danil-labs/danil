import assert from "node:assert/strict";
import test from "node:test";
import { createBlockKeys } from "../../../../packages/features/chat/src/model/threadRows.ts";

test("el bloque vivo conserva su fila al guardarse", () => {
  const keys = createBlockKeys();
  const live = keys.assign(["t1:0", null]);
  const closed = keys.assign(["t1:0", "t2:0"]);
  assert.equal(closed[1], live[1]);
  assert.deepEqual(keys.assign(["t1:0", "t2:0", "t3:0"]), [...closed, "t3:0"]);
});

test("otra conversación empieza sin herencias", () => {
  const keys = createBlockKeys();
  keys.assign([null]);
  keys.reset();
  assert.deepEqual(keys.assign(["t9:0"]), ["t9:0"]);
});
