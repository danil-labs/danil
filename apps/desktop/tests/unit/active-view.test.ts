import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { createActiveView, RECENT_TASK_LIMIT } from "../../../../packages/ui/src/lib/activeView.ts";

function withRoot<T>(fn: () => T): T {
  let result!: T;
  createRoot((dispose) => {
    try {
      result = fn();
    } finally {
      dispose();
    }
  });
  return result;
}

test("starts in an empty draft view with null derived identifiers", () => {
  withRoot(() => {
    const nav = createActiveView();
    assert.deepEqual(nav.view(), { kind: "draft", project: "" });
    assert.equal(nav.sessionId(), null);
    assert.equal(nav.project(), "");
    assert.equal(nav.openFolderId(), null);
    assert.equal(nav.talkingTo(), null);
    assert.equal(nav.provisionalId(), null);
    assert.equal(nav.isAgentPage(), false);
    assert.equal(nav.isBotProfile(), false);
    assert.deepEqual(nav.recentTasks(), []);
    assert.deepEqual(nav.recentTaskIds(), []);
  });
});

test("switches cleanly across draft, task, folder, and bot_profile variants", () => {
  withRoot(() => {
    const nav = createActiveView();

    nav.openDraft("p1");
    assert.deepEqual(nav.view(), { kind: "draft", project: "p1" });
    assert.equal(nav.project(), "p1");
    assert.equal(nav.sessionId(), null);
    assert.equal(nav.isAgentPage(), false);

    nav.openDraft("p1", "architect");
    assert.deepEqual(nav.view(), { kind: "draft", project: "p1", agent: "architect" });
    assert.deepEqual(nav.talkingTo(), { project: "p1", name: "architect" });
    assert.equal(nav.isAgentPage(), true);
    assert.equal(nav.isBotProfile(), false);

    nav.openTask("p1", "s1", "w1");
    assert.deepEqual(nav.view(), { kind: "task", project: "p1", sessionId: "s1" });
    assert.equal(nav.sessionId(), "s1");
    assert.equal(nav.project(), "p1");
    assert.equal(nav.taskProject("s1"), "p1");
    assert.equal(nav.talkingTo(), null);
    assert.equal(nav.isAgentPage(), false);
    assert.deepEqual(nav.recentTaskIds(), ["s1"]);

    nav.openFolder("p2");
    assert.deepEqual(nav.view(), { kind: "folder", projectId: "p2" });
    assert.equal(nav.openFolderId(), "p2");
    assert.equal(nav.project(), "p2");
    assert.equal(nav.sessionId(), null);

    nav.openBotProfile("p2", "qa");
    assert.deepEqual(nav.view(), { kind: "bot_profile", project: "p2", agent: "qa" });
    assert.deepEqual(nav.talkingTo(), { project: "p2", name: "qa" });
    assert.equal(nav.isAgentPage(), true);
    assert.equal(nav.isBotProfile(), true);
    assert.equal(nav.sessionId(), null);
  });
});

test("tracks provisional startup IDs only in draft view and clears on adoption", () => {
  withRoot(() => {
    const nav = createActiveView();
    nav.openDraft("p1", "qa");
    nav.setProvisional("nueva:1");
    assert.equal(nav.provisionalId(), "nueva:1");
    assert.equal(nav.sessionId(), null);
    assert.deepEqual(nav.recentTaskIds(), [], "provisional IDs never enter recentTaskIds");

    nav.clearProvisional("nueva:other");
    assert.equal(nav.provisionalId(), "nueva:1", "clearing a mismatched provisional id is a no-op");

    nav.clearProvisional("nueva:1");
    assert.equal(nav.provisionalId(), null);
    assert.deepEqual(nav.talkingTo(), { project: "p1", name: "qa" });

    nav.setProvisional("nueva:2");
    nav.openTask("p1", "s-real", "w1");
    assert.equal(nav.provisionalId(), null);
    assert.equal(nav.sessionId(), "s-real");
    assert.deepEqual(nav.recentTaskIds(), ["s-real"]);

    nav.setProvisional("nueva:ignored");
    assert.equal(nav.provisionalId(), null, "setProvisional is ignored outside draft view");
  });
});

test("keeps bounded LRU, stable entry references, and notifies on eviction", () => {
  withRoot(() => {
    const evicted: string[][] = [];
    const nav = createActiveView({ recentLimit: 3, onEvict: (ids) => evicted.push([...ids]) });

    nav.openTask("p1", "s1", "w1");
    nav.openTask("p1", "s2", "w1");
    nav.openTask("p1", "s3", "w1");

    const firstEntries = nav.recentTasks();
    const s1Entry = firstEntries[0];
    const s2Entry = firstEntries[1];
    assert.deepEqual(
      firstEntries.map((entry) => entry.id),
      ["s1", "s2", "s3"],
    );

    // Revisiting s1 refreshes its recency without replacing array/entry references.
    nav.openTask("p1", "s1", "w1");
    assert.equal(nav.recentTasks(), firstEntries);
    assert.equal(nav.recentTasks()[0], s1Entry);

    // Adding s4 evicts s2 (least recently used), keeping s1 and s3 intact.
    nav.openTask("p1", "s4", "w1");
    assert.deepEqual(evicted, [["s2"]]);
    assert.deepEqual(
      nav.recentTasks().map((entry) => entry.id),
      ["s1", "s3", "s4"],
    );
    assert.equal(nav.recentTasks()[0], s1Entry, "kept entries preserve identity for Solid <For>");
    assert.equal(nav.taskProject("s2"), undefined);
    assert.notEqual(s2Entry, undefined);
    assert.equal(RECENT_TASK_LIMIT, 8);
  });
});

test("moveTask updates project on active and cached tasks, and forgetTasks/reset clear state", () => {
  withRoot(() => {
    const nav = createActiveView();
    nav.openTask("p1", "s1", "w1");
    nav.openTask("p1", "s2", "w1");

    nav.moveTask("s1", "p2");
    nav.moveTask("s2", "p3");
    assert.equal(nav.project(), "p3");
    assert.equal(nav.taskProject("s2"), "p3");
    assert.equal(nav.taskProject("s1"), "p2");

    nav.forgetTasks(["s1"]);
    assert.deepEqual(nav.recentTaskIds(), ["s2"]);
    assert.equal(nav.taskProject("s1"), undefined);

    nav.reset("p9");
    assert.deepEqual(nav.view(), { kind: "draft", project: "p9" });
    assert.deepEqual(nav.recentTasks(), []);
    assert.deepEqual(nav.recentTaskIds(), []);
  });
});

test("openPlugin shows the Inbox (the messaging plugin) and setProject leaves it for a draft", () => {
  withRoot(() => {
    const nav = createActiveView();
    assert.equal(nav.activePluginId(), null);

    nav.openPlugin({ pluginId: "messaging", title: "Inbox", url: "https://messaging.danil.ai" });
    assert.deepEqual(nav.view(), { kind: "plugin", pluginId: "messaging", title: "Inbox", url: "https://messaging.danil.ai" });
    assert.equal(nav.activePluginId(), "messaging");
    assert.equal(nav.sessionId(), null);
    assert.equal(nav.project(), "");

    nav.setProject("p4");
    assert.deepEqual(nav.view(), { kind: "draft", project: "p4" });
    assert.equal(nav.activePluginId(), null);
  });
});

test("openPlugin and updatePluginNavigation preserve and update generic tab navigation", () => {
  withRoot(() => {
    const nav = createActiveView();
    nav.openPlugin({
      pluginId: "messaging",
      title: "Ventas",
      url: "https://messaging.danil.ai",
      navigation: { module: "agents", agentId: "ag_1", tab: "test", hideAgentList: true },
    });
    assert.deepEqual(nav.activePluginNavigation(), {
      module: "agents",
      agentId: "ag_1",
      tab: "test",
      hideAgentList: true,
    });

    nav.updatePluginNavigation({ module: "agents", agentId: "ag_1", tab: "skills", hideAgentList: true });
    assert.deepEqual(nav.activePluginNavigation(), {
      module: "agents",
      agentId: "ag_1",
      tab: "skills",
      hideAgentList: true,
    });

    nav.updatePluginNavigation({ module: "connectors", agentId: null, hideAgentList: true });
    assert.deepEqual(nav.activePluginNavigation(), {
      module: "connectors",
      agentId: null,
      hideAgentList: true,
    });
  });
});
