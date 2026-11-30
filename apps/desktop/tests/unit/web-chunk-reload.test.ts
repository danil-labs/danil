/**
 * The guard of the web boot (`packages/shell/src/web/chunk-reload.ts`): a chunk the edge does not
 * serve yet reloads the page once, a second failure inside the window leaves the error to the page,
 * a boot that gets through clears the marker, and nothing else reloads.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHUNK_RELOAD_KEY, CHUNK_RELOAD_WINDOW_MS, chunkReloadGuard, isChunkLoadError } from "../../../../packages/shell/src/web/chunk-reload.ts";

const gone = (asset = "phrases-BaydDVdk.js") => new TypeError(`Failed to fetch dynamically imported module: https://app.danil.ai/assets/${asset}`);

/** The tab's `sessionStorage`: it survives the reload, each page load gets a new guard over it. */
function tab() {
  const data = new Map<string, string>();
  const clock = { now: 1_000_000 };
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const load = () => {
    const reloads: number[] = [];
    const guard = chunkReloadGuard({ store: () => store, now: () => clock.now, reload: () => reloads.push(clock.now) });
    return { guard, reloads };
  };
  return { data, clock, load };
}

test("the first chunk that does not arrive reloads the page once and records when", () => {
  const { data, clock, load } = tab();
  const page = load();
  assert.equal(page.guard.chunkFailed(gone()), true, "the failure is handled: the import does not reject into the page");
  assert.deepEqual(page.reloads, [clock.now]);
  assert.equal(data.get(CHUNK_RELOAD_KEY), String(clock.now));
  assert.equal(page.guard.reloading(), true);

  clock.now += 5;
  assert.equal(page.guard.chunkFailed(gone("BillingPage-x.js")), true, "another chunk of the same boot stays quiet while the page reloads");
  assert.equal(page.reloads.length, 1, "still one reload");
  assert.equal(data.get(CHUNK_RELOAD_KEY), String(clock.now - 5));
});

test("a second failure inside the window does not reload: the page shows its error", () => {
  const { data, clock, load } = tab();
  load().guard.chunkFailed(gone());
  const marker = data.get(CHUNK_RELOAD_KEY);

  clock.now += 2_000;
  const afterReload = load();
  assert.equal(afterReload.guard.chunkFailed(gone()), false, "the import rejects and the page shows its error");
  assert.deepEqual(afterReload.reloads, []);
  assert.equal(afterReload.guard.reloading(), false);
  assert.equal(data.get(CHUNK_RELOAD_KEY), marker, "the marker keeps the first reload");

  clock.now += CHUNK_RELOAD_WINDOW_MS - 2_001;
  assert.equal(load().guard.chunkFailed(gone()), false, "the last millisecond of the window still counts");

  clock.now += 1;
  const later = load();
  assert.equal(later.guard.chunkFailed(gone()), true, "once the window is over, a failure may reload again");
  assert.equal(later.reloads.length, 1);
});

test("a boot that gets through clears the marker, and that page no longer reloads by itself", () => {
  const { data, clock, load } = tab();
  load().guard.chunkFailed(gone());

  clock.now += 1_500;
  const healed = load();
  healed.guard.bootSucceeded();
  assert.equal(data.has(CHUNK_RELOAD_KEY), false, "the next deploy can heal again");

  assert.equal(healed.guard.chunkFailed(gone("AccountMachines-x.js")), false, "after the boot a chunk failure goes to whoever asked for it");
  assert.deepEqual(healed.reloads, [], "a booted page never reloads by itself: no loop with a chunk loaded after the boot");
  assert.equal(data.has(CHUNK_RELOAD_KEY), false);

  clock.now += 3_000;
  const nextDeploy = load();
  assert.equal(nextDeploy.guard.chunkFailed(gone("main-new.js")), true, "a later deploy, even inside the old window, reloads once more");
  assert.equal(nextDeploy.reloads.length, 1);
});

test("with the app on screen a gone chunk goes to the update notice, not to a reload", () => {
  const { data, load } = tab();
  const page = load();
  const notices: string[] = [];
  page.guard.bootSucceeded(() => (notices.push("stale"), true));
  assert.equal(page.guard.chunkFailed(gone()), true, "the notice took it");
  assert.deepEqual(notices, ["stale"]);
  assert.deepEqual(page.reloads, []);
  assert.equal(data.has(CHUNK_RELOAD_KEY), false);

  const quiet = load();
  quiet.guard.bootSucceeded(() => false);
  assert.equal(quiet.guard.chunkFailed(gone()), false, "a notice that cannot show yet leaves the error to the page");
  assert.deepEqual(quiet.reloads, []);
});

test("a page that is already reloading is not a boot that got through", () => {
  const { data, clock, load } = tab();
  const page = load();
  page.guard.chunkFailed(gone());
  page.guard.bootSucceeded();
  assert.equal(data.get(CHUNK_RELOAD_KEY), String(clock.now), "the marker stays for the next load");
  assert.equal(page.guard.chunkFailed(gone()), true, "and the page keeps reloading quietly");
  assert.equal(page.reloads.length, 1);
});

test("a module that throws while it runs is not a chunk: nothing reloads", () => {
  const { data, load } = tab();
  const page = load();
  for (const error of [new ReferenceError("x is not defined"), new TypeError("Cannot read properties of undefined (reading 'default')"), new SyntaxError("Unexpected token '<'"), undefined, null, {}]) {
    assert.equal(page.guard.chunkFailed(error), false, String(error));
  }
  assert.deepEqual(page.reloads, []);
  assert.equal(data.has(CHUNK_RELOAD_KEY), false);

  const notices: string[] = [];
  page.guard.bootSucceeded(() => (notices.push("stale"), true));
  assert.equal(page.guard.chunkFailed(new ReferenceError("x is not defined")), false);
  assert.deepEqual(notices, [], "nor does it say there is a new version");
});

test("without sessionStorage it cannot count reloads, so it does not reload", () => {
  const throwing = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  const reloads: number[] = [];
  const blocked = chunkReloadGuard({ store: throwing, now: () => 1, reload: () => reloads.push(1) });
  assert.equal(blocked.chunkFailed(gone()), false);
  const full = chunkReloadGuard({ store: () => ({ getItem: () => null, setItem: throwing, removeItem: throwing }), now: () => 1, reload: () => reloads.push(1) });
  assert.equal(full.chunkFailed(gone()), false, "a marker that cannot be written is no guard");
  assert.doesNotThrow(() => blocked.bootSucceeded());
  assert.deepEqual(reloads, []);
});

test("each browser's words for a chunk that did not arrive", () => {
  for (const message of [
    "Failed to fetch dynamically imported module: https://app.danil.ai/assets/main-x.js",
    "error loading dynamically imported module: https://app.danil.ai/assets/main-x.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/main-x.css",
  ]) {
    assert.equal(isChunkLoadError(new TypeError(message)), true, message);
    assert.equal(isChunkLoadError(message), true, `${message} (as a string)`);
  }
  assert.equal(isChunkLoadError(new Error("Failed to fetch")), false, "a failed fetch of the API is not a chunk");
  assert.equal(isChunkLoadError({ message: 42 }), false);
});
