import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
import { DRAFTS_KEPT_KEY } from "../../../../packages/features/drafts/src/queries/store.ts";
import { saveBeforeReload } from "../../../../packages/ui/src/lib/new-version.ts";

function fixture(prepareAttachments: (paths: string[], project: string) => Promise<string[]> = async paths => paths) {
  return createRoot(dispose => {
    const [key, setKey] = createSignal("draft:p1");
    let workspace = "A", generation = 1;
    const store = createDraftsStore({ key, workspace: () => workspace, generation: () => generation, project: () => "p1",
      projects: () => [{ id: "p1", sources: ["root"] }] as never, sources: () => [{ id: "root" }, { id: "extra" }] as never, prepareAttachments });
    return { store, setKey, dispose, switchWorkspace: (id: string) => { workspace = id; generation++; store.reset(); } };
  });
}
test("drafts survive view changes and promote to a real session", () => {
  const f = fixture(); f.store.changeText("first"); f.store.replaceFiles(["a"]);
  f.setKey("other"); assert.equal(f.store.input(), ""); f.store.changeText("second");
  f.setKey("draft:p1"); assert.equal(f.store.input(), "first"); f.store.promote("draft:p1", "session");
  f.setKey("session"); assert.equal(f.store.input(), "first"); assert.deepEqual(f.store.files(), ["a"]);
  assert.equal(f.store.peek("draft:p1"), undefined); f.store.drop("session"); assert.equal(f.store.input(), ""); f.dispose();
});
test("changing folder carries what was written, but never over another folder's draft", () => {
  const f = fixture(); f.store.changeText("for A"); f.store.replaceFiles(["a"]);
  f.store.carry("draft:p1", "draft:p2");
  f.setKey("draft:p2"); assert.equal(f.store.input(), "for A"); assert.deepEqual(f.store.files(), ["a"]);
  assert.equal(f.store.peek("draft:p1"), undefined);
  f.setKey("draft:p1"); f.store.changeText("half written");
  f.store.carry("draft:p1", "draft:p2");
  assert.equal(f.store.input(), "half written");
  f.setKey("draft:p2"); assert.equal(f.store.input(), "for A"); assert.deepEqual(f.store.files(), ["a"]);
  f.store.carry("draft:p2", "draft:p2"); assert.equal(f.store.input(), "for A"); f.dispose();
});
test("recipient insertion, typing, undo and redo preserve reference ranges", () => {
  const f = fixture(); f.store.changeText("@"); f.store.recipient("architect", "@architect", { kind: "@", from: 0, to: 1, query: "" });
  const before = f.store.current(); assert.equal(before.recipients?.length, 1);
  f.store.changeText(before.input + " hello"); assert.equal(f.store.history(false), true);
  assert.equal(f.store.input(), before.input); assert.equal(f.store.current().recipients?.length, 1);
  assert.equal(f.store.history(true), true); assert.equal(f.store.input(), before.input + " hello"); f.dispose();
});
test("source membership differentiates inherited, pending and already sent material", () => {
  const f = fixture(); f.store.addSource("root"); assert.deepEqual(f.store.sourceIds(), []);
  f.store.addSource("extra"); f.store.addSource("extra"); assert.deepEqual(f.store.sourceIds(), ["extra"]);
  f.store.removeSource("root"); assert.deepEqual(f.store.excludedSourceIds(), ["root"]);
  f.store.addSource("root"); assert.deepEqual(f.store.excludedSourceIds(), []);
  f.store.sentSources("draft:p1", ["extra"]); f.store.acceptSources(["extra"]); f.store.addSource("extra");
  assert.deepEqual(f.store.sourceIds(), []); assert.deepEqual(f.store.context().map(source => source.id), ["root", "extra"]); f.dispose();
});
test("failed send restores files but does not overwrite newer text", () => {
  const f = fixture(); f.store.changeText("old"); f.store.replaceFiles(["a", "b"]); f.store.takeFiles("draft:p1", ["a"]);
  f.store.changeText("new"); f.store.restoreFailed("draft:p1", { text: "old" }, ["a"]);
  assert.equal(f.store.input(), "new"); assert.deepEqual(f.store.files(), ["a", "b"]);
  f.store.changeText(""); f.store.restoreFailed("draft:p1", { text: "old" }, ["a"]); assert.equal(f.store.input(), "old"); f.dispose();
});
test("configuration preserves manually chosen mode across model changes", () => {
  const f = fixture(); const config = { agent: "codex", surface: "codex", model: "model", effort: "high", mode: "ask" };
  f.store.configure(config); f.store.configure({ ...config, model: "new", mode: undefined });
  assert.equal(f.store.current().configuration?.mode, "ask"); f.dispose();
});

test("a context transition resets drafts and rejects attachments even when the workspace id is unchanged", async () => {
  let resolve!: (value: string[]) => void;
  const f = fixture(() => new Promise(done => { resolve = done; }));
  f.store.changeText("Private draft");
  const pending = f.store.addFiles(["private-source"]);
  f.switchWorkspace("A");
  resolve(["private-attachment"]);
  await pending;
  assert.equal(f.store.input(), "");
  assert.deepEqual(f.store.files(), []);
  f.dispose();
});

test("a reload toward a new version keeps the drafts of the workspace and the next load takes them back once", () => {
  const data = new Map<string, string>();
  const keep = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  const [workspace, setWorkspace] = createSignal<string | null>("A");
  const make = () => createRoot(dispose => ({ dispose, store: createDraftsStore({ key: () => "task-1", workspace, generation: () => 1, project: () => "p1",
    projects: () => [], sources: () => [], prepareAttachments: async paths => paths, keep }) }));

  const before = make();
  before.store.changeText("hola equipo"); before.store.replaceFiles(["a.png"]);
  before.store.changeTextAt("empty", "  ");
  saveBeforeReload();
  const saved = JSON.parse(data.get(DRAFTS_KEPT_KEY) ?? "null");
  assert.deepEqual(Object.keys(saved.drafts), ["task-1"], "only what a reload would lose");
  assert.equal(saved.drafts["task-1"].mentionHistory, undefined, "the undo history stays behind");
  before.dispose(); before.store.dispose();

  // The next load: the workspace is not known yet, then it is.
  setWorkspace(null);
  const after = make();
  assert.equal(after.store.input(), "");
  setWorkspace("A");
  assert.equal(after.store.input(), "hola equipo");
  assert.deepEqual(after.store.files(), ["a.png"]);
  assert.equal(data.has(DRAFTS_KEPT_KEY), false, "taken back once");
  after.dispose(); after.store.dispose();

  // Another workspace never receives them.
  data.set(DRAFTS_KEPT_KEY, JSON.stringify({ workspace: "B", drafts: { "task-1": { input: "de B", sourceIds: [], excludedSourceIds: [], archivos: [] } } }));
  const other = make();
  assert.equal(other.store.input(), "");
  other.dispose(); other.store.dispose();
  saveBeforeReload();
  assert.equal(JSON.parse(data.get(DRAFTS_KEPT_KEY) ?? "null").workspace, "B", "a disposed store saves nothing over it");
});
