import assert from "node:assert/strict";
import test from "node:test";
import { confirmWorkspaceSelection } from "../../../../packages/session/src/workspace-context.ts";
import { activeWorkspaceKey, createWorkspaceSwitch } from "../../../../packages/ui/src/lib/workspace-switch.ts";

test("a harness:workspace bounce with the same workspace and context is not a move", () => {
  confirmWorkspaceSelection("w1", "ctx_A");
  const moved = createWorkspaceSwitch();
  assert.equal(moved(), false, "rename, finished onboarding or machine waking up: same key");
  assert.equal(moved(), false);
  confirmWorkspaceSelection("w2", "ctx_A");
  assert.equal(moved(), true, "another workspace");
  assert.equal(moved(), false);
  confirmWorkspaceSelection("w2", "ctx_B");
  assert.equal(moved(), true, "same workspace id under another organization context");
});

test("without a confirmed selection every event counts as a move (as before)", () => {
  confirmWorkspaceSelection(null, null);
  assert.equal(activeWorkspaceKey(), null);
  const moved = createWorkspaceSwitch();
  assert.equal(moved(), true);
  assert.equal(moved(), true);
});

test("an injected key drives the detector", () => {
  let key: string | null = "a";
  const moved = createWorkspaceSwitch(() => key);
  assert.equal(moved(), false);
  key = "b";
  assert.equal(moved(), true);
});
