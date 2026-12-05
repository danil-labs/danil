import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";
import { sleep } from "../helpers/jsdom-app.mjs";

const webHtmlUrl = new URL("../../web.html", import.meta.url);
const billingEntry = fileURLToPath(new URL("../../src/web/BillingPage.tsx", import.meta.url));
const rootDir = fileURLToPath(new URL("../../", import.meta.url));

function runPrePaintScript(html, url) {
  const dom = new JSDOM(html, {
    url,
    runScripts: "dangerously",
    beforeParse(window) {
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      window.localStorage.setItem("sb-legacy-auth-token", JSON.stringify({ access_token: "legacy" }));
    },
  });
  return dom;
}

test("web.html pre-paint script skips /billing even with legacy auth keys, while keeping the skeleton on /", async (t) => {
  const html = await readFile(webHtmlUrl, "utf8");
  for (const path of ["/billing", "/billing/", "/billing?plan=team"]) {
    const dom = runPrePaintScript(html, `https://app.danil.ai${path}`);
    t.after(() => dom.window.close());
    assert.equal(
      dom.window.document.querySelector("[data-marco-de-carga]"),
      null,
      `El pre-pintado no debe inyectar el esqueleto de chat en ${path}`,
    );
  }
  const homeDom = runPrePaintScript(html, "https://app.danil.ai/");
  t.after(() => homeDom.window.close());
  assert.ok(
    homeDom.window.document.querySelector("[data-marco-de-carga]"),
    "El pre-pintado debe conservar el esqueleto en / cuando hay sesión",
  );
});

test("startBilling removes any pre-existing [data-marco-de-carga] skeleton before mounting BillingPage", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "danil-billing-clear-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await build({
    configFile: false,
    root: rootDir,
    plugins: [solid()],
    logLevel: "silent",
    define: {
      __TERMINUS_VERSION__: JSON.stringify("test"),
      __DANIL_WEB_RELAY_ORIGINS__: JSON.stringify([]),
      __DANIL_WEB_PHONE__: JSON.stringify(false),
    },
    build: {
      outDir: dir,
      emptyOutDir: true,
      // Los catálogos esperan su lengua con `await` de nivel superior (`ui/src/locales/catalogs.ts`).
      target: "esnext",
      lib: { entry: billingEntry, formats: ["es"], fileName: () => "billing.mjs" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });

  const dom = new JSDOM('<!doctype html><html><body><div id="root"><div class="marco" data-marco-de-carga>skeleton</div></div></body></html>', {
    url: "https://app.danil.ai/billing",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  t.after(() => dom.window.close());

  const setGlobal = (key, value) => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    return () => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    };
  };
  const restore = [
    setGlobal("window", dom.window),
    setGlobal("document", dom.window.document),
    setGlobal("navigator", dom.window.navigator),
    setGlobal("location", dom.window.location),
    setGlobal("localStorage", dom.window.localStorage),
    setGlobal("sessionStorage", dom.window.sessionStorage),
  ];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(typeof input === "string" ? input : input?.url ?? "");
    if (url.endsWith("/v1/identity/me")) {
      return new Response(JSON.stringify({ id: "user_1", organizations: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.endsWith("/v1/workspaces") || url.endsWith("/v1/billing/catalog") || url.endsWith("/v1/billing/organization")) {
      return new Response(JSON.stringify({ items: [], data: [], catalog_version: 3 }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  dom.window.fetch = globalThis.fetch;
  t.after(() => {
    for (const undo of restore.reverse()) undo();
    globalThis.fetch = prevFetch;
  });

  const { startBilling } = await import(pathToFileURL(join(dir, "billing.mjs")).href);
  const root = dom.window.document.getElementById("root");
  assert.ok(root.querySelector("[data-marco-de-carga]"), "Precondición: existe marco previo en #root");

  startBilling({ origin: "https://edge.danil.ai" }, root);
  await sleep(100);

  assert.equal(root.querySelector("[data-marco-de-carga]"), null, "startBilling debe limpiar el marco de carga");
  assert.ok(root.children.length > 0, "BillingPage debe quedar montada dentro de #root");
});
