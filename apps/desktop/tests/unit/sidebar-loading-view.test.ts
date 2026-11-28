import assert from "node:assert/strict";
import test from "node:test";
import { escribirPref } from "../../../../packages/session/src/prefs.ts";
import { DEFAULT_SIDEBAR_VIEW, sidebarViewKey } from "../../../../packages/ui/src/lib/sidebarView.ts";
import { effectiveSidebarView, resolvedSidebarViewKey } from "../../../../packages/shell/src/shell/sidebar-view-key.ts";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});

test("resolvedSidebarViewKey falls back to the last saved space while desk is null", () => {
  store.clear();
  assert.equal(resolvedSidebarViewKey("ws-1", null), sidebarViewKey("ws-1", null));

  escribirPref("space.ws-1", "desk-alpha");
  assert.equal(resolvedSidebarViewKey("ws-1", null), sidebarViewKey("ws-1", "desk-alpha"));
  assert.equal(resolvedSidebarViewKey("ws-1", "desk-beta"), sidebarViewKey("ws-1", "desk-beta"));
  assert.equal(resolvedSidebarViewKey(null, null), sidebarViewKey(null, null));
});

test("effectiveSidebarView preserves selected folders while loadingWorkspace is true", () => {
  const saved = { ...DEFAULT_SIDEBAR_VIEW, group: "none" as const, folders: ["proj-a", "proj-b"] };
  const emptyCounts = new Map<string, number>();

  const whileLoading = effectiveSidebarView(saved, emptyCounts, true);
  assert.deepEqual(whileLoading.folders, ["proj-a", "proj-b"]);
  assert.equal(whileLoading.group, "none");

  const afterLoadEmpty = effectiveSidebarView(saved, emptyCounts, false);
  assert.deepEqual(afterLoadEmpty.folders, []);

  const afterLoadPartial = effectiveSidebarView(saved, new Map([["proj-a", 2]]), false);
  assert.deepEqual(afterLoadPartial.folders, ["proj-a"]);
});
