/**
 * Right after a deploy the new page can ask for a chunk the edge does not serve yet
 * (2026-11-30: `/assets/phrases-BaydDVdk.js` for about a minute). While the web boots,
 * that reloads the page once; the same failure right after the reload shows the page's
 * error with «Reintentar» instead of the loading frame forever; a boot that gets through
 * clears the marker. A load that declined never reloads by itself again (review of #1390: the
 * app's own chunk used to be retried in-page until a retry fell past the window and reloaded,
 * every 60–90 s). A module that throws while it runs is not a chunk and reloads nothing.
 * Mounts `dist-web/`: a Node load hook fails the chunk the way the browser does.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { boot, distWeb, sleep } from "../helpers/jsdom-app.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { appMounted, oneWorkspaceEdge } from "../helpers/web-app-edge.mjs";

const KEY = "terminus.web.reloaded-at";
const base = `/${(process.env.TERMINUS_WEB_BASE ?? "terminus").replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
const entry = /<script\b[^>]*\bsrc="\/?([^"?]*assets\/[^"?]+\.js)"/.exec(readFileSync(join(distWeb, "index.html"), "utf8"))?.[1];
assert.ok(entry, "dist-web/index.html has its entry");
const assets = join(distWeb, entry, "..");
const assetsUrl = `${pathToFileURL(assets).href}/`;
/** The web entry's own first chunk (`src/web/main.tsx`): the entry only asks for it and, on an error, `Failure`. */
const webMain = /import\("\.\/(main-[\w-]+\.js)"\)/.exec(readFileSync(join(distWeb, entry), "utf8"))?.[1];
assert.ok(webMain, "the entry imports its main chunk");
const chunk = (prefix) => {
  const name = readdirSync(assets).find((file) => file.startsWith(`${prefix}-`) && file.endsWith(".js"));
  assert.ok(name, `dist-web has a ${prefix} chunk`);
  return name;
};
/** The app's own main chunk (`packages/shell/src/app/main.tsx`), which `window.tsx` asks for once the session is in. */
const appMain = /import\("\.\/(main-[\w-]+\.js)"\)/.exec(readFileSync(join(assets, chunk("window-session")), "utf8"))?.[1];
assert.ok(appMain && appMain !== webMain, "window-session imports the app's main chunk");

/** What the edge does not serve in this load: a chunk name and how it fails. */
let edge = null;
registerHooks({
  load(url, context, next) {
    const file = url.startsWith(assetsUrl) ? new URL(url).pathname.split("/").pop() : null;
    if (!edge || file !== edge.chunk) return next(url, context);
    if (edge.how === "throws") return { format: "module", source: "throw new ReferenceError('boom is not defined');", shortCircuit: true };
    throw new TypeError(`Failed to fetch dynamically imported module: http://localhost${base}assets/${file}`);
  },
});

let loads = 0;
/** One page load of the tab: `marker` is what the tab's sessionStorage kept across the reload. */
async function load(t, { missing = null, how = "gone", marker = null } = {}) {
  const own = globalThis.fetch;
  let w;
  let preloadErrors = 0;
  globalThis.fetch = oneWorkspaceEdge();
  t.after(() => {
    w?.dispatchEvent(new w.Event("pagehide"));
    globalThis.fetch = own;
    edge = null;
  });
  edge = missing && { chunk: missing, how };
  const app = await boot("listo", `web-chunk-reload-${++loads}`, {}, undefined, {}, {
    web: true,
    beforeImport: (win) => {
      w = win;
      win.addEventListener("vite:preloadError", () => preloadErrors++);
      if (marker !== null) win.sessionStorage.setItem(KEY, marker);
    },
  });
  // A load that gets through waits for the app; one that fails has settled by then.
  if (!missing) await waitFor(() => appMounted(w), "the app mounts", 15_000);
  else await sleep(1000);
  const reloads = () => app.failures.filter((f) => /not implemented: navigation/i.test(f)).length;
  const alert = () => w.document.querySelector("#root [role=alert]");
  return { app, w, reloads, alert, marker: () => w.sessionStorage.getItem(KEY), preloadErrors: () => preloadErrors };
}

test("a chunk the edge does not serve yet reloads once, then shows the error, and a boot that gets through clears the marker", async (t) => {
  // El trozo de la app (`app/main`): el arranque lo pide junto con la sesión y lo necesita para montar.
  const appChunk = appMain;
  const first = await load(t, { missing: appChunk });
  assert.equal(first.reloads(), 1, `one reload: ${first.app.failures.join(" | ")}`);
  assert.equal(first.alert(), null, "no error flashes while the page reloads");
  const marker = first.marker();
  assert.match(marker ?? "", /^\d+ \S*web-[\w-]+\.js$/, "the reload is recorded in sessionStorage, with its deploy");

  const second = await load(t, { missing: appChunk, marker });
  assert.equal(second.reloads(), 0, "the same failure right after the reload does not reload again");
  assert.match(second.alert()?.textContent ?? "", /No pudimos cargar la página/, "the page says it, instead of the loading frame forever");
  assert.ok(second.alert()?.querySelector("button"), "and offers «Reintentar»");
  assert.equal(second.marker(), marker);

  const healed = await load(t, { marker });
  assert.equal(healed.reloads(), 0);
  assert.equal(healed.alert(), null, "the app boots");
  assert.equal(healed.marker(), null, "a boot that gets through clears the marker: the next deploy heals again");
});

test("the entry covers its own first chunk, and the error after the reload needs no other chunk", async (t) => {
  const first = await load(t, { missing: webMain });
  assert.equal(first.reloads(), 1, `the entry reloads when its main chunk is gone: ${first.app.failures.join(" | ")}`);

  const second = await load(t, { missing: webMain, marker: first.marker() });
  assert.equal(second.reloads(), 0);
  assert.match(second.alert()?.textContent ?? "", /No pudimos cargar la página/);
  assert.ok(second.alert()?.querySelector("button"), "«Reintentar»");
});

test("a chunk that arrives but throws while it runs is not a deploy: nothing reloads", async (t) => {
  const page = await load(t, { missing: chunk("window-session"), how: "throws" });
  assert.equal(page.reloads(), 0, `no reload: ${page.app.failures.join(" | ")}`);
  assert.equal(page.marker(), null);
  assert.match(page.alert()?.textContent ?? "", /No pudimos cargar la página/, "the error shows");
});

test("a load that declined never reloads by itself, not even after the window: «Reintentar» instead of asking the chunk again", async (t) => {
  const now = Date.now;
  const page = await load(t, { missing: appMain, marker: String(now() - 55_000) });
  assert.ok(page.preloadErrors() >= 1, "the app's main chunk was asked for and did not arrive");
  assert.equal(page.reloads(), 0, "the marker is 55 s old: this load declines");
  const seen = page.preloadErrors();

  // From here on, anything this load does falls past the window (an in-page retry used to come at 1, 3, 7 and 15 s).
  t.mock.method(Date, "now", () => now.call(Date) + 120_000);
  await sleep(5_000);
  page.w.dispatchEvent(Object.assign(new page.w.Event("vite:preloadError", { cancelable: true }), { payload: new TypeError(`Failed to fetch dynamically imported module: http://localhost${base}assets/${appMain}`) }));
  await sleep(100);
  assert.equal(page.reloads(), 0, `no reload in a load that declined: ${page.app.failures.join(" | ")}`);
  assert.equal(page.preloadErrors(), seen + 1, "no in-page retry asks for the same chunk again");
  assert.match(page.alert()?.textContent ?? "", /No pudimos cargar la página/, "the page says it");
  assert.ok(page.alert()?.querySelector("button"), "and «Reintentar» reloads by hand");
});
