/** A7: un rebote de `harness:workspace` con el mismo workspace no tira los `task_history` ya leídos. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/task-histories-fixture.ts");
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("A7: a harness:workspace bounce keeps task histories and only asks again for the ones that failed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danil-task-histories-"));
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true, writable: true });
  try {
    await build({ configFile: false, logLevel: "silent", resolve: { conditions: ["browser"] },
      build: { outDir: dir, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" } } });
    const { createRoot, confirmWorkspaceSelection, setMachineRoute, createTaskHistories } = await import(pathToFileURL(join(dir, "fixture.mjs")));
    const bounce = () => window.dispatchEvent(new Event("harness:workspace"));
    confirmWorkspaceSelection("w1", "ctx_A");
    bounce();
    const asked = [];
    let failing = new Set(["t2"]);
    setMachineRoute(async (command, args) => {
      assert.equal(command, "task_history");
      asked.push(args.id);
      if (failing.has(args.id)) throw { what: "machine_off" };
      return { id: args.id, tree: [] };
    });
    const rows = [{ id: "t1", updated_at: 1 }, { id: "t2", updated_at: 1 }, { id: "t3", updated_at: 1 }];
    let histories;
    const dispose = createRoot((dispose) => {
      [histories] = createTaskHistories(() => "p", () => rows);
      return dispose;
    });
    await settle();
    assert.deepEqual([...asked].sort(), ["t1", "t2", "t3"]);
    assert.deepEqual([...histories().keys()].sort(), ["t1", "t3"]);

    failing = new Set();
    bounce();
    await settle();
    assert.deepEqual(asked.slice(3), ["t2"], "same workspace: only the failed history is asked again");
    assert.deepEqual([...histories().keys()].sort(), ["t1", "t2", "t3"]);
    for (let i = 0; i < 10; i++) bounce();
    await settle();
    assert.equal(asked.length, 4, "bounces without failures ask nothing");

    confirmWorkspaceSelection("w2", "ctx_A");
    bounce();
    await settle();
    assert.deepEqual(asked.slice(4).sort(), ["t1", "t2", "t3"], "a real move asks everything again");
    dispose();
    setMachineRoute(null);
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else delete globalThis.window;
    await rm(dir, { recursive: true, force: true });
  }
});
