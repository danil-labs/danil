import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOT_AGENTS_KEY,
  BOOT_PROJECTS_KEY,
  BOOT_RAIL_LAYOUT_KEY,
  BOOT_USAGE_KEY,
  BOOT_WORKSPACES_KEY,
  isRailGroupPending,
  pickActiveWorkspaceName,
  readBootAgentsCount,
  readBootCredits,
  readBootProjectsCount,
  readBootRailCollapsed,
  readBootUsageSnapshot,
  readBootWorkspaceGroups,
  resolveBootWorkspaceGroupSizes,
  resolveCachedRemaining,
  SIDEBAR_PROVIDER_ORDER,
  sortSidebarProviders,
  writeBootAgentsCount,
  writeBootCredits,
  writeBootProjectsCount,
  writeBootUsageSnapshot,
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

test("sortSidebarProviders places known providers in fixed canonical order and unknown alphabetically after", () => {
  const input = [
    { id: "zeta" },
    { id: "zcode" },
    { id: "codex" },
    { id: "alpha" },
    { id: "opencode" },
    { id: "claude" },
    { id: "grok" },
    { id: "antigravity" },
  ];
  assert.deepEqual(
    sortSidebarProviders(input).map((p) => p.id),
    [...SIDEBAR_PROVIDER_ORDER, "alpha", "zeta"],
  );
});

test("resolveCachedRemaining clamps percentage, handles null, and returns 100 when resetsAt has elapsed", () => {
  const now = 1_700_000_000_000;
  assert.equal(resolveCachedRemaining(null, now), null);
  assert.equal(resolveCachedRemaining({ remaining: null, resetsAt: now - 1000 }, now), null);
  assert.equal(resolveCachedRemaining({ remaining: 42.6, resetsAt: now + 60_000 }, now), 43);
  assert.equal(resolveCachedRemaining({ remaining: 140, resetsAt: null }, now), 100);
  assert.equal(resolveCachedRemaining({ remaining: -5, resetsAt: null }, now), 0);
  assert.equal(resolveCachedRemaining({ remaining: 25, resetsAt: now - 1 }, now), 100);
  assert.equal(resolveCachedRemaining({ remaining: 25, resetsAt: now }, now), 100);
});

test("readBootUsageSnapshot and writeBootUsageSnapshot merge partial updates, isolate workspaces, and avoid redundant writes", () => {
  store.clear();
  assert.equal(readBootUsageSnapshot(), null);
  assert.equal(readBootUsageSnapshot("ws-a"), null);

  writeBootUsageSnapshot("ws-a", { credits: 974.88 });
  assert.deepEqual(readBootUsageSnapshot("ws-a"), { credits: 974.88, providers: [] });
  assert.equal(readBootUsageSnapshot("ws-b"), null);
  assert.deepEqual(readBootUsageSnapshot(), { credits: 974.88, providers: [] });

  writeBootUsageSnapshot("ws-a", {
    providers: [
      { id: "grok", connected: false, remaining: 50, resetsAt: 12345 },
      { id: "codex", label: "Codex", connected: true, remaining: 82.4, resetsAt: 9999999999999 },
      { id: "claude", label: "Claude Code", connected: true, remaining: 120, resetsAt: null },
      { id: "codex", label: "Duplicate", connected: true, remaining: 10, resetsAt: null },
    ],
  });

  const snapA = readBootUsageSnapshot("ws-a");
  assert.deepEqual(snapA, {
    credits: 974.88,
    providers: [
      { id: "claude", label: "Claude Code", connected: true, remaining: 100, resetsAt: null },
      { id: "codex", label: "Codex", connected: true, remaining: 82, resetsAt: 9999999999999 },
      { id: "grok", connected: false, remaining: null, resetsAt: null },
    ],
  });

  writeBootUsageSnapshot("ws-b", { credits: 12.5 });
  assert.deepEqual(readBootUsageSnapshot("ws-b"), { credits: 12.5, providers: [] });
  assert.equal(readBootUsageSnapshot("ws-a")?.credits, 974.88);
  assert.equal(readBootUsageSnapshot("ws-unknown"), null);
  assert.deepEqual(readBootUsageSnapshot(), { credits: 12.5, providers: [] });

  let setCalls = 0;
  const origSetItem = localStorage.setItem;
  localStorage.setItem = (k: string, v: string) => {
    setCalls += 1;
    origSetItem(k, v);
  };
  try {
    writeBootUsageSnapshot("ws-b", { credits: 12.5 });
    assert.equal(setCalls, 0);
  } finally {
    localStorage.setItem = origSetItem;
  }

  store.set(BOOT_USAGE_KEY, "{broken");
  assert.equal(readBootUsageSnapshot("ws-a"), null);
  assert.equal(readBootUsageSnapshot(), null);
});

test("readBootCredits and writeBootCredits scope Danil Credits strictly by organization/context without cross-org fallback", () => {
  store.clear();
  assert.equal(readBootCredits(), null);
  assert.equal(readBootCredits(null), null);
  assert.equal(readBootCredits("ctx-org-a"), null);

  writeBootCredits("ctx-org-a", 998.44);
  assert.equal(readBootCredits("ctx-org-a"), 998.44);
  assert.equal(readBootCredits("ctx-org-b"), null, "must never leak org A credits into org B");
  assert.equal(readBootCredits(null), null, "unknown scope must never fall back to another org");

  // Writing workspace provider snapshots preserves organization-scoped credits.
  writeBootUsageSnapshot("ws-a1", {
    providers: [{ id: "antigravity", connected: true, remaining: 89, resetsAt: null }],
  });
  assert.equal(readBootCredits("ctx-org-a"), 998.44);

  writeBootCredits("ctx-org-b", 42.5);
  assert.equal(readBootCredits("ctx-org-a"), 998.44);
  assert.equal(readBootCredits("ctx-org-b"), 42.5);

  // Clearing removes only that scope.
  writeBootCredits("ctx-org-a", null);
  assert.equal(readBootCredits("ctx-org-a"), null);
  assert.equal(readBootCredits("ctx-org-b"), 42.5);

  store.set(BOOT_USAGE_KEY, "{broken");
  assert.equal(readBootCredits("ctx-org-b"), null);
});

test("resolveBootWorkspaceGroupSizes preserves saved counts while groups or catalogs are settling", () => {
  const base = {
    openWorkspaceId: "ws-open",
    activeContextId: "ctx-1",
    isHidden: () => false,
    workspaceLoading: false,
    visibleCount: 1,
    catalogSettled: true,
  };
  const settledGroup = {
    org: "org-1",
    context_id: "ctx-1",
    available: [{ id: "ws-1" }, { id: "ws-2" }, { id: "ws-hidden" }, { id: "ws-unadded" }],
    added: new Set(["ws-1", "ws-hidden"]),
    settled: true,
  };

  assert.equal(resolveBootWorkspaceGroupSizes(null, base), null);
  assert.equal(resolveBootWorkspaceGroupSizes(undefined, base), null);
  assert.equal(resolveBootWorkspaceGroupSizes([], base), null);
  assert.equal(resolveBootWorkspaceGroupSizes([settledGroup], { ...base, catalogSettled: false }), null);
  assert.equal(resolveBootWorkspaceGroupSizes([{ ...settledGroup, settled: false }], base), null);
  assert.equal(resolveBootWorkspaceGroupSizes([{ ...settledGroup, available: null, empty_reason: null }], base), null);
  assert.equal(resolveBootWorkspaceGroupSizes([settledGroup], { ...base, visibleCount: 0, workspaceLoading: true }), null);

  // Includes added non-hidden workspaces plus the active open workspace, across organizations.
  const sizes = resolveBootWorkspaceGroupSizes(
    [
      settledGroup,
      {
        org: "org-2",
        context_id: "ctx-2",
        available: [{ id: "ws-3" }, { id: "ws-4" }],
        added: new Set(["ws-3", "ws-4"]),
        settled: true,
      },
    ],
    {
      ...base,
      openWorkspaceId: "ws-2",
      activeContextId: "ctx-1",
      isHidden: (id) => id === "ws-hidden",
    },
  );
  assert.deepEqual(sizes, [2, 2]);

  // Settles to empty only when groups are explicitly settled with zero visible tiles.
  assert.deepEqual(
    resolveBootWorkspaceGroupSizes(
      [{ org: "org-1", context_id: "ctx-1", available: [], added: new Set(), settled: true }],
      { ...base, visibleCount: 0, workspaceLoading: false },
    ),
    [],
  );
});
