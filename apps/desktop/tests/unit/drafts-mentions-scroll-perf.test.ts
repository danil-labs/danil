import assert from "node:assert/strict";
import test from "node:test";
import { createEffect, createRoot, createSignal } from "solid-js";
import { seguirElFondo } from "../../../../packages/features/chat/src/model/paste-follow.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
import { highlightSpans } from "../../../../packages/ui/src/lib/taskMentions.ts";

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
