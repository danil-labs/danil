/**
 * A tab open across a deploy, in a real browser and a real Vite build (`vite:preloadError` and its
 * `preventDefault` are Vite's preload helper, which only a build has): the app is up, the chunk of
 * `handoverSend` is gone, and the person sends.
 *
 * In production the guard prevented the event, Vite resolved the `import()` to
 * `undefined`, and the send showed «Cannot destructure property 'sendWithHandover'…». Now the
 * import rejects with its own error, the text goes back to the box, and the page reloads by
 * itself once, keeping the draft. The same deploy failing again does not reload: the row reads
 * «Hay una versión nueva de Danil. Recarga la página.» with «Recargar», never the `TypeError`.
 *
 * Needs Playwright (`npm ci` in scripts/verify-parity) and its Chromium; without them it is skipped.
 */
import assert from "node:assert/strict";
import { createReadStream, existsSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "../helpers/stale-chunk-fixture");
const PARITY = join(HERE, "../../../../scripts/verify-parity");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

let chromium;
try {
  ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright"));
} catch {
  chromium = null;
}

let dir;
let server;
let origin;
let browser;
let skip = chromium ? false : "Playwright is missing: npm ci in scripts/verify-parity";

before(async () => {
  if (skip) return;
  try {
    browser = await chromium.launch();
  } catch (error) {
    skip = `Playwright's Chromium is missing: ${String(error?.message ?? error).split("\n")[0]}`;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "danil-stale-chunk-"));
  await build({
    configFile: false, logLevel: "silent", root: FIXTURE, base: "/",
    resolve: { conditions: ["browser"] },
    build: { outDir: dir, emptyOutDir: true, target: "esnext", minify: false },
  });
  // Only what the build wrote is served, by its URL; a chunk removed later answers 404.
  const served = new Map(["index.html", ...readdirSync(join(dir, "assets")).map(name => `assets/${name}`)].map(name => [`/${name}`, join(dir, name)]));
  server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    const file = url === "/" ? served.get("/index.html") : served.get(url);
    if (!file || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => (server ? server.close(resolve) : resolve()));
  if (dir) await rm(dir, { recursive: true, force: true });
});

test("the app is up, the chunk of handoverSend is gone: no TypeError, one reload keeping the draft, then the human message", async (t) => {
  if (skip) return t.skip(skip);
  const page = await browser.newPage({ locale: "es-MX" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  let loads = 0;
  page.on("load", () => { loads++; });
  try {
    await page.goto(origin);
    await page.waitForSelector("body[data-booted]");
    assert.equal(loads, 1);

    // A later deploy removed the chunk; the tab still names it.
    const gone = readdirSync(join(dir, "assets")).filter(name => name.startsWith("handoverSend-"));
    assert.equal(gone.length, 1, "the fixture builds handoverSend as its own chunk");
    rmSync(join(dir, "assets", gone[0]));

    await page.fill("[data-box]", "hola equipo");
    await page.click("[data-send]");
    // The page reloads by itself once, and the draft comes back into the box.
    await page.waitForFunction(() => performance.getEntriesByType("navigation")[0]?.type === "reload", null, { timeout: 5_000 });
    await page.waitForSelector("body[data-booted]");
    assert.equal(loads, 2, "one automatic reload");
    assert.equal(await page.inputValue("[data-box]"), "hola equipo", "the draft survived the reload");
    assert.equal(await page.locator("[data-failure]").count(), 0);

    // The same deploy again (a cached page): it does not reload a second time.
    await page.click("[data-send]");
    const failure = page.locator("[data-failure]");
    await failure.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(600);
    assert.equal(loads, 2, "no second automatic reload for the same deploy");
    const text = await failure.textContent();
    assert.equal(text, "Hay una versión nueva de Danil. Recarga la página. — Recargar");
    assert.doesNotMatch(text, /TypeError|Cannot destructure|dynamically imported/);
    assert.equal(await page.inputValue("[data-box]"), "hola equipo", "the text is back in the box");
    assert.equal(await page.getAttribute("body", "data-stale-notice"), "", "and the update notice says it too");
    assert.deepEqual(errors.filter(error => /Cannot destructure/.test(error)), []);
  } finally {
    await page.close();
  }
});
