/**
 * The web window mounts the app with what `GET /v1/identity/sessions` says: `GET /v1/identity/me`
 * only brings the display name and email, so a slow `me` does not hold the first render. Mounts
 * `dist-web/`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { appMounted, oneWorkspaceEdge } from "../helpers/web-app-edge.mjs";

test("the app mounts while identity/me is still pending, and a late me breaks nothing", async (t) => {
  const own = globalThis.fetch;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let pending = 0;
  // `withSessions` derives the session set from `me` inside the edge; only the window's own `me` reads reach this wrapper.
  const edge = oneWorkspaceEdge();
  globalThis.fetch = Object.assign(async (input, init) => {
    if (new URL(String(input?.url ?? input), "http://localhost/").pathname === "/v1/identity/me") {
      pending += 1;
      await held;
    }
    return edge(input, init);
  }, { __jsdomApp: true });
  let w;
  t.after(() => {
    release();
    w?.dispatchEvent(new w.Event("pagehide"));
    globalThis.fetch = own;
  });
  const app = await boot("listo", "web-mount-before-me", {}, undefined, {}, {
    web: true,
    beforeImport: (win) => { w = win; },
  });
  await waitFor(() => appMounted(w), "the app mounts without identity/me", 15_000);
  assert.ok(pending >= 1, "identity/me was asked for and is still unanswered");
  release();
  await sleep(300);
  assert.ok(appMounted(w), "the app stays mounted once identity/me answers");
  assert.deepEqual(app.failures, []);
});
