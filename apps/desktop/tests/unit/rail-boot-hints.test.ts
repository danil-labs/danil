import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOT_AGENTS_KEY,
  BOOT_PROJECTS_KEY,
  BOOT_RAIL_LAYOUT_KEY,
  BOOT_WORKSPACES_KEY,
  isRailGroupPending,
  pickActiveWorkspaceName,
  readBootAgentsCount,
  readBootProjectsCount,
  readBootRailCollapsed,
  readBootWorkspaceGroups,
  writeBootAgentsCount,
  writeBootProjectsCount,
  writeBootWorkspaceGroups,
} from "../../../../packages/session/src/rail-boot-hints.ts";
import { sessionRefresh, type SessionLists } from "../../../../packages/session/src/sessionRefresh.ts";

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

test("rail-boot-hints sanitizes and persists workspace groups and project counts", () => {
  store.clear();
  assert.deepEqual(readBootWorkspaceGroups(), []);
  writeBootWorkspaceGroups([2, 0, -1, 15]);
  assert.deepEqual(readBootWorkspaceGroups(), [2, 10]);

  store.set(BOOT_WORKSPACES_KEY, "3");
  assert.deepEqual(readBootWorkspaceGroups(), [3]);

  store.set(BOOT_WORKSPACES_KEY, "{bad");
  assert.deepEqual(readBootWorkspaceGroups(), []);

  writeBootProjectsCount("ws-a", 3);
  writeBootProjectsCount("ws-b", 25);
  assert.equal(readBootProjectsCount("ws-a"), 3);
  assert.equal(readBootProjectsCount("ws-b"), 12);
  assert.equal(readBootProjectsCount(), 12);
  assert.equal(readBootProjectsCount("ws-unknown"), 0);

  store.set(BOOT_PROJECTS_KEY, "4");
  assert.equal(readBootProjectsCount(), 4);
  assert.equal(readBootProjectsCount("ws-a"), 0);
});

test("readBootRailCollapsed always keeps agents collapsed and honors projects/tasks overrides", () => {
  store.clear();
  assert.deepEqual(readBootRailCollapsed(), { agents: true, projects: true, tasks: false });

  store.set(
    BOOT_RAIL_LAYOUT_KEY,
    JSON.stringify({ collapsed: { agents: false, projects: false, tasks: true } }),
  );
  assert.deepEqual(readBootRailCollapsed(), { agents: true, projects: false, tasks: true });
});

test("readBootAgentsCount and writeBootAgentsCount clamp to 0..4 per workspace with last fallback", () => {
  store.clear();
  assert.equal(readBootAgentsCount(), 0);
  writeBootAgentsCount("ws-a", 3);
  writeBootAgentsCount("ws-b", 12);
  assert.equal(readBootAgentsCount("ws-a"), 3);
  assert.equal(readBootAgentsCount("ws-b"), 4);
  assert.equal(readBootAgentsCount(), 4);
  assert.equal(readBootAgentsCount("ws-unknown"), 0);

  store.set(BOOT_AGENTS_KEY, "2");
  assert.equal(readBootAgentsCount(), 2);
  assert.equal(readBootAgentsCount("ws-a"), 0);

  store.set(BOOT_AGENTS_KEY, "{bad");
  assert.equal(readBootAgentsCount(), 0);
});

test("sessionRefresh reports pendingCount and notifies onPendingChange through retry and reset", async () => {
  const counts: number[] = [];
  const timers: Array<() => void> = [];
  let failApp = true;
  let lists: SessionLists<string> = {};
  const refresh = sessionRefresh<string>({
    read: async (project) => {
      if (project === "app" && failApp) throw new Error("busy");
      return [project];
    },
    apply: (update) => { lists = update(lists); },
    projects: () => ["app", "otra"],
    key: (row) => row,
    onPendingChange: (n) => counts.push(n),
    schedule: (run) => { timers.push(run); return timers.length; },
    cancel: () => {},
  });

  await refresh.refresh(["app", "otra"]);
  assert.equal(refresh.pendingCount(), 1);
  assert.deepEqual(counts, [1]);

  failApp = false;
  timers[0]();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(refresh.pendingCount(), 0);
  assert.deepEqual(counts, [1, 0]);
  assert.deepEqual(lists, { app: ["app"], otra: ["otra"] });

  failApp = true;
  await refresh.refresh(["app"]);
  assert.equal(refresh.pendingCount(), 1);
  refresh.reset();
  assert.equal(refresh.pendingCount(), 0);
  assert.deepEqual(counts, [1, 0, 1, 0]);
});

test("isRailGroupPending waits through both available catalog and added sync until settled", () => {
  assert.equal(isRailGroupPending({ available: null, added: null, settled: false }), true);
  assert.equal(isRailGroupPending({ available: [{ id: "w1" }], added: null, settled: false }), true);
  assert.equal(isRailGroupPending({ available: [{ id: "w1" }], added: new Set(["w1"]), settled: true }), false);
  assert.equal(isRailGroupPending({ available: null, added: null, settled: true }), false);
  assert.equal(isRailGroupPending({ available: [], added: null, settled: true }), false);
  assert.equal(isRailGroupPending({ available: [{ id: "w1" }], added: null }), true);
  assert.equal(isRailGroupPending({ available: [{ id: "w1" }], added: new Set() }), false);
});

test("pickActiveWorkspaceName avoids flashing org_name or raw ids while booting", () => {
  assert.equal(
    pickActiveWorkspaceName([{ context_id: "c1", org_name: "Danil", available: null, settled: false }], null),
    null,
  );
  assert.equal(
    pickActiveWorkspaceName(
      [{ context_id: "c1", org_name: "Danil", available: null, settled: false }],
      "fqgx1w8m",
      "fqgx1w8m",
      "c1",
    ),
    null,
  );
  assert.equal(
    pickActiveWorkspaceName(
      [{ context_id: "c1", org_name: "Danil", available: [{ id: "fqgx1w8m", name: "Danil Workspace" }], settled: false }],
      "fqgx1w8m",
      "fqgx1w8m",
      "c1",
    ),
    "Danil Workspace",
  );
  assert.equal(
    pickActiveWorkspaceName(
      [{ context_id: "c1", org_name: "Danil", available: [{ id: "fqgx1w8m", name: "fqgx1w8m" }], settled: true }],
      "fqgx1w8m",
      "fqgx1w8m",
      "c1",
    ),
    "Danil",
  );
  assert.equal(
    pickActiveWorkspaceName([], "w", "Acme Corp", null),
    "Acme Corp",
  );
  assert.equal(
    pickActiveWorkspaceName(null, "fqgx1w8m", "fqgx1w8m", "c1"),
    null,
  );
});
