import assert from "node:assert/strict";
import test from "node:test";
import { forget, MAX_CACHED_HIDDEN, planEviction, sync, touch } from "../../../../packages/features/chat/src/model/threadLru.ts";
import { rowsWeight } from "../../../../packages/features/chat/src/model/threadWeight.ts";

test("the default capacity mirrors the tab LRU", () => {
  assert.equal(MAX_CACHED_HIDDEN, 8);
});

test("touch keeps the oldest first and moves a re-accessed id to the newest end", () => {
  let order = touch(touch(touch([], "t1"), "t2"), "t3");
  assert.deepEqual(order, ["t1", "t2", "t3"]);
  order = touch(order, "t1");
  assert.deepEqual(order, ["t2", "t3", "t1"]);
  assert.equal(touch(order, "t1"), order, "touching the newest returns the same order");
});

test("eviction releases the oldest unprotected ids beyond the capacity", () => {
  const order = ["t1", "t2", "t3", "t4", "t5"];
  assert.deepEqual(planEviction({ order, protectedIds: new Set(), capacity: 3 }), ["t1", "t2"]);
  assert.deepEqual(planEviction({ order, protectedIds: new Set(), capacity: 5 }), []);
  assert.deepEqual(planEviction({ order, protectedIds: new Set(), capacity: 0 }), order);
});

test("a re-accessed thread survives and the next oldest leaves", () => {
  const order = touch(["t1", "t2", "t3"], "t1");
  assert.deepEqual(planEviction({ order, protectedIds: new Set(), capacity: 2 }), ["t2"]);
});

test("protected ids never leave and do not use a slot", () => {
  const order = ["p1", "t1", "p2", "t2", "t3"];
  const protectedIds = new Set(["p1", "p2"]);
  assert.deepEqual(planEviction({ order, protectedIds, capacity: 2 }), ["t1"]);
});

test("many protected ids overshoot softly and drain once they stop being protected", () => {
  const order = ["p1", "p2", "p3", "t1"];
  assert.deepEqual(planEviction({ order, protectedIds: new Set(["p1", "p2", "p3"]), capacity: 1 }), []);
  assert.deepEqual(planEviction({ order, protectedIds: new Set(["p3"]), capacity: 1 }), ["p1", "p2"]);
});

test("sync drops ids that no longer exist and adds unseen ones as the newest", () => {
  const order = ["t1", "t2", "t3"];
  assert.deepEqual(sync(order, ["t3", "t1", "t9"]), ["t1", "t3", "t9"]);
  assert.equal(sync(order, ["t1", "t2", "t3"]), order);
});

test("forget removes released ids and keeps the same order when none is there", () => {
  const order = ["t1", "t2", "t3"];
  assert.deepEqual(forget(order, ["t2"]), ["t1", "t3"]);
  assert.equal(forget(order, ["x"]), order);
});

const budgetOf = (weights: Record<string, number>, limit: number) => ({ limit, weightOf: (id: string) => weights[id] ?? 0 });

test("the weight releases the oldest even with free slots", () => {
  const order = ["t1", "t2", "t3"], protectedIds = new Set<string>();
  const budget = budgetOf({ t1: 40, t2: 40, t3: 40 }, 100);
  assert.deepEqual(planEviction({ order, protectedIds, capacity: 8, budget }), ["t1"]);
  assert.deepEqual(planEviction({ order, protectedIds, capacity: 8, budget: budgetOf({ t1: 20, t2: 40, t3: 40 }, 100) }), []);
});

test("an old light thread leaves before a newer heavy one", () => {
  const budget = budgetOf({ t1: 1, t2: 90, t3: 20 }, 100);
  assert.deepEqual(planEviction({ order: ["t1", "t2", "t3"], protectedIds: new Set(), capacity: 8, budget }), ["t1", "t2"]);
});

test("the newest hidden thread stays however heavy, and protected ones do not weigh", () => {
  const budget = budgetOf({ p1: 900, t1: 1, t2: 500 }, 100);
  assert.deepEqual(planEviction({ order: ["t1", "t2"], protectedIds: new Set(), capacity: 8, budget }), ["t1"]);
  assert.deepEqual(planEviction({ order: ["p1", "t1"], protectedIds: new Set(["p1"]), capacity: 8, budget }), []);
  assert.deepEqual(planEviction({ order: ["t2"], protectedIds: new Set(), capacity: 0, budget }), ["t2"], "the capacity still rules");
});

test("the weight of a row counts nested text and is measured once", () => {
  const output = "x".repeat(5000);
  const row = { role: "agent", text: "hi", paso: { salida: [output] } };
  const weight = rowsWeight([row]);
  assert.ok(weight >= 5000 && weight < 5200, String(weight));
  assert.equal(rowsWeight([row, row]), weight * 2);
  row.text = output;
  assert.equal(rowsWeight([row]), weight, "a row is replaced, never mutated");
  assert.equal(rowsWeight([{ text: null, at: 3, ok: true }]) > 0, true);
});
