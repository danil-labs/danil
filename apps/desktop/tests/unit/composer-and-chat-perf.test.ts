import assert from "node:assert/strict";
import test from "node:test";
import { createEffect, createRoot, createSignal } from "solid-js";
import { createComposerHeightSync } from "../../../../packages/features/chat/src/model/composerHeight.ts";
import { reuseUnchangedBlocks, sameBlock, sameShallowArray } from "../../../../packages/features/chat/src/model/blockStability.ts";
import { lotesDeDeltasAgrupados } from "../../../../packages/features/chat/src/model/deltaFrames.ts";
import type { PresentedActivityBlock } from "../../../../packages/features/chat/src/model/activityBlocks.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
import { highlightSpans } from "../../../../packages/ui/src/lib/taskMentions.ts";

function fakeTextarea(lineHeight = 20, maxLines = 4) {
  let value = "";
  let clientHeight = 40;
  let scrollHeight = 40;
  let styleHeight = "";
  const writes: string[] = [];

  const updateMetrics = () => {
    const lines = value === "" ? 1 : Math.max(1, value.split("\n").length);
    const natural = Math.max(40, lines * lineHeight + 20);
    if (styleHeight === "" || styleHeight === "auto") {
      clientHeight = 40;
      scrollHeight = natural;
    } else {
      const px = parseInt(styleHeight, 10) || 40;
      clientHeight = Math.min(px, maxLines * lineHeight + 20);
      scrollHeight = Math.max(clientHeight, natural);
    }
  };

  const style = {
    get height() { return styleHeight; },
    set height(v: string) {
      writes.push(v);
      styleHeight = v;
      updateMetrics();
    },
  };

  const el = {
    get value() { return value; },
    set value(v: string) {
      value = v;
      updateMetrics();
    },
    get clientHeight() { return clientHeight; },
    get offsetHeight() { return clientHeight; },
    get scrollHeight() { return scrollHeight; },
    style,
  };

  return { el: el as unknown as HTMLTextAreaElement, setValue: (v: string) => { el.value = v; }, writes };
}

test("composer height sync avoids style writes while typing on unchanged lines", () => {
  const { el, setValue, writes } = fakeTextarea();
  const sync = createComposerHeightSync();

  for (let i = 1; i <= 100; i++) {
    setValue("a".repeat(i));
    sync.sync(el);
  }
  assert.equal(writes.length, 0, "typing on one line should not touch style.height");

  setValue("a".repeat(100) + "\nb");
  sync.sync(el);
  assert.deepEqual(writes, ["60px"]);
  assert.equal(writes.includes("auto"), false, "growing must not write height=auto");

  for (let i = 1; i <= 40; i++) {
    setValue("a".repeat(100) + "\n" + "b".repeat(i + 1));
    sync.sync(el);
  }
  assert.equal(writes.length, 1, "typing on line 2 should not re-write style.height");

  setValue("a".repeat(20) + "\n" + "b".repeat(5) + "\nc\nd\ne\nf");
  sync.sync(el);
  writes.length = 0;
  setValue(el.value + "x");
  sync.sync(el);
  assert.equal(writes.length, 0, "capped height stops writing style.height");

  setValue("short");
  sync.sync(el);
  assert.equal(writes[0], "auto");
  assert.equal(writes.at(-1), "", "shrinking back to one line clears inline height");

  setValue("");
  writes.length = 0;
  sync.sync(el);
  assert.equal(writes.length, 0);

  setValue("one\ntwo");
  sync.sync(el, true);
  assert.equal(el.style.height, "60px");
});

test("reuseUnchangedBlocks preserves identity of unaffected blocks and invalidates changes", () => {
  const userMsg: Msg = { role: "user", text: "hi", clave: "u1:0" };
  const stepMsg: Msg = { role: "system", text: "Read", meta: "usó", paso: { clase: "leer", nombre: "Read", objetivo: "a.ts", detalle: null, corriendo: false, ok: true } };
  const histAnswer: Msg = { role: "agent", text: "done", clave: "a1:0", duration_ms: 1000 };
  const liveAnswer: Msg = { role: "agent", text: "partial", nativeMessageId: "m2" };

  const makeList = (liveMsg: Msg, histDuration = 1000, prependShift = 0): PresentedActivityBlock<Msg>[] => [
    { tipo: "msg", msg: userMsg, i: 0 + prependShift },
    {
      tipo: "pasos",
      pasos: [],
      i: 1 + prependShift,
      observedActivity: false,
      activity: {
        key: "historical:a1:0",
        anchor: null,
        anchorIndex: 1 + prependShift,
        active: false,
        outcome: "done",
        startConfirmed: false,
        startedAt: null,
        durationMs: histDuration,
        messages: [{ ...stepMsg, paso: { ...stepMsg.paso! } }],
        observation: null,
      },
    },
    { tipo: "trabajo", pasos: [], msg: histAnswer, i: 2 + prependShift, responseOnly: true },
    { tipo: "trabajo", pasos: [], msg: liveMsg, i: 3 + prependShift, responseOnly: true },
  ];

  const first = makeList(liveAnswer);
  const nextLive: Msg = { ...liveAnswer, text: "partial more" };
  const second = reuseUnchangedBlocks(first, makeList(nextLive), sameBlock);

  assert.equal(second[0], first[0]);
  assert.equal(second[1], first[1], "synthesized historical activity keeps reference when fields match");
  assert.equal(second[2], first[2]);
  assert.notEqual(second[3], first[3], "changed live block gets new object");
  assert.equal(sameShallowArray(first.slice(0, 3), second.slice(0, 3)), true);

  const equalPass = reuseUnchangedBlocks(second, makeList(nextLive), sameBlock);
  assert.equal(equalPass, second, "identical block pass reuses outer array");

  const withChangedHist = reuseUnchangedBlocks(second, makeList(nextLive, 1500), sameBlock);
  assert.notEqual(withChangedHist[1], second[1]);

  const withShift = reuseUnchangedBlocks(second, makeList(nextLive, 1000, 2), sameBlock);
  assert.notEqual(withShift[0], second[0]);
});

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

test("lotesDeDeltasAgrupados coalesces multiple sessions and flushes synchronously on vaciar", () => {
  const flushes: Array<readonly { session: string; count: number }[]> = [];
  const scheduled: Array<() => void> = [];
  let cancelled = 0;

  const batcher = lotesDeDeltasAgrupados(
    (lotes) => flushes.push(lotes.map((l) => ({ session: l.session, count: l.chunks.length }))),
    (run) => {
      scheduled.push(run);
      return () => { cancelled++; };
    },
  );

  batcher.meter("t1", "ws", { text: "a", author: null });
  batcher.meter("t2", "ws", { text: "b", author: null });
  batcher.meter("t1", "ws", { text: "c", author: null });
  batcher.meter("t3", "ws", { text: "d", author: null });
  assert.equal(scheduled.length, 1);

  scheduled[0]!();
  assert.equal(flushes.length, 1);
  assert.deepEqual(flushes[0], [
    { session: "t1", count: 2 },
    { session: "t2", count: 1 },
    { session: "t3", count: 1 },
  ]);

  batcher.meter("t1", "ws", { text: "e", author: null });
  batcher.vaciar();
  assert.equal(flushes.length, 2);
  assert.ok(cancelled >= 1);
  assert.deepEqual(flushes[1], [{ session: "t1", count: 1 }]);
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
