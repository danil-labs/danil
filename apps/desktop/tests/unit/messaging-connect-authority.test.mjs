import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktopRequire = createRequire(new URL("../../package.json", import.meta.url));
const { JSDOM } = desktopRequire("jsdom");
const { build } = await import(pathToFileURL(desktopRequire.resolve("vite")).href);
const { default: solid } = await import(pathToFileURL(desktopRequire.resolve("vite-plugin-solid")).href);

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

async function waitFor(predicate, label, timeoutMs = 2_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`timeout waiting for: ${label}`);
}

test("Free opens normal connect flow without querying billing; Pro+ notice renders only from session-creation error", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "https://app.danil.ai/",
  });
  const win = dom.window;
  const savedNavigator = globalThis.navigator;
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    SVGElement: globalThis.SVGElement,
    CustomEvent: globalThis.CustomEvent,
    MessageEvent: globalThis.MessageEvent,
    Event: globalThis.Event,
    fetch: globalThis.fetch,
    getComputedStyle: globalThis.getComputedStyle,
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    SVGElement: win.SVGElement,
    CustomEvent: win.CustomEvent,
    MessageEvent: win.MessageEvent,
    Event: win.Event,
    getComputedStyle: win.getComputedStyle.bind(win),
  });
  Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });

  const dir = await mkdtemp(join(tmpdir(), "danil-connect-authority-"));
  try {
    const cardPath = join(REPO, "packages/features/chat/src/screens/MessagingConnectCard.tsx");
    const clientPath = join(REPO, "packages/platform-client/src/client.ts");
    const orgAccessPath = join(REPO, "packages/platform-client/src/organization-access.ts");
    const virtualEntry = join(REPO, "apps/desktop/tests/unit/__messaging_connect_authority_entry__.tsx");
    const entrySource = `import { render } from "solid-js/web";
import MessagingConnectCard from ${JSON.stringify(cardPath)};
export { setEdgeContext } from ${JSON.stringify(clientPath)};
export { clearPlanAccessCache, readPlanAccess } from ${JSON.stringify(orgAccessPath)};
export function mountCard(root: HTMLElement, props: { call: any; contextId: string; workspaceId: string }) {
  return render(() => <MessagingConnectCard {...props} />, root);
}`;

    await build({
      configFile: false,
      root: join(REPO, "apps/desktop"),
      logLevel: "silent",
      plugins: [
        {
          name: "virtual-connect-entry",
          enforce: "pre",
          resolveId(source) {
            return source === virtualEntry ? virtualEntry : null;
          },
          load(id) {
            return id === virtualEntry ? entrySource : null;
          },
        },
        solid(),
      ],
      resolve: { conditions: ["browser"] },
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry: virtualEntry, formats: ["es"], fileName: () => "card.mjs" },
      },
    });

    const mod = await import(pathToFileURL(join(dir, "card.mjs")).href);
    const root = win.document.getElementById("root");
    let activeCtx = "ctx_free";
    mod.setEdgeContext("https://edge.danil.ai", () => activeCtx);

    const requests = [];
    let nextResponse = () => ({ status: 200, body: {} });
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input.url;
      const method = (init.method ?? "GET").toUpperCase();
      const parsed = new URL(url);
      if (parsed.pathname === "/v1/identity/csrf") {
        return new Response(JSON.stringify({ csrf_token: "csrf_test_1" }), {
          status: 200,
          headers: { "content-type": "application/json", "x-danil-session-applied": activeCtx },
        });
      }
      requests.push({ method, path: parsed.pathname, context: new Headers(init.headers).get("x-danil-session") });
      const res = nextResponse(method, parsed.pathname);
      return new Response(JSON.stringify(res.body), {
        status: res.status,
        headers: {
          "content-type": res.status >= 400 ? "application/problem+json" : "application/json",
          "x-danil-session-applied": activeCtx,
        },
      });
    };

    // 1) Free org + existing Web session: clicking "Connect" does NOT consult /v1/billing/organization
    //    and opens the normal completion flow directly.
    mod.clearPlanAccessCache();
    requests.length = 0;
    nextResponse = () => ({
      status: 200,
      body: {
        connect_session: {
          id: "cs_free_web",
          channel_type: "web",
          status: "connected",
          channel_name: "Web canal",
          publishable_key: "pk_live_free_1",
        },
      },
    });

    let dispose = mod.mountCard(root, {
      contextId: "ctx_free",
      workspaceId: "3",
      call: {
        server: "danil-messaging",
        tool: "messaging_connect_channel_start",
        args: { channel_type: "web" },
        result: {
          structuredContent: {
            id: "cs_free_web",
            channel_type: "web",
            status: "pending",
          },
        },
      },
    });
    try {
      assert.equal(root.querySelector("[data-channels-upgrade-notice]"), null);
      const submitBtn = root.querySelector("button");
      assert.ok(submitBtn, "web submit button must be rendered");
      submitBtn.click();

      await waitFor(() => root.querySelector("code")?.textContent === "pk_live_free_1", "connected web channel");
      assert.equal(root.querySelector("[data-channels-upgrade-notice]"), null);
      assert.equal(
        requests.some((r) => r.path === "/v1/billing/organization"),
        false,
        "connect action must never query /v1/billing/organization",
      );
      assert.ok(
        requests.some((r) => r.method === "POST" && r.path === "/v1/messaging/connect-sessions/cs_free_web/complete"),
      );
    } finally {
      dispose();
      root.replaceChildren();
    }

    // 2) Free org + existing WhatsApp OAuth session: clicking "Connect" opens the popup normally
    //    without querying /v1/billing/organization.
    const openedUrls = [];
    const fakePopup = { closed: false, focus() {}, close() { this.closed = true; } };
    win.open = (url) => {
      openedUrls.push(String(url));
      return fakePopup;
    };
    requests.length = 0;
    nextResponse = () => ({
      status: 200,
      body: {
        id: "cs_free_wa",
        channel_type: "whatsapp",
        status: "connected",
        channel_name: "WhatsApp ventas",
      },
    });

    dispose = mod.mountCard(root, {
      contextId: "ctx_free",
      workspaceId: "3",
      call: {
        server: "danil-messaging",
        tool: "messaging_connect_channel_start",
        args: { channel_type: "whatsapp" },
        result: {
          structuredContent: {
            id: "cs_free_wa",
            channel_type: "whatsapp",
            status: "pending",
            connect_url: "https://messaging.danil.ai/connect/cs_free_wa",
          },
        },
      },
    });
    try {
      const cta = root.querySelector("[data-messaging-connect-action]");
      assert.ok(cta, "WhatsApp connect CTA must render");
      cta.click();

      assert.deepEqual(openedUrls, ["https://messaging.danil.ai/connect/cs_free_wa"]);
      assert.equal(root.querySelector("[data-channels-upgrade-notice]"), null);
      assert.equal(
        requests.some((r) => r.path === "/v1/billing/organization"),
        false,
        "OAuth connect must never query /v1/billing/organization",
      );

      fakePopup.closed = true;
      await waitFor(() => root.textContent.includes("chat.messaging_connect.connected_badge"), "connected after poll");
      assert.equal(root.querySelector("[data-channels-upgrade-notice]"), null);
    } finally {
      dispose();
      root.replaceChildren();
    }

    // 3) Server 403 plan_upgrade_required on session creation (returned by messaging_connect_channel_start):
    //    renders ChannelsUpgradeNotice immediately with switch-org and upgrade-plan actions.
    requests.length = 0;
    dispose = mod.mountCard(root, {
      contextId: "ctx_free",
      workspaceId: "3",
      call: {
        server: "danil-messaging",
        tool: "messaging_connect_channel_start",
        args: { channel_type: "whatsapp" },
        result: {
          structuredContent: {
            error: { code: "plan_upgrade_required" },
          },
        },
      },
    });
    try {
      assert.ok(root.querySelector("[data-channels-upgrade-notice]"), "creation error must render Pro+ notice");
      let switched = 0;
      const onSwitch = () => { switched++; };
      win.addEventListener("danil:open-organization-selector", onSwitch);
      try {
        root.querySelector("[data-channels-upgrade-switch]").click();
        assert.equal(switched, 1);
      } finally {
        win.removeEventListener("danil:open-organization-selector", onSwitch);
      }
      assert.ok(root.querySelector("[data-channels-upgrade-plan]"));
      assert.equal(requests.length, 0);
    } finally {
      dispose();
      root.replaceChildren();
    }

    // 4) Pro+ org + Web channel: connects normally with server 200 and zero upgrade notice.
    activeCtx = "ctx_pro";
    mod.clearPlanAccessCache();
    requests.length = 0;
    nextResponse = () => ({
      status: 200,
      body: {
        connect_session: {
          id: "cs_pro_web",
          channel_type: "web",
          status: "connected",
          channel_name: "Web tienda",
          publishable_key: "pk_live_1",
        },
      },
    });

    dispose = mod.mountCard(root, {
      contextId: "ctx_pro",
      workspaceId: "9",
      call: {
        server: "danil-messaging",
        tool: "messaging_connect_channel_start",
        args: { channel_type: "web" },
        result: {
          structuredContent: {
            id: "cs_pro_web",
            channel_type: "web",
            status: "pending",
          },
        },
      },
    });
    try {
      const submitBtn = root.querySelector("button");
      assert.ok(submitBtn);
      submitBtn.click();

      await waitFor(() => root.querySelector("code")?.textContent === "pk_live_1", "connected web channel banner");
      assert.equal(root.querySelector("[data-channels-upgrade-notice]"), null);
      assert.ok(root.textContent.includes("chat.messaging_connect.connected_badge"));
      assert.equal(requests.some((r) => r.path === "/v1/billing/organization"), false);
    } finally {
      dispose();
      root.replaceChildren();
    }
  } finally {
    Object.assign(globalThis, saved);
    if (savedNavigator !== undefined) {
      Object.defineProperty(globalThis, "navigator", { value: savedNavigator, configurable: true });
    }
    dom.window.close();
    await rm(dir, { recursive: true, force: true });
  }
});
