/**
 * `/billing` never hangs on the app skeleton or on «Cargando» (Regla 10):
 * `web.html` does not paint `[data-marco-de-carga]` there, `startBilling` clears it,
 * a failed edge read shows an alert with Retry (and retries by itself on 404/501/503),
 * and `?org=` chooses that organization. Without `?org=`, the organization of the last open workspace (then the
 * last login) goes before the personal one, which is the one typed personal (never guessed from its plan), and
 * an unconfirmed plan is never painted as Free (PR-4: P0-2, P2-3).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const appRoot = fileURLToPath(new URL("../../", import.meta.url));
const realTimeout = globalThis.setTimeout;
const sleep = (ms) => new Promise((resolve) => realTimeout(resolve, ms));
const until = async (read, ms = 3000) => {
  for (let waited = 0; waited < ms; waited += 20) {
    if (read()) return true;
    await sleep(20);
  }
  return Boolean(read());
};

function skeletonAt(href, storage) {
  const html = readFileSync(join(appRoot, "web.html"), "utf8");
  const dom = new JSDOM(html, {
    url: href,
    runScripts: "dangerously",
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);
    },
  });
  const painted = Boolean(dom.window.document.querySelector("#root [data-marco-de-carga]"));
  dom.window.close();
  return painted;
}

const legacy = { "sb-legacy-auth-token": "{\"t\":1}", "terminus-auth:1": "{\"t\":1}" };

test("web.html does not paint the app skeleton on /billing, even with legacy session keys", () => {
  assert.equal(skeletonAt("http://localhost/billing", legacy), false);
  assert.equal(skeletonAt("http://localhost/billing?org=org_123", legacy), false);
  assert.equal(skeletonAt("http://localhost/billing/", legacy), false);
  assert.equal(skeletonAt("http://localhost/", legacy), true, "the app keeps its skeleton");
  assert.equal(skeletonAt("http://localhost/", {}), false, "without a session nothing is painted");
});

let dir;
let fixture;
let pass = 0;
let copied = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-billing-boot-"));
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
      lib: { entry: join(appRoot, "src/web/BillingPage.tsx"), formats: ["es"], fileName: () => "billing.mjs" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  fixture = pathToFileURL(join(dir, "billing.mjs")).href;
  // Backoffs of seconds run in tens of milliseconds here.
  globalThis.setTimeout = (run, ms = 0, ...rest) => realTimeout(run, Math.min(Number(ms) || 0, 60_000) / 100, ...rest);
});

after(async () => {
  globalThis.setTimeout = realTimeout;
  if (dir) await rm(dir, { recursive: true, force: true });
});

const ORGS = [{ id: "org_A", name: "Personal", type: "personal", plan: "free" }, { id: "org_B", name: "Acme", type: "team", plan: "team" }];
const ok = {
  "identity/me": () => Response.json({ id: "user_A", name: "Ana", workspace: null, organizations: ORGS.map(({ id, name, type }) => ({ id, name, type })) }),
  capabilities: () => Response.json({ items: [{ name: "identity.organizations", version: 1, status: "available" }] }),
  "identity/organizations": () => Response.json({ items: ORGS, active_organization_id: null }),
  "identity/csrf": () => Response.json({ csrf_token: "csrf" }),
  "identity/organizations/select": (init) => Response.json({ organization: ORGS.find((org) => org.id === JSON.parse(init.body).organization_id) }),
};

async function mount(t, path, routes, storage = {}) {
  const html = '<!doctype html><html><body><div id="root"><div class="marco" data-marco-de-carga aria-busy="true"></div></div></body></html>';
  const dom = new JSDOM(html, { url: `http://localhost${path}`, pretendToBeVisual: true });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.localStorage.setItem("harness:lengua", "es");
  for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);
  for (const key of copied) globalThis[key] = w[key];
  for (const key of Object.getOwnPropertyNames(w)) {
    if (key in globalThis) continue;
    try {
      globalThis[key] = w[key];
      copied.push(key);
    } catch {}
  }
  for (const key of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "PointerEvent", "InputEvent", "getComputedStyle"]) {
    globalThis[key] = w[key];
    if (!copied.includes(key)) copied.push(key);
  }
  for (const key of ["localStorage", "sessionStorage", "navigator"]) Object.defineProperty(globalThis, key, { value: w[key], configurable: true, writable: true });
  globalThis.window = w;
  globalThis.document = w.document;
  const calls = [];
  const ownFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input?.url ?? input));
    const route = url.pathname.replace(/^\/v1\//, "");
    calls.push(route);
    const answer = routes[route];
    if (!answer) return new Response(null, { status: 404 });
    return typeof answer === "function" ? answer(init, calls.filter((call) => call === route).length) : answer;
  };
  const failures = [];
  w.addEventListener("error", (event) => failures.push(String(event.error?.stack ?? event.message)));
  const { startBilling } = await import(`${fixture}?v=${++pass}`);
  const root = w.document.getElementById("root");
  startBilling({ origin: "https://edge.test", timeoutMs: 5000 }, root);
  t.after(() => {
    w.dispatchEvent(new w.Event("pagehide"));
    globalThis.fetch = ownFetch;
  });
  const alert = () => root.querySelector('[role="alert"]');
  const retry = () => alert()?.querySelector("button");
  return { root, calls, failures, alert, retry };
}

const failing = (status) => () => new Response(null, { status });
const count = (calls, route) => calls.filter((call) => call === route).length;

test("startBilling removes the app skeleton before mounting", async (t) => {
  const page = await mount(t, "/billing", { ...ok, "identity/me": () => new Promise(() => {}) });
  assert.equal(page.root.querySelector("[data-marco-de-carga]"), null);
  assert.ok(page.root.firstElementChild, "the billing page is mounted");
  assert.deepEqual(page.failures, []);
});

for (const status of [403, 404, 501, 503]) {
  test(`a ${status} from /v1/identity/me shows an alert with Retry`, async (t) => {
    let fail = true;
    const page = await mount(t, "/billing", { ...ok, "identity/me": () => (fail ? failing(status)() : ok["identity/me"]()) });
    assert.ok(await until(() => page.retry()), "alert with Retry, not an endless loading");
    if (status === 403) {
      await sleep(400);
      assert.equal(count(page.calls, "identity/me"), 1, "a definitive 4xx waits for the button");
      fail = false;
      page.retry().click();
    } else {
      assert.ok(await until(() => count(page.calls, "identity/me") >= 2), "retries by itself");
      fail = false;
    }
    assert.ok(await until(() => count(page.calls, "identity/organizations") >= 1 && !page.alert()), "recovers once identity answers");
  });

  for (const route of ["capabilities", "identity/organizations"]) {
    test(`a ${status} from /v1/${route} shows an alert with Retry instead of «Cargando»`, async (t) => {
      let fail = true;
      const page = await mount(t, "/billing", { ...ok, [route]: (init) => (fail ? failing(status)() : ok[route](init)) });
      assert.ok(await until(() => page.retry()), "alert with Retry");
      if (status === 403) {
        await sleep(400);
        assert.equal(count(page.calls, route), 1, "a definitive 4xx waits for the button");
        fail = false;
        page.retry().click();
      } else {
        assert.ok(await until(() => count(page.calls, route) >= 2), "retries by itself");
        fail = false;
      }
      assert.ok(await until(() => count(page.calls, "identity/organizations/select") >= 1 && !page.alert()), "recovers and selects an organization");
    });
  }
}

test("?org= chooses the requested organization over the personal one", async (t) => {
  const chosen = [];
  const page = await mount(t, "/billing?org=org_B", {
    ...ok,
    "identity/organizations/select": (init) => {
      chosen.push(JSON.parse(init.body).organization_id);
      return ok["identity/organizations/select"](init);
    },
  });
  assert.ok(await until(() => chosen.length > 0));
  await sleep(200);
  assert.deepEqual(chosen, ["org_B"]);
  assert.equal(page.alert(), null);
});

test("an invalid ?org= falls back to the personal organization", async (t) => {
  const chosen = [];
  await mount(t, "/billing?org=../evil", {
    ...ok,
    "identity/organizations/select": (init) => {
      chosen.push(JSON.parse(init.body).organization_id);
      return ok["identity/organizations/select"](init);
    },
  });
  assert.ok(await until(() => chosen.length > 0));
  assert.deepEqual(chosen, ["org_A"]);
});

test("Stripe return with organizations not yet listing the new Team: no select back to Personal, no 403, and the name updates the badge", async (t) => {
  const PERSONAL = { id: "org_A", name: "Personal", type: "personal", plan: "free" };
  const chosen = [];
  const named = [];
  let session = null;
  const page = await mount(t, "/billing?checkout=bchk_1234567890abcdef", {
    ...ok,
    "identity/me": () => Response.json({ id: "user_A", name: "Ana", workspace: null, organizations: [{ id: "org_A", name: "Personal", type: "personal" }, { id: "org_B", name: "Acme", type: "team", name_state: "provisional" }] }),
    // identity todavía no lista la Team recién pagada y no dice cuál está activa (producción, 2026-12-02).
    "identity/organizations": () => Response.json({ items: [PERSONAL], active_organization_id: null }),
    "identity/organizations/select": (init) => {
      const id = JSON.parse(init.body).organization_id;
      chosen.push(id);
      session = id;
      return Response.json({ organization: id === "org_B" ? { id: "org_B", name: "Acme", plan: "team" } : PERSONAL });
    },
    "billing/checkout-sessions/bchk_1234567890abcdef": () => Response.json({ checkout_id: "bchk_1234567890abcdef", url: null, expires_at: null, kind: "plan", state: "active", terminal: true, organization_id: "org_B" }),
    "identity/organizations/org_B/name": (init) => {
      named.push(session);
      if (session !== "org_B") return Response.json({ code: "organization_forbidden" }, { status: 403 });
      return Response.json({ organization: { id: "org_B", name: JSON.parse(init.body).name } });
    },
    workspaces: () => Response.json({ items: [] }),
  });
  const input = () => page.root.querySelector("[data-plan-welcome-org-name]");
  assert.ok(await until(() => input()), "PlanWelcome asks for the name");
  const badge = () => page.root.querySelector("nav span.rounded-full")?.textContent;
  assert.equal(badge(), "Acme", "the new Team is the active organization at once");
  const afterB = chosen.slice(chosen.indexOf("org_B") + 1);
  assert.ok(chosen.includes("org_B"));
  assert.deepEqual(afterB, [], "nothing selects Personal after the new Team");
  const listsBefore = count(page.calls, "identity/organizations");
  input().value = "Los de siempre";
  input().dispatchEvent(new globalThis.InputEvent("input", { bubbles: true }));
  input().form.requestSubmit();
  assert.ok(await until(() => badge() === "Los de siempre"), "the badge shows the saved name");
  assert.deepEqual(named, ["org_B"], "the name is sent with the session on the Team, never a 403");
  await sleep(200);
  assert.equal(count(page.calls, "identity/organizations"), listsBefore, "naming does not reload the selection");
  assert.equal(count(page.calls, "capabilities"), 1, "capabilities is asked once");
  assert.equal(chosen.at(-1), "org_B");
  assert.ok(page.root.querySelector("[data-plan-welcome]"), "the welcome stays mounted");
  assert.deepEqual(page.failures, []);
});

const recordChoices = (chosen) => (init) => {
  chosen.push(JSON.parse(init.body).organization_id);
  return ok["identity/organizations/select"](init);
};

test("without ?org=, /billing chooses the organization of the last open workspace over the personal one (P0-2)", async (t) => {
  const chosen = [];
  const page = await mount(t, "/billing", { ...ok, "identity/organizations/select": recordChoices(chosen) }, {
    "danil.web.last-workspace": JSON.stringify({ workspace: "ws_1", org: "org_B", account: "user_A" }),
  });
  assert.ok(await until(() => chosen.length > 0));
  await sleep(200);
  assert.deepEqual(chosen, ["org_B"], "the Team being worked on, not the personal Free");
  assert.equal(page.alert(), null);
});

test("without ?org= nor a last workspace, the last login organization goes before the personal one", async (t) => {
  const chosen = [];
  await mount(t, "/billing", { ...ok, "identity/organizations/select": recordChoices(chosen) }, { "danil.login.last-org": "org_B" });
  assert.ok(await until(() => chosen.length > 0));
  await sleep(200);
  assert.deepEqual(chosen, ["org_B"]);
});

test("a remembered organization that is no longer listed falls back to the personal one", async (t) => {
  const chosen = [];
  await mount(t, "/billing", { ...ok, "identity/organizations/select": recordChoices(chosen) }, {
    "danil.web.last-workspace": JSON.stringify({ workspace: "ws_1", org: "org_gone", account: "user_A" }),
  });
  assert.ok(await until(() => chosen.length > 0));
  await sleep(200);
  assert.deepEqual(chosen, ["org_A"]);
});

test("the personal organization is the one typed personal, never guessed from a free/pro plan (P2-3)", async (t) => {
  const chosen = [];
  // identity/me does not say the type; the list does. A Pro organization of a team is listed first.
  const items = [{ id: "org_P", name: "Estudio", type: "team", plan: "pro" }, { id: "org_A", name: "Personal", type: "personal", plan: "free" }];
  await mount(t, "/billing", {
    ...ok,
    "identity/me": () => Response.json({ id: "user_A", name: "Ana", workspace: null, organizations: items.map(({ id, name }) => ({ id, name })) }),
    "identity/organizations": () => Response.json({ items, active_organization_id: null }),
    "identity/organizations/select": (init) => {
      const id = JSON.parse(init.body).organization_id;
      chosen.push(id);
      return Response.json({ organization: items.find((org) => org.id === id) });
    },
  });
  assert.ok(await until(() => chosen.length > 0));
  await sleep(200);
  assert.deepEqual(chosen, ["org_A"], "the Pro team organization is not taken for the personal one");
});

test("without an active organization nor a confirmed plan, /billing never says «Free» (P0-2)", async (t) => {
  // No organization to choose and treasury does not answer: there is no plan to show (without a role the
  // organization is not even read, so the only source of a plan label would be a supposed fallback).
  const page = await mount(t, "/billing", {
    ...ok,
    "identity/me": () => Response.json({ id: "user_A", name: "Ana", workspace: null, organizations: [] }),
    "identity/organizations": () => Response.json({ items: [], active_organization_id: null }),
    "billing/organization": failing(404),
    "billing/catalog": failing(404),
    "credits/balance": failing(404),
    "credits/transactions": failing(404),
  });
  const heading = () => page.root.querySelector("h1")?.textContent ?? "";
  assert.ok(await until(() => heading().length > 0), "the plan page is painted");
  await sleep(200);
  assert.doesNotMatch(heading(), /Free/, "an unknown plan is not labeled Free");
  assert.equal(heading(), "Tu plan");
});
