import assert from "node:assert/strict";
import test from "node:test";
import { coalesce } from "../../../../packages/features/chat/src/queries/resync-policy.ts";

function gate() {
  const opened: Array<() => void> = [];
  let runs = 0;
  const run = () => {
    runs++;
    return new Promise<void>((resolve) => opened.push(resolve));
  };
  return { run, runs: () => runs, finish: () => opened.shift()?.() };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a burst of service resyncs reads the material once, plus one trailing read", async () => {
  const g = gate();
  const reload = coalesce(g.run);
  const calls = Array.from({ length: 20 }, () => reload());
  assert.equal(g.runs(), 1, "one read in flight, the rest wait");
  g.finish();
  await settle();
  assert.equal(g.runs(), 2, "the requests that arrived during the read trigger exactly one more");
  g.finish();
  await Promise.all(calls);
  assert.equal(g.runs(), 2);
  const later = reload();
  assert.equal(g.runs(), 3, "once idle, the next request reads again");
  g.finish();
  await later;
});

test("without requests during the read there is no trailing read", async () => {
  const g = gate();
  const reload = coalesce(g.run);
  const first = reload();
  g.finish();
  await first;
  await settle();
  assert.equal(g.runs(), 1);
});

test("a failed read does not break the chain", async () => {
  let runs = 0;
  const reload = coalesce(async () => {
    runs++;
    throw new Error("list_sources failed");
  });
  await Promise.all([reload(), reload(), reload()]);
  assert.equal(runs, 2);
  await reload();
  assert.equal(runs, 3);
});
