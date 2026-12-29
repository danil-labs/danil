import assert from "node:assert/strict";
import test from "node:test";
import { createEffect, createRoot, createSignal } from "solid-js";
import { createComposerHeightController } from "../../../../packages/features/chat/src/model/composerLayout.ts";
import { createChatBlocksCache, type RawBlockHelpers } from "../../../../packages/features/chat/src/model/chatBlocksCache.ts";
import { lotesDeDeltas, type FrameChunk } from "../../../../packages/features/chat/src/model/deltaFrames.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { seguirElFondo } from "../../../../packages/features/chat/src/model/paste-follow.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
import { createLastSentAtCache, lastSentAt } from "../../../../packages/ui/src/lib/chat/nextSteps.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";
import { highlightSpans } from "../../../../packages/ui/src/lib/taskMentions.ts";
import { isTypingActive, markTypingActivity, resetTypingActivity } from "../../../../packages/ui/src/lib/typingActivity.ts";

const mcpNoticeLabels = { "chat.notice.free_router_mcp_unavailable": "mcp", "chat.notice.mcp_reserved_env": "mcp" };

test("createDraftsStore updates input without notifying unrelated draft observers", () => {
  let metaRuns = 0;
  let configRuns = 0;
  let providerRuns = 0;
  let otherRuns = 0;
  let inputRuns = 0;
  let lastInput = "";

  const f = createRoot((dispose) => {
    const [key] = createSignal("draft:p1");
    const store = createDraftsStore({
      key,
      workspace: () => "W",
      generation: () => 1,
      project: () => "p1",
      projects: () => [],
      sources: () => [],
      prepareAttachments: async (paths) => paths,
      keep: null,
    });

    createEffect(() => {
      store.files();
      store.sourceIds();
      store.excludedSourceIds();
      metaRuns++;
    });
    createEffect(() => {
      store.current().configuration;
      configRuns++;
    });
    createEffect(() => {
      store.current().provider;
      providerRuns++;
    });
    createEffect(() => {
      store.draftFor("other").input;
      otherRuns++;
    });
    createEffect(() => {
      lastInput = store.input();
      inputRuns++;
    });

    return { store, dispose };
  });

  try {
    const baseline = { metaRuns, configRuns, providerRuns, otherRuns, inputRuns };
    for (let i = 1; i <= 50; i++) {
      f.store.changeText(`hello ${i}`);
    }
    assert.equal(lastInput, "hello 50");
    assert.equal(inputRuns, baseline.inputRuns + 50);
    assert.equal(metaRuns, baseline.metaRuns, "typing must not notify files/sources");
    assert.equal(configRuns, baseline.configRuns, "typing must not notify configuration");
    assert.equal(providerRuns, baseline.providerRuns, "typing must not notify provider");
    assert.equal(otherRuns, baseline.otherRuns, "typing must not notify another key");

    f.store.changeText("@");
    f.store.recipient("architect", "@architect", { kind: "@", from: 0, to: 1, query: "" });
    const withRecipient = f.store.input();
    f.store.changeText(`${withRecipient} ping`);
    assert.equal(f.store.history(false), true);
    assert.equal(f.store.input(), withRecipient);
    assert.equal(f.store.history(true), true);
    assert.equal(f.store.input(), `${withRecipient} ping`);
  } finally {
    f.dispose();
  }
});

test("highlightSpans fast-path matches plain text and keeps mention/command spans", () => {
  assert.deepEqual(highlightSpans("plain text without markers", [], new Set(["help"])), [
    { text: "plain text without markers", kind: null },
  ]);
  assert.deepEqual(
    highlightSpans(
      "/plan hello @architect ",
      [],
      new Set(["plan"]),
      [{ start: 12, end: 22, text: "@architect" }],
      new Set(["plan"]),
    ),
    [
      { text: "/plan", kind: "command" },
      { text: " hello ", kind: null },
      { text: "@architect", kind: "recipient" },
      { text: " ", kind: null },
    ],
  );
});

test("seguirElFondo caches computed scrollBehavior across programmatic jumps", () => {
  const prevGetComputedStyle = globalThis.getComputedStyle;
  let calls = 0;
  (globalThis as Record<string, unknown>).getComputedStyle = () => {
    calls++;
    return { scrollBehavior: "auto" };
  };

  let scrollTop = 0;
  const el = {
    isConnected: true,
    scrollHeight: 2000,
    clientHeight: 500,
    style: { scrollBehavior: "" },
    get scrollTop() { return scrollTop; },
    set scrollTop(v: number) { scrollTop = v; },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HTMLElement;

  try {
    createRoot((dispose) => {
      const follow = seguirElFondo();
      follow.contenedor(el);
      assert.equal(calls, 1, "container mount checks computed style once");
      for (let i = 1; i <= 20; i++) {
        follow.escribir(i * 50, true);
      }
      assert.equal(calls, 1, "programmatic scroll jumps reuse cached scrollBehavior");
      assert.equal(scrollTop, 1000);
      dispose();
    });
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

test("createComposerHeightController skips scrollHeight reads on short single-line typing", () => {
  let heightReads = 0;
  let styleHeight = "";
  const el = {
    value: "a",
    style: {
      get height() { return styleHeight; },
      set height(next: string) { styleHeight = next; },
    },
    get scrollHeight() {
      heightReads++;
      return el.value.includes("\n") ? 64 : 40;
    },
  };

  const ctrl = createComposerHeightController();
  ctrl.adjust(el, 800);
  assert.equal(heightReads, 1);

  for (let i = 2; i <= 25; i++) {
    el.value = "a".repeat(i);
    ctrl.adjust(el, 800);
  }
  assert.equal(heightReads, 1, "single-line forward typing must skip scrollHeight reflows");

  el.value += "\nb";
  ctrl.adjust(el, 800);
  assert.equal(heightReads, 2);
  assert.equal(styleHeight, "64px");
});

test("seguirElFondo skips layout reads and timers when scroll event matches programmatic jump", () => {
  const prevGetComputedStyle = globalThis.getComputedStyle;
  (globalThis as Record<string, unknown>).getComputedStyle = () => ({ scrollBehavior: "auto" });

  let scrollTop = 0;
  let layoutReads = 0;
  const listeners = new Map<string, (e: Event) => void>();
  const el = {
    isConnected: true,
    get scrollHeight() {
      layoutReads++;
      return 2000;
    },
    get clientHeight() {
      layoutReads++;
      return 500;
    },
    style: { scrollBehavior: "" },
    get scrollTop() { return scrollTop; },
    set scrollTop(v: number) { scrollTop = v; },
    addEventListener(name: string, fn: (e: Event) => void) { listeners.set(name, fn); },
    removeEventListener() {},
  } as unknown as HTMLElement;

  try {
    createRoot((dispose) => {
      const follow = seguirElFondo();
      follow.contenedor(el);
      follow.escribir(600, true);
      layoutReads = 0;
      listeners.get("scroll")?.({ target: el } as unknown as Event);
      assert.equal(layoutReads, 0, "programmatic pinned scroll must not trigger extra scrollHeight/clientHeight reads");
      dispose();
    });
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

test("lotesDeDeltas separates active frame queue from background queue and preserves order", () => {
  const applied: [string, string][] = [];
  let frameRun: (() => void) | null = null;
  let bgRun: (() => void) | null = null;
  const batches = lotesDeDeltas<FrameChunk>(
    (session, _ws, chunks) => applied.push([session, chunks.map((c) => ("text" in c ? c.text : "")).join("")]),
    (run) => { frameRun = run; return () => { frameRun = null; }; },
    (run) => run(),
    (session) => session === "active",
    (run) => { bgRun = run; return () => { bgRun = null; }; },
  );

  batches.meter("active", "w1", { text: "a1", author: null });
  batches.meter("bg1", "w1", { text: "b1-", author: null });
  batches.meter("bg2", "w1", { text: "c1-", author: null });
  batches.meter("bg1", "w1", { text: "b2", author: null });
  assert.notEqual(frameRun, null);
  assert.notEqual(bgRun, null);

  frameRun!();
  assert.deepEqual(applied, [["active", "a1"]]);
  assert.notEqual(bgRun, null, "background timer keeps running independently");

  batches.vaciarUno("bg1", "w1");
  assert.deepEqual(applied, [["active", "a1"], ["bg1", "b1-b2"]]);

  bgRun!();
  assert.deepEqual(applied, [["active", "a1"], ["bg1", "b1-b2"], ["bg2", "c1-"]]);

  batches.meter("active", "w1", { text: "x", author: null });
  batches.meter("bg1", "w1", { text: "y", author: null });
  batches.vaciar();
  assert.deepEqual(applied.slice(-2), [["active", "x"], ["bg1", "y"]]);
  assert.equal(frameRun, null);
  assert.equal(bgRun, null);
});

test("createChatBlocksCache matches uncached computation across streaming, tools and prepends", () => {
  const cached = createChatBlocksCache();
  const helpers: RawBlockHelpers = {
    isInterruption: (m) => m.role === "system" && m.meta === "fallo" && m.text === "Interrumpido.",
    systemStep: (m) => pasoDe(m.text),
  };
  const baseMsgs: Msg[] = [
    { role: "user", text: "q1" },
    { role: "agent", text: "a1", duration_ms: 10, turno: "t1" },
    { role: "system", meta: "task_launched", text: "sub", fromTask: { folder: "/p", task: "s1", title: "Sub", provider: "codex" } },
    { role: "user", text: "q2" },
    { role: "agent", text: "a2", duration_ms: 12, turno: "t2" },
    { role: "user", text: "q3" },
  ];
  const fullOnly = (msgs: readonly Msg[], busy: boolean) => createChatBlocksCache().build({
    msgs,
    activities: [],
    activityOwners: new Map(),
    busy,
    hasHandoff: false,
    mcpNoticeLabels,
    helpers,
  }, undefined);

  let prev = cached.build({ msgs: [...baseMsgs, { role: "agent", text: "part1" }], activities: [], activityOwners: new Map(), busy: true, hasHandoff: false, mcpNoticeLabels, helpers }, undefined);
  assert.deepEqual(prev, fullOnly([...baseMsgs, { role: "agent", text: "part1" }], true));

  const streamMsgs: Msg[] = [...baseMsgs, { role: "system", meta: "usó", text: "Read" }, { role: "agent", text: "part1 part2" }];
  prev = cached.build({ msgs: streamMsgs, activities: [], activityOwners: new Map(), busy: true, hasHandoff: false, mcpNoticeLabels, helpers }, prev);
  assert.deepEqual(prev, fullOnly(streamMsgs, true));

  const withQuota: Msg[] = [...baseMsgs, { role: "system", meta: "fallo", text: "quota", fallo: { clase: "cupo", detail: "limit" } }, { role: "system", meta: "cupo", text: "wait" }];
  prev = cached.build({ msgs: withQuota, activities: [], activityOwners: new Map(), busy: false, hasHandoff: false, mcpNoticeLabels, helpers }, prev);
  assert.deepEqual(prev, fullOnly(withQuota, false));

  const prepended: Msg[] = [{ role: "user", text: "older" }, ...streamMsgs];
  const afterPrepend = cached.build({ msgs: prepended, activities: [], activityOwners: new Map(), busy: true, hasHandoff: false, mcpNoticeLabels, helpers }, prev);
  assert.deepEqual(afterPrepend, fullOnly(prepended, true));
});

test("createLastSentAtCache reuses Map when only agent messages change", () => {
  const cached = createLastSentAtCache();
  const u1 = { role: "user", text: "Option A" };
  const a1 = { role: "agent", text: "Hello" };
  const first = cached([u1, a1], ["Queued"]);
  const second = cached([u1, { role: "agent", text: "Hello world" }], ["Queued"]);
  assert.equal(second, first);
  assert.deepEqual(second, lastSentAt([u1, { role: "agent", text: "Hello world" }], ["Queued"]));

  const third = cached([u1, { role: "agent", text: "Hello world" }, { role: "user", text: "Option B" }], ["Queued"]);
  assert.notEqual(third, first);
  assert.equal(third.get("Option B"), 2);
});

test("typingActivity tracks recent input and lotesDeDeltas preserves transform chunk order", () => {
  resetTypingActivity();
  assert.equal(isTypingActive(180, 1000), false);
  markTypingActivity(950);
  assert.equal(isTypingActive(180, 1050), true);
  assert.equal(isTypingActive(180, 1200), false);
  resetTypingActivity();

  let seq = 0;
  let frameRun: (() => void) | null = null;
  const events: string[] = [];
  const batches = lotesDeDeltas<FrameChunk>(
    (_session, _ws, chunks) => {
      for (const chunk of chunks) {
        if (chunk.kind === "delta") events.push(`d:${chunk.text}`);
        else if (chunk.kind === "transform") {
          chunk.apply([]);
          events.push(`t:${++seq}`);
        }
      }
    },
    (run) => { frameRun = run; return () => { frameRun = null; }; },
  );
  batches.meter("s1", "w1", { text: "hi", author: null });
  batches.meter("s1", "w1", { kind: "transform", apply: (m) => m });
  batches.meter("s1", "w1", { text: "!", author: null });
  frameRun!();
  assert.deepEqual(events, ["d:hi", "t:1", "d:!"]);
});
