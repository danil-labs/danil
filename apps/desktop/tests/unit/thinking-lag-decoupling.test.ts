import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { createActivityProjection } from "../../../../packages/features/chat/src/model/activity.ts";
import { createChatBlocksCache, type RawBlockHelpers } from "../../../../packages/features/chat/src/model/chatBlocksCache.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { anexarRazonamiento, anexarRazonamientos } from "../../../../packages/features/chat/src/model/transcript.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
import { reasoningHeadline } from "../../../../packages/ui/src/lib/chat/activityNarration.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";

const mcpNoticeLabels = { "chat.notice.free_router_mcp_unavailable": "mcp", "chat.notice.mcp_reserved_env": "mcp" };

test("anexarRazonamientos matches sequential anexarRazonamiento and coalesces matching chunks", () => {
  const agentAuthor = { kind: "agent", name: null, verified_by: null, account: null };
  const chunks = [
    { text: "**Step 1** ", messageId: "m1", author: null },
    { text: "inspecting ", messageId: "m1", author: null },
    { text: "signals", messageId: "m1", author: null },
    { text: "more reasoning", messageId: "m2", segmentId: "seg-2", author: agentAuthor },
    { text: "!", messageId: "m2", segmentId: "seg-2", author: agentAuthor },
  ];
  const initial: Msg[] = [{ role: "user", text: "go" }];
  const batched = anexarRazonamientos(initial, chunks);
  const sequential = chunks.reduce((acc, c) => anexarRazonamiento(acc, c), initial);
  assert.deepEqual(batched, sequential);
});

test("activity.project reuses closed TurnActivity references across live reasoning updates", () => {
  const model = createActivityProjection();
  const helpers: RawBlockHelpers = {
    isInterruption: () => false,
    systemStep: (m) => pasoDe(m.text),
  };
  const blocksCache = createChatBlocksCache();

  const u1: Msg = { role: "user", text: "first", turno: "u1" };
  const s1: Msg = { role: "system", text: "Read a.ts", meta: "usó", turno: "t1", clave: "t1:0" };
  const a1: Msg = { role: "agent", text: "done 1", turno: "t1", clave: "t1:1", duration_ms: 500 };

  model.begin("ws", "s1", 1_000, []);
  model.observe("ws", "s1", [], [u1, s1, a1]);
  model.finish("ws", "s1", "done");

  const u2: Msg = { role: "user", text: "second", turno: "u2" };
  const s2: Msg = { role: "system", text: "Read b.ts", meta: "usó" };
  const a2: Msg = { role: "agent", text: "", razonamiento: [{ text: "**Checking metrics**" }] };
  model.begin("ws", "s1", 2_000, [u1, s1, a1, u2]);
  model.observe("ws", "s1", [u1, s1, a1, u2], [u1, s1, a1, u2, s2, a2]);

  const list1 = [u1, s1, a1, u2, s2, a2];
  const acts1 = model.project("ws", "s1", list1);
  assert.equal(acts1.length, 2);
  const prevBlocks = blocksCache.build({
    msgs: list1,
    activities: acts1,
    activityOwners: new Map(acts1.flatMap((a) => a.messages.map((m) => [m, a] as const))),
    busy: true,
    hasHandoff: false,
    mcpNoticeLabels,
    helpers,
  }, undefined);

  const a2Next: Msg = { role: "agent", text: "", razonamiento: [{ text: "**Checking metrics**\nmore" }] };
  model.observe("ws", "s1", list1, [u1, s1, a1, u2, s2, a2Next]);
  const list2 = [u1, s1, a1, u2, s2, a2Next];
  const acts2 = model.project("ws", "s1", list2);
  assert.equal(acts2.length, 2);
  assert.equal(acts2[0], acts1[0]);
  assert.notEqual(acts2[1], acts1[1]);

  const nextBlocks = blocksCache.build({
    msgs: list2,
    activities: acts2,
    activityOwners: new Map(acts2.flatMap((a) => a.messages.map((m) => [m, a] as const))),
    busy: true,
    hasHandoff: false,
    mcpNoticeLabels,
    helpers,
  }, prevBlocks);
  assert.equal(nextBlocks[1], prevBlocks[1]);
});

test("reasoningHeadline matches latest/first edge cases on multi-line and 50KB reasoning", () => {
  assert.equal(reasoningHeadline([{ text: "**First Heading** text\n**Last Heading** tail" }], { latest: true }), "Last Heading");
  assert.equal(reasoningHeadline([{ text: "**First Heading** text\n**Last Heading** tail" }], { latest: false }), "First Heading");
  assert.equal(reasoningHeadline([{ text: "**ab** valid **Second Heading**" }], { latest: true }), "valid");
  assert.equal(reasoningHeadline([{ text: "plain\n## ATX Section Title\nbody" }], { latest: true }), "ATX Section Title");

  const filler = `${"Checking file telemetry without markers across long reasoning output.\n".repeat(700)}`;
  const huge = `${filler}**Final Milestone**\ndone`;
  assert.equal(reasoningHeadline([{ text: huge }], { latest: true }), "Final Milestone");
  assert.equal(reasoningHeadline([{ text: `**Opening Milestone**\n${filler}` }], { latest: false }), "Opening Milestone");
});

test("drafts store refPast and refFuture stay accurate across >100 plain edits and undo/redo", () => {
  createRoot((dispose) => {
    const [key] = createSignal("k1");
    const store = createDraftsStore({
      key,
      workspace: () => "W",
      generation: () => 1,
      project: () => "p1",
      projects: () => [] as never,
      sources: () => [] as never,
      prepareAttachments: async (p) => p,
      keep: null,
    });
    for (let i = 1; i <= 110; i++) store.changeText(`plain ${i}`);
    assert.equal(store.history(false), false);

    store.changeText("plain 110 @");
    store.recipient("architect", "@architect", { kind: "@", from: 10, to: 11, query: "" });
    assert.equal(store.current().recipients?.length, 1);
    for (let i = 0; i < 5; i++) store.changeText(`${store.input()}x`);
    assert.equal(store.history(false), true);
    assert.equal(store.history(true), true);
    assert.equal(store.current().recipients?.length, 1);

    // Calling history() on a fresh draft key without a stack must return false safely even with seed metadata.
    const [freshKey, setFreshKey] = createSignal("fresh");
    const freshStore = createDraftsStore({
      key: freshKey,
      workspace: () => "W",
      generation: () => 1,
      project: () => "p1",
      projects: () => [] as never,
      sources: () => [] as never,
      prepareAttachments: async (p) => p,
      keep: null,
    });
    assert.equal(freshStore.history(false), false);
    assert.equal(freshStore.history(true), false);
    setFreshKey("other");
    assert.equal(freshStore.history(false), false);
    dispose();
  });
});
