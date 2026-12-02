import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { createCooldown, eventDrivenTurns, RETURN_COOLDOWN_MS, tabVisible } from "../../../../packages/features/chat/src/queries/resync-policy.ts";
import { createRosterRefreshKey, nextRound } from "../../../../packages/shell/src/shell/dock-refresh.ts";
import { createSentTracker } from "../../../../packages/shell/src/shell/plugin-frame-sent.ts";
import { watchRoster } from "../../../../packages/ui/src/lib/handlerRoster.ts";

test("resync: a connected remote machine with light_state_v1 means no 5 s polling (Web has no local machine)", () => {
  assert.equal(eventDrivenTurns([{ local: false, on: true, features: ["light_state_v1"] }]), true);
  assert.equal(eventDrivenTurns([{ local: true, features: ["light_state_v1"] }]), true);
  assert.equal(eventDrivenTurns([{ local: false, on: false, features: ["light_state_v1"] }]), false, "disconnected machine");
  assert.equal(eventDrivenTurns([{ local: false, on: true, features: [] }]), false);
  assert.equal(eventDrivenTurns([]), false);
});

test("resync: every relevant connected machine must have light_state_v1", () => {
  const LS = ["light_state_v1"];
  assert.equal(eventDrivenTurns([{ local: true, features: [] }, { local: false, on: true, features: LS }]), false, "Desk local without it + remote with it");
  assert.equal(eventDrivenTurns([{ on: true, features: LS }, { on: true, features: [] }]), false, "Web, two connected, one without");
  assert.equal(eventDrivenTurns([{ on: true, features: LS }, { local: false, on: false, features: [] }]), true, "a disconnected machine does not count");
});

test("resync: a hidden tab does not poll", () => {
  assert.equal(tabVisible({ visibilityState: "hidden" }), false);
  assert.equal(tabVisible({ visibilityState: "visible" }), true);
});

test("resync: five focus/visibilitychange events in 10 s coalesce into one cycle", () => {
  let now = 1_000_000;
  const allow = createCooldown(RETURN_COOLDOWN_MS, () => now);
  const runs = [0, 2_000, 4_000, 6_000, 10_000].filter((at) => { now = 1_000_000 + at; return allow(); });
  assert.equal(runs.length, 1);
  now += RETURN_COOLDOWN_MS;
  assert.equal(allow(), true, "after the cooldown it runs again");
});

test("dock: a hidden tab does not tick the roster clock", () => {
  assert.equal(nextRound(3, { visibilityState: "hidden" }), 3);
  assert.equal(nextRound(3, { visibilityState: "visible" }), 4);
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

test("dock: the 10 s clock re-reads only the active folder; switching folders and events behave", async () => {
  const [altas, setAltas] = createSignal(0);
  const [rondas, setRondas] = createSignal(0);
  const [active, setActive] = createSignal("A");
  const loads = { A: 0, B: 0 };
  const dispose = createRoot((dispose) => {
    for (const id of ["A", "B"] as const) {
      const key = createRosterRefreshKey(altas, rondas, () => active() === id);
      watchRoster(`e6-${id}`, async () => { loads[id]++; return []; }, key);
    }
    return dispose;
  });
  await flush();
  assert.deepEqual(loads, { A: 1, B: 1 }, "first read of each");
  for (let i = 0; i < 3; i++) { setRondas((n) => n + 1); await flush(); }
  assert.deepEqual(loads, { A: 4, B: 1 }, "3 ticks: active A reads, inactive B does not");
  setActive("B"); await flush();
  assert.equal(loads.A, 4, "A -> B: A does not reload (key does not go back to 0)");
  assert.equal(loads.B, 2, "B catches up the ticks it missed");
  setAltas((n) => n + 1); await flush();
  assert.deepEqual(loads, { A: 5, B: 3 }, "an event refreshes every folder");
  dispose();
});

type Step = "load" | "ready";
function run(steps: readonly Step[], ok: () => boolean = () => true) {
  const sent = createSentTracker();
  const posts: number[] = [];
  steps.forEach((step, i) => {
    if (step === "load") sent.onLoad(); else sent.onReady();
    sent.sendIfChanged("context", { type: "danil:context" }, () => { if (!ok()) return false; posts.push(i); return true; });
  });
  return posts.length;
}

test("PluginFrame: one send per iframe document whatever the order of load and ready", () => {
  assert.equal(run(["load", "ready"]), 1);
  assert.equal(run(["ready", "load"]), 1);
  assert.equal(run(["load", "ready", "ready"]), 1);
});

test("PluginFrame: a new document (load→load, ready→ready→load→load, load→ready→load) gets the messages again", () => {
  assert.equal(run(["load", "load"]), 2);
  assert.equal(run(["ready", "ready", "load", "load"]), 2);
  assert.equal(run(["load", "ready", "load"]), 2);
});

test("PluginFrame: a message that could not be dispatched is not marked as sent", () => {
  const sent = createSentTracker();
  const msg = { type: "danil:context" };
  assert.equal(sent.sendIfChanged("context", msg, () => false), false);
  assert.equal(sent.sendIfChanged("context", msg, () => true), true, "the next attempt is sent");
  assert.equal(sent.sendIfChanged("context", msg, () => true), false);
});
