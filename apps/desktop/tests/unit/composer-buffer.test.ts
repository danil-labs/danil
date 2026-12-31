import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { lotesDeDeltas, type FrameChunk } from "../../../../packages/features/chat/src/model/deltaFrames.ts";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store.ts";
import {
  createChatComposerBuffer,
  isSpecialComposerText,
} from "../../../../packages/features/chat/src/screens/chat-composer-buffer.ts";
import { saveBeforeReload } from "../../../../packages/ui/src/lib/new-version.ts";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

function setupBuffer(opts: { debounceMs?: number } = {}) {
  const inputs: { value: string; inputType?: string }[] = [];
  const flushes: { key: string; value: string }[] = [];
  const el = { value: "" } as unknown as HTMLTextAreaElement;

  const ctx = createRoot((dispose) => {
    const [input, setInput] = createSignal("");
    const [conversation, setConversation] = createSignal("s1");
    const [draftKey, setDraftKey] = createSignal("draft:s1");

    const buf = createChatComposerBuffer({
      input,
      conversation,
      draftKey,
      getElement: () => el,
      debounceMs: opts.debounceMs ?? 60,
      onInput: (value, inputType) => {
        inputs.push({ value, inputType });
        setInput(value);
      },
      onFlushDraft: (key, value) => {
        flushes.push({ key, value });
      },
    });

    return { buf, dispose, el, input, setConversation, setDraftKey, setInput };
  });

  return { ...ctx, flushes, inputs };
}

test("plain typing stays buffered without firing onInput per keystroke and flushes on debounce or manual flush", async () => {
  const f = setupBuffer({ debounceMs: 50 });
  try {
    assert.equal(f.buf.hasText(), false);

    // Character-by-character plain typing stages without calling onInput
    for (const partial of ["h", "ho", "hol", "hola"]) {
      f.el.value = partial;
      assert.equal(f.buf.needsSync(partial, false, "insertText", false), false);
      f.buf.stage(partial);
    }
    assert.equal(f.inputs.length, 0, "plain keystrokes must not call onInput");
    assert.equal(f.buf.hasText(), true, "hasText flips on first non-whitespace character");
    assert.equal(f.buf.read(), "hola");

    // Manual flush (before send) commits synchronously
    assert.equal(f.buf.flush(), true);
    assert.deepEqual(f.inputs, [{ value: "hola", inputType: undefined }]);
    assert.equal(f.input(), "hola");
    assert.equal(f.buf.flush(), false, "second flush when clean is a no-op");

    // Debounce flush after pause
    f.el.value = "hola mundo";
    f.buf.stage("hola mundo");
    assert.equal(f.inputs.length, 1);
    await sleep(90);
    assert.equal(f.inputs.length, 2);
    assert.equal(f.input(), "hola mundo");
  } finally {
    f.dispose();
  }
});

test("switching conversations flushes dirty buffer to previous draftKey and clears DOM even when both inputs are empty", () => {
  const f = setupBuffer({ debounceMs: 500 });
  try {
    f.el.value = "borrador sin guardar";
    f.buf.stage("borrador sin guardar");
    assert.equal(f.inputs.length, 0);

    // Switch to another session whose committed draft input is also ""
    f.setConversation("s2");
    f.setDraftKey("draft:s2");

    assert.deepEqual(f.flushes, [{ key: "draft:s1", value: "borrador sin guardar" }]);
    assert.equal(f.el.value, "", "textarea DOM clears for the new session even when both drafts are empty");
    assert.equal(f.buf.hasText(), false);
  } finally {
    f.dispose();
  }
});

test("special markers (@, /, !) sync immediately and exiting special mode commits once back to plain", () => {
  assert.equal(isSpecialComposerText("plain text"), false);
  assert.equal(isSpecialComposerText("hola @"), true);
  assert.equal(isSpecialComposerText("/plan"), true);
  assert.equal(isSpecialComposerText("!ls"), true);

  const f = setupBuffer({ debounceMs: 500 });
  try {
    f.el.value = "hola ";
    f.buf.stage("hola ");
    assert.equal(f.inputs.length, 0);

    // Typing @ triggers immediate sync
    assert.equal(f.buf.needsSync("hola @", false, "insertText", false), true);
    f.buf.commit("hola @", "insertText");
    assert.equal(f.inputs.length, 1);
    assert.equal(f.buf.isTrackingCaret(), true);

    // Deleting @ returns to plain text and commits ONCE so special mode turns off immediately
    assert.equal(f.buf.needsSync("hola ", false, "deleteContentBackward", false), true);
    f.buf.commit("hola ", "deleteContentBackward");
    assert.equal(f.inputs.length, 2);
    assert.equal(f.buf.isTrackingCaret(), false);

    // Subsequent plain typing is buffered again
    assert.equal(f.buf.needsSync("hola mundo", false, "insertText", false), false);
    f.buf.stage("hola mundo");
    assert.equal(f.inputs.length, 2);
  } finally {
    f.dispose();
  }
});

test("clear(), external input updates, and saveBeforeReload keep buffer and DOM consistent", () => {
  const f = setupBuffer({ debounceMs: 500 });
  try {
    f.el.value = "borrador";
    f.buf.stage("borrador");
    f.buf.clear();
    assert.equal(f.el.value, "");
    assert.equal(f.buf.hasText(), false);
    assert.equal(f.buf.read(), "");

    // External update overwrites staged text
    f.el.value = "viejo";
    f.buf.stage("viejo");
    f.setInput("/btw ");
    assert.equal(f.el.value, "/btw ");
    assert.equal(f.buf.hasText(), true);
    assert.equal(f.buf.isTrackingCaret(), true);

    // saveBeforeReload flushes dirty buffer
    f.setInput("");
    f.el.value = "texto pendiente";
    f.buf.stage("texto pendiente");
    saveBeforeReload();
    assert.equal(f.input(), "texto pendiente");
  } finally {
    f.dispose();
  }
});

test("createThreadsStore batches delta, tool, command_output, and tool_done via frame queue", () => {
  const f = createRoot((dispose) => {
    const store = createThreadsStore({
      scope: { workspace: () => "W", generation: () => 1, paged: () => false },
      activeSession: () => "s1",
      project: () => "p1",
      invoke: async <T>() => ({ turns: [], provider: "codex" }) as unknown as T,
      route: () => undefined,
      liveThreads: () => new Set(["W/s1"]),
    });
    return { store, dispose };
  });

  try {
    const meta = { author: null };
    f.store.beginActivity("s1", 1000);
    f.store.acceptSession("s1", { provider: "codex", turns: [{ id: "u1", role: "user", text: "hi" }] } as never, false, 1);

    f.store.event({ kind: "delta", session: "s1", text: "working...", meta: null } as never, meta);
    f.store.event({ kind: "tool", session: "s1", id: "tool-1", text: "Read", target: "a.ts" } as never, meta);
    f.store.event({ kind: "command_output", session: "s1", text: "ok\n", meta: "command_output" } as never, meta);
    f.store.event({ kind: "tool_done", session: "s1", id: "tool-1", text: "Read", ok: true } as never, meta);

    assert.equal(f.store.rows().s1.vivo.length, 0, "events coalesce in the frame batcher before next frame flush");

    f.store.flush();
    assert.equal(f.store.messages().some((m) => m.meta === "command_output" && m.text === "ok\n"), true);
    assert.equal(f.store.messages().some((m) => m.text === "working..."), true);
    assert.equal(f.store.rows().s1.vivo.some((r) => r.paso?.ok === true), true);
  } finally {
    f.dispose();
  }
});

test("lotesDeDeltas default scheduler flushes live on the next frame", async () => {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const prevDoc = globalThis.document;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  (globalThis as Record<string, unknown>).document = { visibilityState: "visible" };

  const applied: string[] = [];
  const batches = lotesDeDeltas<FrameChunk>((_s, _w, chunks) => {
    applied.push(chunks.map((c) => ("text" in c ? c.text : "tx")).join(""));
  });
  try {
    batches.meter("s1", "w1", { text: "chunk", author: null });
    await sleep(80);
    assert.deepEqual(applied, ["chunk"], "live stream renders on its frame cadence");
  } finally {
    batches.vaciar();
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCancelRaf;
    (globalThis as Record<string, unknown>).document = prevDoc;
  }
});

test("a hidden window applies the open stream four times per second, in order and without losing text", async () => {
  const prevDoc = globalThis.document;
  (globalThis as Record<string, unknown>).document = { visibilityState: "hidden" };
  const applied: string[] = [];
  const batches = lotesDeDeltas<FrameChunk>((_s, _w, chunks) => {
    applied.push(chunks.map((c) => ("text" in c ? c.text : "tx")).join(""));
  });
  try {
    batches.meter("s1", "w1", { text: "a", author: null });
    await sleep(100);
    batches.meter("s1", "w1", { text: "b", author: null });
    assert.deepEqual(applied, [], "nothing is painted at the old 50 ms cadence");
    await sleep(250);
    assert.deepEqual(applied, ["ab"]);
  } finally {
    batches.vaciar();
    (globalThis as Record<string, unknown>).document = prevDoc;
  }
});
