import assert from "node:assert/strict";
import test from "node:test";
import { confirmWorkspaceSelection } from "../../../../packages/session/src/workspace-context.ts";
import { webDanilCreditsSource } from "../../../../packages/shell/src/web/danil-credits-source.ts";

function fixture(group: { org: string; context: string } | null = { org: "org_A", context: "ctx-a" }) {
  let current = group;
  const navigated: string[] = [];
  const sessionListeners = new Set<() => void>();
  const source = webDanilCreditsSource({
    current: () => current,
    read: async (org, _signal, context) => (org === "org_A" && context === "ctx-a" ? 7 : null),
    clearCache: () => {},
    onSessionChange: listener => { sessionListeners.add(listener); return () => { sessionListeners.delete(listener); }; },
    billingFor: org => (org ? `/billing?org=${org}` : "/billing"),
    navigate: href => navigated.push(href),
  });
  return { source, navigated, sessionListeners, set: (next: typeof group) => { current = next; } };
}

test("danilCredits reads the active organization and scopes by its context", async () => {
  const f = fixture();
  assert.equal(f.source.scope?.(), "ctx-a");
  assert.equal(await f.source.readBalance(new AbortController().signal), 7);
  f.set(null);
  assert.equal(f.source.scope?.(), null);
  assert.equal(await f.source.readBalance(new AbortController().signal), null);
});

test("danilCredits subscribe clears on a confirmed workspace selection and on session changes, and leaks no listener", () => {
  const f = fixture();
  let cleared = 0;
  const stop = f.source.subscribe!(() => { cleared += 1; });
  confirmWorkspaceSelection("w1", "ctx-b");
  assert.equal(cleared, 1);
  for (const listener of f.sessionListeners) listener();
  assert.equal(cleared, 2);
  stop();
  assert.equal(f.sessionListeners.size, 0);
  confirmWorkspaceSelection("w2", "ctx-c");
  assert.equal(cleared, 2, "after cleanup a selection no longer clears");
});

test("danilCredits recharge opens the billing of the active organization", async () => {
  const f = fixture();
  await f.source.recharge!();
  f.set(null);
  await f.source.recharge!();
  assert.deepEqual(f.navigated, ["/billing?org=org_A", "/billing"]);
});

test("danilCredits keeps the balance when the boot confirms a workspace of the same context, and clears on another context", () => {
  const f = fixture();
  let cleared = 0;
  const stop = f.source.subscribe!(() => { cleared += 1; });
  confirmWorkspaceSelection("w1", "ctx-a");
  confirmWorkspaceSelection("w2", "ctx-a");
  assert.equal(cleared, 0, "same context, same balance: no clear and no forced read");
  confirmWorkspaceSelection("w3", "ctx-b");
  assert.equal(cleared, 1);
  stop();
});
