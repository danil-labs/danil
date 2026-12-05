/**
 * P1-6: Settings' plan follows the window's active organization. Switching from the personal Free organization
 * to a paid Team reads and paints the Team's plan, instead of staying with the organization of the mount.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const appRoot = fileURLToPath(new URL("../../", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (read, ms = 3000) => {
  for (let waited = 0; waited < ms; waited += 20) {
    if (read()) return true;
    await sleep(20);
  }
  return Boolean(read());
};

let dir;
let fixture;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-window-billing-"));
  await build({
    configFile: false,
    root: appRoot,
    plugins: [solid()],
    logLevel: "silent",
    define: { __DANIL_WEB_RELAY_ORIGINS__: "[]", __TERMINUS_VERSION__: JSON.stringify("test") },
    build: {
      outDir: dir,
      emptyOutDir: true,
      // Los catálogos esperan su lengua con `await` de nivel superior (`ui/src/locales/catalogs.ts`).
      target: "esnext",
      lib: { entry: join(appRoot, "tests/helpers/window-billing-plan.tsx"), formats: ["es"], fileName: () => "fixture.mjs" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  fixture = pathToFileURL(join(dir, "fixture.mjs")).href;
});
after(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

const money = (amount_micro = "0") => ({ currency: "MXN", amount_micro });
const PLANS = { org_personal: "free", org_team: "team" };
const organization = (org) => ({
  organization_id: org, state: "active", suspension_reason: null, plan_key: PLANS[org], catalog_version: 5, subscription_id: null,
  current_period_end: null, cancel_at_period_end: false, suspended_at: null, data_retention_until: null,
  seats: { included: 1, extra: 0 }, max_members: 1, payer: { is_you: true }, pending: null,
});
const balance = (org) => ({
  organization_id: org, available: money(), included: money(), purchased: money(), dispute_hold: money(), unsettled_usage: money(),
  refund_obligation: money(), included_expires_at: null, admission: { admitted: true, reasons: [], version: 1 }, as_of: "2026-12-05T00:00:00Z",
  gift: money(), compensation: money(), inference_hold: money(), lots: [],
});

function globals(w) {
  for (const key of Object.getOwnPropertyNames(w)) {
    if (key in globalThis) continue;
    try { globalThis[key] = w[key]; } catch {}
  }
  for (const key of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "PointerEvent", "InputEvent", "getComputedStyle", "HTMLElement", "Node"]) globalThis[key] = w[key];
  for (const key of ["localStorage", "sessionStorage", "navigator"]) Object.defineProperty(globalThis, key, { value: w[key], configurable: true, writable: true });
  globalThis.window = w;
  globalThis.document = w.document;
}

test("Settings' plan follows the active organization: personal Free → Team paid", async (t) => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: "http://localhost/", pretendToBeVisual: true });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.localStorage.setItem("harness:lengua", "es");
  globals(w);
  const reads = [];
  const transportFor = (org) => ({
    call: async (path) => {
      reads.push(`${org}:${path}`);
      if (path === "billing/organization") return Response.json(organization(org));
      if (path === "credits/balance") return Response.json(balance(org));
      return new Response(null, { status: 404 });
    },
    mutation: async () => new Response(null, { status: 404 }),
  });
  const { mountPlan } = await import(fixture);
  const root = w.document.getElementById("root");
  // The window was mounted while the personal organization was the profile's active one.
  const mounted = mountPlan(root, { initial: "org_personal", mountedProfileOrg: "org_personal", transportFor, roles: { org_personal: "owner", org_team: "owner" } });
  t.after(() => mounted.dispose());
  const text = () => root.textContent ?? "";
  const settled = await until(() => text().includes("Tu plan: Free"));
  assert.ok(settled, "the personal organization shows Free");
  assert.ok(reads.includes("org_personal:billing/organization"));

  mounted.setActive("org_team");
  assert.ok(await until(() => text().includes("Tu plan: Team")), "switching to the Team shows Team, not the Free of the mount");
  assert.ok(reads.includes("org_team:billing/organization"), "the Team's billing is read with the Team's transport");
  assert.ok(!text().includes("Free"), "nothing of the personal Free plan stays painted");

  mounted.setActive(null);
  assert.ok(await until(() => !text().includes("Tu plan")), "without an active organization no plan is painted");
  assert.ok(!text().includes("Free"));
});
