import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runInNewContext } from "node:vm";

import { phoneHeaders, phoneManifest, phoneWorker } from "../../scripts/web-phone-pwa.mjs";

const mobile = fileURLToPath(new URL("../../../mobile/", import.meta.url));
const BASE = "/terminus/";

test("el manifest del teléfono es instalable y su scope cubre el inicio de sesión de Danil", () => {
  const manifest = phoneManifest(BASE);
  // `id` y `start_url` no se cambian: cambiarlos obliga a reinstalar.
  assert.equal(manifest.id, "/terminus/m/");
  assert.equal(manifest.start_url, "/terminus/m/");
  assert.equal(manifest.scope, "/");
  assert.notEqual(manifest.id, "/", "la app de Danil ya usa id \"/\" en el mismo origen");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.name, "Danil");
  assert.equal(manifest.short_name, "Danil");
  assert.equal(manifest.lang, "es");
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/);

  const sizes = (purpose) => manifest.icons.filter((icon) => icon.purpose === purpose).map((icon) => icon.sizes);
  assert.ok(sizes("any").includes("192x192") && sizes("any").includes("512x512"), "faltan los íconos de 192 y 512");
  assert.ok(sizes("maskable").length > 0, "falta el ícono maskable");
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith("/terminus/m/icons/"), `${icon.src} no está bajo el teléfono`);
  }
});

test("index.html y el manifest se revalidan, y los bundles con hash se guardan largo", () => {
  const rules = new Map();
  let path;
  for (const line of phoneHeaders(BASE)) {
    if (!line) continue;
    if (!line.startsWith(" ")) rules.set((path = line), []);
    else rules.get(path).push(line.trim());
  }
  for (const page of ["/terminus/m/", "/terminus/m/index.html", "/terminus/m/manifest.webmanifest", "/terminus/m/sw.js"]) {
    assert.ok(rules.get(page)?.includes("Cache-Control: no-cache"), `${page} debe revalidarse`);
  }
  assert.ok(rules.get("/terminus/m/manifest.webmanifest").includes("Content-Type: application/manifest+json"));
  for (const hashed of ["/terminus/m/_expo/static/*", "/terminus/assets/*"]) {
    assert.ok(rules.get(hashed)?.some((header) => header.includes("immutable")), `${hashed} debe guardarse largo`);
  }
});

/** Corre `sw.js` con un `self` mínimo y devuelve sus manejadores y lo que hizo. */
function worker(source, { scope = "https://app.danil.ai/terminus/m/", windows = [] } = {}) {
  const handlers = {};
  const shown = [];
  const opened = [];
  let onScreen = [];
  const self = {
    addEventListener: (name, handler) => { handlers[name] = handler; },
    skipWaiting: () => {},
    navigator: { language: "es-MX" },
    location: new URL(scope),
    registration: {
      scope,
      showNotification: async (title, options) => {
        shown.push({ title, ...options });
        onScreen = onScreen.filter((each) => each.tag !== options.tag).concat([{ title, ...options }]);
      },
      getNotifications: async ({ tag } = {}) => onScreen.filter((each) => !tag || each.tag === tag),
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  runInNewContext(source, { self, URL, JSON, encodeURIComponent });
  const fire = async (name, event) => {
    let done;
    handlers[name]({ ...event, waitUntil: (promise) => { done = promise; } });
    await done;
  };
  return { handlers, shown, opened, fire };
}

const built = (base = "/terminus/", login = `${base}auth`) => phoneWorker(readFileSync(join(mobile, "public/sw.js"), "utf8"), login, base);
const pushed = (data) => ({ data: { json: () => data } });

test("el aviso de inicio de sesión va a la entrada de ese build y vuelve al teléfono", async () => {
  const app = worker(built());
  await app.fire("push", pushed({ kind: "sign_in" }));
  assert.equal(app.shown[0].data.url, "https://app.danil.ai/terminus/auth?next=%2Fterminus%2Fm%2F");
  const alfa = worker(built("/", "/sign-in"), { scope: "https://alfa-app.danil.ai/m/" });
  await alfa.fire("push", pushed({ kind: "sign_in" }));
  assert.equal(alfa.shown[0].data.url, "https://alfa-app.danil.ai/sign-in?next=%2Fm%2F");
  assert.throws(() => built("/", "https://evil.test/sign-in"), /mismo origen/);
  assert.equal(phoneWorker('const SIGN_IN = "__DANIL_SIGN_IN__";', "/sign-in", "/"), 'const SIGN_IN = "/sign-in?next=%2Fm%2F";');
});
