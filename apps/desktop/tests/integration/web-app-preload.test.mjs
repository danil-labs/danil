import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const base = `/${(process.env.TERMINUS_WEB_BASE ?? "/terminus/").replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
const output = new URL(`../../dist-web${base}`, import.meta.url);

test("the published page leaves the real window preload inert until desktop routing", () => {
  const html = readFileSync(new URL("index.html", output), "utf8");
  const page = new JSDOM(html, { url: new URL(base, "https://beta.danil.ai").href });
  try {
    const assets = new URL("assets/", output);
    const entries = readdirSync(assets).filter(name => /^main-.*\.js$/.test(name));
    const app = entries.filter(name => readFileSync(new URL(name, assets), "utf8").includes('"window_background"'));
    assert.equal(app.length, 1, "the window entry is distinguished from the web bootstrap by its background IPC");
    const expected = `${base}assets/${app[0]}`;
    assert.ok(![...page.window.document.querySelectorAll('link[rel="modulepreload"]')].some(link => link.getAttribute("href") === expected), "the initial HTML cannot start the app download before routing");
    const links = [...page.window.document.querySelectorAll("link[data-app-preload]")];
    assert.ok(links.length >= 1, "the desktop route receives the app preload candidates");
    assert.equal(links[0].getAttribute("href"), expected, "the window entry is the first candidate");
    const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", output), "utf8"));
    const entry = Object.values(manifest).find(chunk => `${base}${chunk.file}` === expected);
    assert.ok(entry, "the window entry is in the manifest");
    const imports = (entry.imports ?? []).map(key => `${base}${manifest[key].file}`);
    assert.deepEqual(links.slice(1).map(link => link.getAttribute("href")), imports, "every static import of the window entry is preloaded with it, not discovered after evaluating it");
    for (const link of links) {
      assert.equal(link.hasAttribute("rel"), false, "phone routing must run before the browser fetches the desktop app");
      const path = new URL(link.getAttribute("href").slice(base.length), output);
      assert.ok(readFileSync(fileURLToPath(path)).byteLength > 0, "the preloaded asset exists in this build");
    }
    assert.ok(![...page.window.document.scripts].some(script => script.getAttribute("src") === expected), "the app is fetched as a modulepreload, never an early module script");
  } finally {
    page.window.close();
  }
});
