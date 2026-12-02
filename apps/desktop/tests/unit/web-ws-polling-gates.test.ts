import assert from "node:assert/strict";
import test from "node:test";
import { createCooldown, eventDrivenTurns, RETURN_COOLDOWN_MS, tabVisible } from "../../../../packages/features/chat/src/queries/resync-policy.ts";
import { nextRound, rosterRefreshKey } from "../../../../packages/shell/src/shell/dock-refresh.ts";
import { createSentTracker } from "../../../../packages/shell/src/shell/plugin-frame-sent.ts";

test("resync: a connected remote machine with light_state_v1 means no 5 s polling (Web has no local machine)", () => {
  assert.equal(eventDrivenTurns([{ local: false, on: true, features: ["light_state_v1"] }]), true);
  assert.equal(eventDrivenTurns([{ local: true, features: ["light_state_v1"] }]), true);
  assert.equal(eventDrivenTurns([{ local: false, on: false, features: ["light_state_v1"] }]), false, "disconnected machine");
  assert.equal(eventDrivenTurns([{ local: false, on: true, features: [] }]), false);
  assert.equal(eventDrivenTurns([]), false);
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

test("dock: only the active folder's roster is re-read by the 10 s clock, and a hidden tab does not tick", () => {
  assert.notEqual(rosterRefreshKey(0, 1, true), rosterRefreshKey(0, 0, true));
  assert.equal(rosterRefreshKey(0, 5, false), rosterRefreshKey(0, 0, false), "closed folder ignores the clock");
  assert.notEqual(rosterRefreshKey(1, 0, false), rosterRefreshKey(0, 0, false), "events still reach every folder");
  assert.equal(nextRound(3, { visibilityState: "hidden" }), 3);
  assert.equal(nextRound(3, { visibilityState: "visible" }), 4);
});

test("PluginFrame: onLoad + danil:ready (either order) with no real change sends context and navigation once", () => {
  for (const order of [["load", "ready"], ["ready", "load"]] as const) {
    const sent = createSentTracker();
    let posts = 0;
    const context = { type: "danil:context", orgId: "o", theme: "dark" };
    const navigation = { type: "danil:navigate", module: "inbox" };
    for (const step of order) {
      sent.handshake(step);
      if (sent.changed("context", context)) posts++;
      if (sent.changed("navigation", navigation)) posts++;
    }
    assert.equal(posts, 2, order.join("+"));
    assert.equal(sent.changed("context", { ...context, theme: "light" }), true, "a real change still goes out");
  }
});

test("PluginFrame: a reloaded iframe document gets the messages again", () => {
  const sent = createSentTracker();
  const msg = { type: "danil:context" };
  sent.handshake("load"); assert.equal(sent.changed("context", msg), true);
  sent.handshake("ready"); assert.equal(sent.changed("context", msg), false);
  sent.handshake("load"); assert.equal(sent.changed("context", msg), true);
});
