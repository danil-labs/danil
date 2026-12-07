/**
 * The guard of the web boot (`packages/shell/src/web/chunk-reload.ts`): a chunk the edge does not
 * serve yet reloads the page once, a second failure inside the window leaves the error to the page,
 * a load that declined never reloads by itself, one deploy reloads at most once until a boot gets
 * through, a boot that gets through clears the marker, and nothing else reloads.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHUNK_RELOAD_KEY, chunkReloadGuard, isChunkLoadError } from "../../../../packages/shell/src/web/chunk-reload.ts";
import { newBuild, noticeMounted, noticeStaleChunk, setNewBuild, updateNoticeReady } from "../../../../packages/session/src/update-state.ts";

const gone = (asset = "phrases-BaydDVdk.js") => new TypeError(`Failed to fetch dynamically imported module: https://app.danil.ai/assets/${asset}`);
const DEPLOY = "/assets/web-DMVzFu88.js";
const NEXT_DEPLOY = "/assets/web-Nq81xYzA.js";

/** The tab's `sessionStorage`: it survives the reload, each page load gets a new guard over it. */
function tab() {
  const data = new Map<string, string>();
  const clock = { now: 1_000_000 };
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  /** One page load of the deploy whose entry is `build`. */
  const load = (build = DEPLOY) => {
    const reloads: number[] = [];
    const guard = chunkReloadGuard({ store: () => store, now: () => clock.now, reload: () => reloads.push(clock.now), build });
    return { guard, reloads };
  };
  return { data, clock, load };
}

test("a load that declined never reloads by itself, not even when its retries outlive the window", () => {
  const { data, clock, load } = tab();
  load().guard.chunkFailed(gone());
  const marker = data.get(CHUNK_RELOAD_KEY);

  // Another deploy landed in between, so only the window stops it: what keeps it from reloading later is that it declined.
  clock.now += 2_000;
  const declined = load(NEXT_DEPLOY);
  assert.equal(declined.guard.chunkFailed(gone("main-app.js")), false);
  for (const wait of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]) {
    clock.now += wait;
    assert.equal(declined.guard.chunkFailed(gone("main-app.js")), false, `an in-page retry ${wait} ms later`);
  }
  assert.deepEqual(declined.reloads, [], "the reviewer's loop: a retry past 60 s used to reload and write a new marker");
  assert.equal(data.get(CHUNK_RELOAD_KEY), marker);
});

test("one deploy reloads by itself at most once until a boot gets through", () => {
  const { clock, load } = tab();
  load().guard.chunkFailed(gone());

  clock.now += 10 * 60_000;
  const sameDeploy = load();
  assert.equal(sameDeploy.guard.chunkFailed(gone()), false, "long after the window, the same deploy still does not reload again");
  assert.deepEqual(sameDeploy.reloads, []);

  const nextDeploy = load(NEXT_DEPLOY);
  assert.equal(nextDeploy.guard.chunkFailed(gone()), true, "a new deploy heals once more");
  assert.equal(nextDeploy.reloads.length, 1);
});

test("a page that is already reloading is not a boot that got through", () => {
  const { data, clock, load } = tab();
  const page = load();
  page.guard.chunkFailed(gone());
  page.guard.bootSucceeded();
  assert.equal(data.get(CHUNK_RELOAD_KEY), `${clock.now} ${DEPLOY}`, "the marker stays for the next load");
  assert.equal(page.guard.chunkFailed(gone()), true, "and the page keeps reloading quietly");
  assert.equal(page.reloads.length, 1);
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

test("the update notice counts its copies: the session gate leaving does not hide the window's", () => {
  const gate = noticeMounted();
  const layer = noticeMounted();
  gate();
  assert.equal(updateNoticeReady(), true, "the window's notice is still on screen");
  assert.equal(noticeStaleChunk(), true);
  assert.equal(newBuild(), "stale");

  layer();
  setNewBuild(null);
  assert.equal(updateNoticeReady(), false);
  assert.equal(noticeStaleChunk(), false, "with no notice on screen the failure goes to whoever asked for the chunk");
  assert.equal(newBuild(), "stale", "and the notice says it as soon as one mounts");
  setNewBuild(null);
});
