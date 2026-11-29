import assert from "node:assert/strict";
import test from "node:test";
import { readSyncStoredValue, resolveActiveWorkspace } from "../src/lib/workspaceSelection.ts";

test("resolveActiveWorkspace prioritizes saved preferredId over first workspace", () => {
  const groups = [{ id: "ws-first" }, { id: "ws-danil" }, { id: "ws-other" }];
  assert.equal(resolveActiveWorkspace(groups, "ws-danil", null)?.id, "ws-danil");
  assert.equal(resolveActiveWorkspace(groups, "ws-danil", "ws-first")?.id, "ws-danil");
});

test("resolveActiveWorkspace recovers preferredId after partial host arrival falls back to groups[0]", () => {
  // First partial load only has the offline laptop workspace
  const partial = [{ id: "ws-laptop" }];
  const interim = resolveActiveWorkspace(partial, "ws-cloud-danil", null);
  assert.equal(interim?.id, "ws-laptop");

  // Cloud host arrives next; preferredId was preserved and immediately wins over interim currentId
  const full = [{ id: "ws-laptop" }, { id: "ws-cloud-danil" }];
  const finalPick = resolveActiveWorkspace(full, "ws-cloud-danil", interim?.id ?? null);
  assert.equal(finalPick?.id, "ws-cloud-danil");
});

test("resolveActiveWorkspace keeps currentId when preferredId is unset and falls back to groups[0]", () => {
  const groups = [{ id: "ws-a" }, { id: "ws-b" }];
  assert.equal(resolveActiveWorkspace(groups, null, "ws-b")?.id, "ws-b");
  assert.equal(resolveActiveWorkspace(groups, "ws-deleted", null)?.id, "ws-a");
  assert.equal(resolveActiveWorkspace([], "ws-a", "ws-a"), null);
});

test("readSyncStoredValue returns null safely without localStorage", () => {
  assert.equal(readSyncStoredValue("terminus.workspace"), null);
});
