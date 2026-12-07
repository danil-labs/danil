import assert from "node:assert/strict";
import test from "node:test";
import { forget, MAX_CACHED_HIDDEN, planEviction, sync, touch } from "../../../../packages/features/chat/src/model/threadLru.ts";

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
