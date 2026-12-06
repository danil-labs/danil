/**
 * A build deployed after the tab loaded is offered, not imposed: the notice asks
 * and «Para después» keeps the tab. A chunk the deploy removed reloads only when
 * no app is on screen yet (`web-chunk-reload-mount.test.mjs`); with the app mounted
 * it brings the notice back. Mounts `dist-web/`.
 *
 * The build is the id `index.html` carries (`<meta name="danil-build">`), never the
 * page's tags: the app adds stylesheets to `<head>` while it runs and the served page
 * has none, so comparing tags offered a «new version» on every return to the tab.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { boot, distWeb, sleep } from "../helpers/jsdom-app.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { appMounted, oneWorkspaceEdge } from "../helpers/web-app-edge.mjs";

const base = `/${(process.env.TERMINUS_WEB_BASE ?? "terminus").replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
const pageUrl = new URL(base, "http://localhost").href;
const pageWith = (build) => `<!doctype html><html><head><meta name="danil-build" content="${build}" /><script type="module" src="${base}assets/web-new.js"></script></head></html>`;
/** What the edge serves for this build: the built `index.html`, without the stylesheets the app adds. */
const served = readFileSync(join(distWeb, "index.html"), "utf8");

async function open(t) {
  const own = globalThis.fetch;
  const page = { html: null };
  globalThis.fetch = oneWorkspaceEdge((url) => (url.href === pageUrl && page.html ? new Response(page.html, { status: 200 }) : null));
  let w;
  t.after(() => {
    w?.dispatchEvent(new w.Event("pagehide"));
    globalThis.fetch = own;
  });
  const app = await boot("listo", "web-stale-chunk", {}, undefined, {}, {
    web: true,
    beforeImport: (win) => {
      w = win;
    },
  });
  // The app itself, not the session gate: only then is the boot over and a gone chunk a stale tab.
  await waitFor(() => appMounted(w), "the app mounts", 15_000);
  await sleep(300);
  const notice = () => w.document.querySelector("[data-web-update]");
  const check = async () => {
    Object.defineProperty(w.document, "visibilityState", { value: "visible", configurable: true });
    w.document.dispatchEvent(new w.Event("visibilitychange"));
    await sleep(100);
  };
  return { app, w, page, notice, check };
}

test("a new build is offered, a gone chunk asks, and «Para después» keeps the tab", async (t) => {
  const { app, w, page, notice, check } = await open(t);
  // The running page has stylesheets the served HTML does not (the app adds them as it loads).
  const sheet = w.document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = `${base}assets/chat-added.css`;
  w.document.head.append(sheet);
  assert.ok(!/rel="stylesheet"/.test(served), "the served page brings no stylesheet");
  page.html = served;
  await check();
  await check();
  assert.equal(notice(), null, "the same build says nothing, however many times the tab comes back");

  page.html = served.replace(/<meta name="danil-build"[^>]*>/, "");
  await check();
  assert.equal(notice(), null, "another app's page, like the sign-in, is not an update");

  page.html = pageWith("aaaaaaaaaaaaaaaaaaaa");
  await check();
  assert.match(notice()?.textContent ?? "", /Nueva versión de esta página/);

  w.document.querySelector("[data-web-update-later]").click();
  await sleep(50);
  assert.equal(notice(), null, "«Para después» closes it");
  await check();
  assert.equal(notice(), null, "the build already postponed does not ask again");
  assert.ok(!app.failures.some((f) => /navigation/i.test(f)), "nothing reloads the page");

  const preloadError = (payload) => Object.assign(new w.Event("vite:preloadError", { cancelable: true }), { payload });
  const threw = preloadError(new ReferenceError("boom is not defined"));
  w.dispatchEvent(threw);
  await sleep(50);
  assert.equal(threw.defaultPrevented, false, "a module that throws is not a gone chunk");
  assert.equal(notice(), null, "and is no new version");

  const event = preloadError(new TypeError(`Failed to fetch dynamically imported module: ${pageUrl}assets/gone-0000.js`));
  w.dispatchEvent(event);
  await sleep(50);
  assert.equal(event.defaultPrevented, true, "the failed chunk is handled");
  assert.ok(notice(), "a chunk gone brings the notice back");
  assert.equal(w.sessionStorage.getItem("terminus.web.reloaded-at"), null, "no forced reload");
  w.document.querySelector("[data-web-update-later]").click();
  await sleep(50);

  page.html = pageWith("bbbbbbbbbbbbbbbbbbbb");
  await check();
  assert.ok(notice(), "a newer deploy asks again");

  w.document.querySelector("[data-web-update-reload]").click();
  await sleep(50);
  assert.ok(app.failures.some((f) => /navigation/i.test(f)), `«Recarga ahora» reloads: ${app.failures.join(" | ")}`);
});
