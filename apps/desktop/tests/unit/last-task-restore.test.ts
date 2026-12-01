import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import {
  clearLastTaskIfMatch,
  lastTaskKey,
  readLastTask,
  resolveRestorableLastTask,
  saveLastTask,
  updateLastTaskProject,
} from "../../../../packages/session/src/lastTask.ts";
import { escribirPref } from "../../../../packages/session/src/prefs.ts";
import { createActiveView } from "../../../../packages/ui/src/lib/activeView.ts";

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

test("persists and reads the last opened task per workspace and ignores provisional ids", () => {
  store.clear();
  saveLastTask("ws-1", { id: "t1", project: "p1" });
  saveLastTask("ws-2", { id: "t2", project: "" });
  saveLastTask("ws-1", { id: "nueva:1", project: "p1" });

  assert.deepEqual(readLastTask("ws-1"), { id: "t1", project: "p1" });
  assert.deepEqual(readLastTask("ws-2"), { id: "t2", project: "" });
  assert.equal(readLastTask("ws-missing"), null);
  assert.equal(readLastTask(null), null);

  // Separate web contexts keep separate saved entries for the same workspace id.
  saveLastTask("ws-1", { id: "t-web", project: "p2" }, "org_A:ws-1");
  assert.deepEqual(readLastTask("ws-1"), { id: "t1", project: "p1" });
  assert.deepEqual(readLastTask("ws-1", "org_A:ws-1"), { id: "t-web", project: "p2" });
  assert.notEqual(lastTaskKey("ws-1"), lastTaskKey("ws-1", "org_A:ws-1"));
});

test("restores the last task when present and tracks folder moves", () => {
  store.clear();
  saveLastTask("ws-1", { id: "t1", project: "p1" });

  const direct = resolveRestorableLastTask("ws-1", {
    "": [],
    p1: [{ id: "t1", archived: false }],
  });
  assert.deepEqual(direct, { id: "t1", project: "p1" });

  // Task moved to another folder on disk before startup: resolves to its new folder and updates storage.
  const moved = resolveRestorableLastTask("ws-1", {
    "": [],
    p1: [],
    p2: [{ id: "t1" }],
  });
  assert.deepEqual(moved, { id: "t1", project: "p2" });
  assert.deepEqual(readLastTask("ws-1"), { id: "t1", project: "p2" });
});

test("falls back to null and clears stale storage when the saved task is missing or archived", () => {
  store.clear();
  saveLastTask("ws-1", { id: "gone", project: "p1" });
  assert.equal(
    resolveRestorableLastTask("ws-1", { "": [], p1: [{ id: "other" }] }),
    null,
  );
  assert.equal(readLastTask("ws-1"), null, "missing task clears stale reference");

  saveLastTask("ws-1", { id: "arch", project: "p1" });
  assert.equal(
    resolveRestorableLastTask("ws-1", { "": [], p1: [{ id: "arch", archived: true }] }),
    null,
  );
  assert.equal(readLastTask("ws-1"), null, "archived task clears stale reference");
});

test("reads legacy pre-ActiveView active task tab as a read-only upgrade fallback", () => {
  store.clear();
  escribirPref("pestanas.ws-legacy", {
    activa: "t-old",
    abiertas: [
      { clase: "tarea", id: "t-old", project: "p1", session: "t-old", titulo: "Old task" },
    ],
  });
  assert.deepEqual(readLastTask("ws-legacy"), { id: "t-old", project: "p1" });
  assert.deepEqual(
    resolveRestorableLastTask("ws-legacy", { "": [], p1: [{ id: "t-old" }] }),
    { id: "t-old", project: "p1" },
  );
});

test("ActiveView callbacks persist open, move, and delete transitions across reload", () => {
  store.clear();
  createRoot((dispose) => {
    try {
      const first = createActiveView({
        onOpenTask: ({ id, project, workspace }) => saveLastTask(workspace ?? "ws-1", { id, project }),
        onMoveTask: (id, nextProject) => updateLastTaskProject("ws-1", id, nextProject),
        onForgetTasks: (ids) => clearLastTaskIfMatch("ws-1", ids),
      });

      first.openTask("p1", "s1", "ws-1");
      assert.deepEqual(readLastTask("ws-1"), { id: "s1", project: "p1" });

      first.moveTask("s1", "p2");
      assert.deepEqual(readLastTask("ws-1"), { id: "s1", project: "p2" });

      // Simulate restart with a fresh ActiveView restoring from persisted state.
      const second = createActiveView();
      const restored = resolveRestorableLastTask("ws-1", { "": [], p2: [{ id: "s1" }] });
      assert.deepEqual(restored, { id: "s1", project: "p2" });
      if (restored) second.openTask(restored.project, restored.id, "ws-1");
      assert.deepEqual(second.view(), { kind: "task", project: "p2", sessionId: "s1" });

      // Deleting the task clears persistence so the next startup stays in draft view.
      first.forgetTasks(["s1"]);
      assert.equal(readLastTask("ws-1"), null);
      const third = createActiveView();
      assert.equal(resolveRestorableLastTask("ws-1", { "": [], p2: [] }), null);
      assert.deepEqual(third.view(), { kind: "draft", project: "" });
    } finally {
      dispose();
    }
  });
});
