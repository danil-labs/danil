import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const base = `/${(process.env.DANIL_WEB_BASE ?? "/terminus/").replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
const output = new URL(`../../dist-web${base}`, import.meta.url);
const html = readFileSync(new URL("index.html", output), "utf8");
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", output), "utf8"));

const entryKey = Object.keys(manifest).find(key => manifest[key].isEntry);
const named = (keys, name) => (keys ?? []).find(key => manifest[key]?.name === name);
const webMain = named(manifest[entryKey].dynamicImports, "main");
const session = named(manifest[webMain].dynamicImports, "window-session");
const app = (manifest[session].dynamicImports ?? []).find(key => manifest[key].name === "main");
assert.ok(webMain && session && app, "web/main, window-session and app/main are in the manifest");

/** Static closure: the chunk files and their CSS. */
function closure(...keys) {
  const files = new Set();
  const stack = [...keys];
  while (stack.length) {
    const chunk = manifest[stack.pop()];
    if (!chunk || files.has(`${base}${chunk.file}`)) continue;
    files.add(`${base}${chunk.file}`);
    for (const css of chunk.css ?? []) files.add(`${base}${css}`);
    stack.push(...(chunk.imports ?? []));
  }
  files.delete(`${base}${manifest[entryKey].file}`);
  return files;
}

/** Loads the page at `path` running its inline scripts (the module entry does not run under JSDOM). */
function open(path, { layout = null, coarse = false, session: sessionItems = {} } = {}) {
  return new JSDOM(html, {
    url: new URL(path, "https://app.danil.ai").href,
    runScripts: "dangerously",
    beforeParse(window) {
      window.matchMedia = (query) => ({ matches: coarse && query.includes("coarse") });
      if (layout) window.sessionStorage.setItem("danil.web.layout", layout);
      for (const [key, value] of Object.entries(sessionItems)) window.sessionStorage.setItem(key, value);
    },
  });
}
const preloaded = (page) => new Set([...page.window.document.querySelectorAll('link[rel="modulepreload"], link[rel="preload"][as="style"]')].map(link => link.getAttribute("href")));
const appFile = `${base}${manifest[app].file}`;

test("web/main and its static imports are real modulepreloads in the published HTML", () => {
  const page = new JSDOM(html);
  try {
    const real = preloaded(page);
    for (const file of closure(webMain)) assert.ok(real.has(file), `${file} is preloaded before any script runs`);
    assert.ok(!real.has(appFile), "the window app is not an unconditional preload: the phone and billing do not download it");
    assert.ok(![...page.window.document.scripts].some(script => script.getAttribute("src") === appFile), "the app is a modulepreload, never an early module script");
  } finally {
    page.window.close();
  }
});

test("the desktop route preloads the whole boot chain from the head", () => {
  const page = open(base);
  try {
    const links = preloaded(page);
    for (const file of [...closure(webMain), ...closure(session), ...closure(app)]) {
      assert.ok(links.has(file), `${file} is on the boot path and preloaded from index.html`);
      assert.ok(existsSync(fileURLToPath(new URL(file.slice(base.length), output))), `${file} exists in this build`);
    }
    for (const link of page.window.document.querySelectorAll('link[rel="modulepreload"], link[rel="preload"]')) {
      assert.equal(link.getAttribute("crossorigin"), "", "same CORS mode as Vite's own preload, so the cache entry is reused");
    }
  } finally {
    page.window.close();
  }
});

test("routes that never open the window do not download it", () => {
  const cases = [
    [`${base}billing`, {}],
    [`${base}oauth/return?state=x`, {}],
    [`${base}preview-auth?machine=m&tunnel=tun_abcd`, {}],
    [`${base}?settings=plan`, {}],
  ];
  if (/<script data-boot-preload>[^<]*danil\.web\.layout/.test(html)) cases.push([base, { layout: "mobile" }], [base, { coarse: true }], [`${base}m/x`, {}]);
  for (const [path, options] of cases) {
    const page = open(path, options);
    try {
      assert.ok(!preloaded(page).has(appFile), `${path} ${JSON.stringify(options)} skips the window preload`);
    } finally {
      page.window.close();
    }
  }
});

test("the published HTML preconnects configured edge and relay origins without crossorigin", () => {
  const page = new JSDOM(html);
  try {
    const doc = page.window.document;
    const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? "";
    const connectSrc = /connect-src\s+([^;]+)/.exec(csp)?.[1]?.split(/\s+/) ?? [];
    const expectedRelays = connectSrc.filter(src => src.startsWith("wss://")).map(src => `https://${new URL(src).host}`);
    const httpsSources = connectSrc.filter(src => src.startsWith("https://"));
    const edgeOrigin = httpsSources[0];
    const links = [...doc.querySelectorAll('head link[rel="preconnect"]')];
    const hrefs = links.map(link => link.getAttribute("href"));
    assert.ok(edgeOrigin, "CSP connect-src includes the edge HTTPS origin");
    assert.ok(expectedRelays.length >= 1, "CSP connect-src includes at least one relay origin");
    for (const link of links) {
      assert.equal(link.getAttribute("crossorigin"), null, "preconnect must not set crossorigin for credentialed origins");
      const href = link.getAttribute("href") ?? "";
      assert.ok(href.startsWith("https://"), `preconnect href uses https:// (${href})`);
    }
    assert.ok(hrefs.includes(edgeOrigin), `preconnect includes ${edgeOrigin}`);
    for (const relay of expectedRelays) {
      assert.ok(hrefs.includes(relay), `preconnect includes ${relay}`);
    }
  } finally {
    page.window.close();
  }
});
