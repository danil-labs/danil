import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sleep } from "../helpers/jsdom-app.mjs";
import { boot, RESPONSES } from "../helpers/mount-guard.mjs";

const DESKTOP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("Control git renders the official Git SVG mark and connections entry renders as Conectores/Connectors", async () => {
  const es = JSON.parse(readFileSync(join(DESKTOP_ROOT, "src/locales/es/settings.json"), "utf8"));
  const en = JSON.parse(readFileSync(join(DESKTOP_ROOT, "src/locales/en/settings.json"), "utf8"));
  const yua = JSON.parse(readFileSync(join(DESKTOP_ROOT, "src/locales/yua/settings.json"), "utf8"));
  assert.equal(es["settings.nav.connections"], "Conectores");
  assert.equal(en["settings.nav.connections"], "Connectors");
  assert.ok(!("settings.nav.connections" in yua), "yua falls back to es Conectores");

  const app = await boot("listo", "settings-git-icon-and-connectors", RESPONSES);
  const { w } = app;

  w.document.querySelector('button[aria-label="Configuración"]')?.click();
  await sleep(120);

  const sourceControlTab = w.document.querySelector("#cfg-tab-source-control");
  assert.ok(sourceControlTab, "source-control entry must render");
  assert.equal(sourceControlTab.textContent?.trim(), "Control git");

  const gitSvg = sourceControlTab.querySelector("svg");
  assert.ok(gitSvg, "source-control entry must render an SVG icon");
  assert.equal(gitSvg.getAttribute("width"), "15");
  assert.equal(gitSvg.getAttribute("height"), "15");
  assert.equal(gitSvg.getAttribute("viewBox"), "0 0 24 24");
  assert.equal(gitSvg.getAttribute("fill"), "currentColor");
  assert.ok(!gitSvg.getAttribute("class")?.includes("lucide-git-branch"), "must not use lucide GitBranch");
  const gitPath = gitSvg.querySelector("path")?.getAttribute("d") ?? "";
  assert.ok(gitPath.startsWith("M13.09 23.549"), "must render the official Git diamond logo path");

  const connectionsTab = w.document.querySelector("#cfg-tab-connections");
  assert.ok(connectionsTab, "connections entry must keep its internal id");
  assert.equal(connectionsTab.textContent?.trim(), "Conectores");

  connectionsTab.click();
  await sleep(120);
  assert.equal(w.document.querySelector("#cfg-panel h2")?.textContent?.trim(), "Conectores");
  assert.equal(w.document.querySelector("#cfg-sub-operation"), null, "MCP sub-tab is removed");
  assert.equal(w.document.querySelector("#cfg-sub-plugins"), null, "plugins sub-tab is removed");
  assert.equal(w.document.querySelector("#cfg-sub-memory"), null, "the deprecated memory sub-tab is gone");
  assert.equal(w.document.querySelector('#cfg-panel [role="tablist"]'), null, "single-tab entry omits sub-tablist");

  const catalog = w.document.querySelector("[data-connectors-catalog]");
  assert.ok(catalog, "connectors catalog mounts");
  for (const activeId of ["cloudflare", "github"]) {
    const card = catalog.querySelector(`[data-connector="${activeId}"]`);
    assert.ok(card, `${activeId} card renders`);
    assert.ok(card.querySelector("button"), `${activeId} card offers an action button`);
  }
  for (const soonId of ["linear", "jira", "confluence", "notion", "drive"]) {
    const card = catalog.querySelector(`[data-connector="${soonId}"]`);
    assert.ok(card, `${soonId} card renders`);
    assert.equal(card.getAttribute("data-state"), "coming_soon");
    assert.ok(card.textContent?.includes("Próximamente"), `${soonId} shows Próximamente badge`);
    assert.equal(card.querySelector("button"), null, `${soonId} has no connect button`);
  }

  assert.deepEqual(app.failures, []);
});

test("Conectores shows connected GitHub and connectable Cloudflare cards with dialogs, and marks others Próximamente", async () => {
  const es = JSON.parse(readFileSync(join(DESKTOP_ROOT, "src/locales/es/settings.json"), "utf8"));
  const app = await boot("listo", "settings-connectors-cards", {
    ...RESPONSES,
    list_language_packs: [],
    list_bundled_language_packs: [],
    account_credentials_list: () => ({ workspace: "w", recipients: [], credentials: [], local_only: [] }),
    danil_edge_fetch: (args) => {
      if (args.method === "GET" && args.path === "/v1/credentials/providers") {
        return {
          status: 200,
          body: {
            items: [
              {
                provider: "cloudflare",
                enabled: true,
                kind: "oauth",
                modes: ["personal"],
                expiring_tokens: true,
                connection: { state: "not_connected", account: null, email: null, connected_at: null },
              },
              {
                provider: "github",
                enabled: true,
                kind: "oauth",
                modes: ["personal"],
                expiring_tokens: false,
                connection: { state: "connected", account: "octocat", email: null, connected_at: "2026-12-01T00:00:00Z" },
              },
            ],
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const doc = app.w.document;

  doc.querySelector('button[aria-label="Configuración"]')?.click();
  await sleep(100);
  doc.querySelector("#cfg-tab-connections")?.click();
  await sleep(120);

  assert.equal(doc.querySelector("#cfg-sub-operation"), null);
  assert.equal(doc.querySelector("#cfg-sub-plugins"), null);
  assert.equal(doc.querySelector('#cfg-panel [role="tablist"]'), null);

  const catalog = doc.querySelector("[data-connectors-catalog]");
  assert.ok(catalog, "connectors catalog must render");

  const ghCard = catalog.querySelector('[data-connector="github"]');
  assert.ok(ghCard, "GitHub card must render");
  assert.equal(ghCard.getAttribute("data-state"), "connected");
  assert.ok(ghCard.textContent?.includes("octocat"), "connected GitHub card must display account label");
  ghCard.querySelector("button")?.click();
  await sleep(60);
  const ghDialog = doc.querySelector('[data-connector-dialog="github"]');
  assert.ok(ghDialog, "GitHub card action must open GitHub dialog");
  [...ghDialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Listo")?.click();
  await sleep(60);
  assert.equal(doc.querySelector('[data-connector-dialog="github"]'), null, "clicking Listo closes GitHub dialog");

  const cfCard = catalog.querySelector('[data-connector="cloudflare"]');
  assert.ok(cfCard, "Cloudflare card must render");
  assert.equal(cfCard.getAttribute("data-state"), "not_connected");
  assert.ok(
    cfCard.textContent?.includes(es["settings.connectors.cloudflare.summary_long"]),
    "Cloudflare card shows full summary_long description",
  );
  cfCard.querySelector("button")?.click();
  await sleep(60);
  const cfDialog = doc.querySelector('[data-connector-dialog="cloudflare"]');
  assert.ok(cfDialog, "Cloudflare card action must open Cloudflare dialog");
  [...cfDialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancelar")?.click();
  await sleep(60);
  assert.equal(doc.querySelector('[data-connector-dialog="cloudflare"]'), null, "clicking Cancelar closes Cloudflare dialog");

  for (const soonId of ["linear", "jira", "confluence", "notion", "drive"]) {
    const card = catalog.querySelector(`[data-connector="${soonId}"]`);
    assert.ok(card, `${soonId} card must render`);
    assert.equal(card.getAttribute("data-state"), "coming_soon");
    assert.ok(card.textContent?.includes("Próximamente"), `${soonId} shows Próximamente badge`);
    assert.ok(
      card.textContent?.includes(es[`settings.connectors.${soonId}.summary_long`]),
      `${soonId} shows full summary_long description`,
    );
    assert.equal(card.querySelector("button"), null, `${soonId} has no action button`);
  }

  assert.deepEqual(app.failures, []);
});

test("Conectores y menú izquierdo muestran WhatsApp/Instagram/Web + APIs HTTP unificados sin dropdown Conexiones", async () => {
  const edgeCalls = [];
  const workspaces = {
    workspaces: [
      { id: "w", name: "W", context_root: null, sessions: 0, account: { org: "org_1", account_id: "ctx_1" } },
    ],
    active: "w",
  };
  const app = await boot("listo", "settings-unified-channels-and-menu", {
    ...RESPONSES,
    list_workspaces: () => workspaces,
    workspaces_startup: () => workspaces,
    danil_session_status: () => ({
      state: "connected",
      default_context: "ctx_1",
      sessions: [
        {
          family: "fam_1",
          email: "user@example.com",
          contexts: [{ context_id: "ctx_1", org: "org_1", org_name: "Acme", plan: "pro", workspaces: "all", role: "owner" }],
        },
      ],
    }),
    list_language_packs: [],
    list_bundled_language_packs: [],
    account_credentials_list: () => ({ workspace: "w", recipients: [], credentials: [], local_only: [] }),
    danil_edge_fetch: (args) => {
      if (args.method === "GET" && args.path === "/v1/identity/me") {
        return { status: 200, body: { id: "person" } };
      }
      if (args.method === "GET" && args.path === "/v1/workspaces") {
        return {
          status: 200,
          body: {
            items: [{ id: "1000000000130", org: "org_1", name: "W", engine_workspace_id: "w" }],
          },
        };
      }
      if (args.method === "GET" && args.path === "/v1/credentials/providers") {
        return {
          status: 200,
          body: {
            items: [
              {
                provider: "cloudflare",
                enabled: true,
                kind: "oauth",
                modes: ["personal"],
                expiring_tokens: true,
                connection: { state: "not_connected", account: null, email: null, connected_at: null },
              },
              {
                provider: "github",
                enabled: true,
                kind: "oauth",
                modes: ["personal"],
                expiring_tokens: false,
                connection: { state: "connected", account: "octocat", email: null, connected_at: "2026-12-01T00:00:00Z" },
              },
            ],
          },
        };
      }
      if (args.method === "GET" && args.path === "/v1/messaging/channels") {
        edgeCalls.push({ path: args.path, context: args.context, workspaceId: args.workspaceId });
        return {
          status: 200,
          body: {
            data: [
              {
                id: "ch_wa_1",
                channel_type: "whatsapp",
                name: "Danil Onboarding",
                identity: "+52 1 81 3138 4637",
                status: "active",
              },
              {
                id: "ch_wa_2",
                channel_type: "whatsapp",
                name: "Ventas Norte",
                identity: "+52 1 81 9900 1122",
                status: "active",
              },
              {
                id: "ch_ig_1",
                channel_type: "instagram",
                name: "@danil.oficial",
                identity: "ig_1",
                status: "active",
              },
            ],
          },
        };
      }
      if (args.method === "GET" && args.path === "/v1/connectors/custom") {
        edgeCalls.push({ path: args.path, context: args.context, workspaceId: args.workspaceId });
        return {
          status: 200,
          body: {
            items: [
              {
                id: "conn_1",
                slug: "bitrix24",
                display_name: "Bitrix24 CRM",
                state: "active",
                operations: [{ operation: "crear_lead" }, { operation: "buscar_contacto" }],
              },
            ],
          },
        };
      }
      return { status: 404, body: {} };
    },
  });
  const doc = app.w.document;
  for (let i = 0; i < 60 && !doc.querySelector('[data-workspace-context="ctx_1"]'); i++) await sleep(25);

  const trigger = doc.querySelector("button[data-mcp-trigger]");
  assert.ok(trigger, "mcp trigger button renders");
  trigger.click();
  await sleep(160);

  assert.ok(
    edgeCalls.some((c) => c.path === "/v1/messaging/channels" && c.context === "ctx_1" && c.workspaceId === "1000000000130"),
    "channels read sends Desk context and platform workspaceId",
  );
  assert.ok(
    edgeCalls.some((c) => c.path === "/v1/connectors/custom" && c.context === "ctx_1" && c.workspaceId === "1000000000130"),
    "custom connectors read sends Desk context and platform workspaceId",
  );

  assert.equal(doc.querySelector("[data-mcp-connections-toggle]"), null, "prototype Conexiones dropdown is removed");
  assert.equal(doc.querySelector("#mcp-group-conexiones"), null, "prototype Conexiones group is removed");

  const waMenu = doc.querySelector('[data-menu-channel="whatsapp"]');
  const igMenu = doc.querySelector('[data-menu-channel="instagram"]');
  const webMenu = doc.querySelector('[data-menu-channel="web"]');
  const httpMenu = doc.querySelector("[data-menu-http-apis]");
  assert.ok(waMenu && igMenu && webMenu && httpMenu, "channels and APIs HTTP render in left menu");
  assert.ok(waMenu.textContent?.includes("Danil Onboarding"), "WhatsApp menu row displays connected channel chip");
  assert.ok(waMenu.textContent?.includes("+1"), "WhatsApp menu row shows overflow counter");
  assert.ok(igMenu.textContent?.includes("@danil.oficial"), "Instagram menu row displays connected handle");
  assert.ok(webMenu.textContent?.includes("Conectar"), "Unconnected Web row offers quick connect");
  assert.ok(httpMenu.textContent?.includes("Bitrix24 CRM"), "APIs HTTP row displays connected custom connector");

  trigger.click();
  await sleep(60);

  doc.querySelector('button[aria-label="Configuración"]')?.click();
  await sleep(100);
  doc.querySelector("#cfg-tab-connections")?.click();
  await sleep(180);

  const catalog = doc.querySelector("[data-connectors-catalog]");
  assert.ok(catalog, "connectors catalog renders");
  assert.equal(catalog.querySelectorAll("ul").length, 1, "all connectors live in a single grid without border sections");

  const waCard = catalog.querySelector('[data-connector="whatsapp"]');
  const igCard = catalog.querySelector('[data-connector="instagram"]');
  const webCard = catalog.querySelector('[data-connector="web"]');
  const httpCard = catalog.querySelector('[data-connector="http_apis"]');
  assert.ok(waCard && igCard && webCard && httpCard, "channel cards and APIs HTTP card render");
  assert.equal(waCard.getAttribute("data-state"), "connected");
  assert.ok(waCard.querySelector('[data-channel-label="Danil Onboarding"]'), "WhatsApp card renders Danil Onboarding label");
  assert.ok(waCard.querySelector('[data-channel-label="Ventas Norte"]'), "WhatsApp card renders Ventas Norte label");
  assert.equal(igCard.getAttribute("data-state"), "connected");
  assert.ok(igCard.querySelector('[data-channel-label="@danil.oficial"]'), "Instagram card renders handle label");
  assert.equal(webCard.getAttribute("data-state"), "not_connected");
  assert.equal(httpCard.getAttribute("data-state"), "connected");
  assert.ok(httpCard.querySelector('[data-http-connector-label="Bitrix24 CRM"]'), "APIs HTTP card renders Bitrix24 CRM label");
  assert.ok(httpCard.textContent?.includes("2 tools HTTP"), "APIs HTTP card shows HTTP tools count");

  httpCard.querySelector("button")?.click();
  await sleep(120);
  assert.equal(doc.querySelector("[data-connectors-catalog]"), null, "Settings closes after opening HTTP APIs");
  assert.ok(doc.querySelector('[data-plugin-frame="messaging"]'), "messaging plugin frame opens");

  assert.deepEqual(app.failures, []);
});
