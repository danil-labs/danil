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
