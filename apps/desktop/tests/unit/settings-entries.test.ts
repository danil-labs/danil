import assert from "node:assert/strict";
import test from "node:test";
import { SETTINGS_ENTRIES, settingsTarget } from "../../../../packages/features/settings/src/model/settings-entries.ts";
import { connectIntentOf, connectRequest } from "../../../../packages/ui/src/lib/chat/links.ts";

test("old settings ids open the entry and tab that now hold them", () => {
  assert.deepEqual(settingsTarget("general"), { entry: "general", tab: null });
  assert.deepEqual(settingsTarget("notify"), { entry: "general", tab: null });
  assert.deepEqual(settingsTarget("notifications"), { entry: "general", tab: null });
  assert.deepEqual(settingsTarget("appearance"), { entry: "appearance", tab: null });
  assert.deepEqual(settingsTarget("account"), { entry: "account", tab: null });
  assert.deepEqual(settingsTarget("cuenta-danil"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("emails"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("usage"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("plan"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("billing"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("business"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("fiscal"), { entry: "account", tab: "cuenta-danil" });
  assert.deepEqual(settingsTarget("security"), { entry: "security", tab: null });
  assert.equal(settingsTarget("workspaces"), null);
  assert.equal(settingsTarget("preferences"), null);
  assert.deepEqual(settingsTarget("languages"), { entry: "general", tab: null });
  assert.deepEqual(settingsTarget("proveedores-ia"), { entry: "ai-accounts", tab: "proveedores-ia" });
  assert.equal(settingsTarget("machines"), null);
  assert.equal(settingsTarget("entorno"), null);
  assert.equal(settingsTarget("activity"), null);
  assert.deepEqual(settingsTarget("fuentes"), { entry: "source-control", tab: "fuentes" });
  assert.deepEqual(settingsTarget("source-control"), { entry: "source-control", tab: null });
  assert.deepEqual(settingsTarget("plugins"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("operation"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("connectors"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("connections"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("drive"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("cloudflare"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("github"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("libreoffice"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("inventory"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("messaging"), { entry: "extensions", tab: null });
  assert.equal(settingsTarget("zotero"), null);
  assert.deepEqual(settingsTarget("mcp"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("memory"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("conexiones"), { entry: "personal-ai-agent", tab: "external" });
  assert.deepEqual(settingsTarget("external"), { entry: "personal-ai-agent", tab: "external" });
  assert.deepEqual(settingsTarget("personal-ai-agent"), { entry: "personal-ai-agent", tab: null });
  assert.equal(settingsTarget("projects"), null);
  assert.equal(settingsTarget("proyectos"), null);
  assert.equal(settingsTarget("secrets"), null);
  assert.equal(settingsTarget("secretos"), null);
  assert.deepEqual(settingsTarget("radiant"), { entry: "extensions", tab: null });
  assert.equal(settingsTarget("integrations"), null);
  assert.equal(settingsTarget("support"), null);
  assert.equal(settingsTarget("customers"), null);
  assert.deepEqual(settingsTarget("extensions"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("computer-use"), { entry: "general", tab: null });
  assert.deepEqual(settingsTarget("maintenance"), { entry: "maintenance", tab: null });
  assert.deepEqual(settingsTarget("download"), { entry: "maintenance", tab: null });
});

test("ten flat entries in final order (nine main + maintenance footer), unified extensions without separate connections entry, every tab in exactly one", () => {
  assert.deepEqual(
    SETTINGS_ENTRIES.map((e) => e.id),
    [
      "general",
      "appearance",
      "account",
      "security",
      "ai-accounts",
      "source-control",
      "agents-skills",
      "extensions",
      "personal-ai-agent",
      "maintenance",
    ],
  );
  assert.deepEqual([...SETTINGS_ENTRIES[0].tabs], ["general"]);
  assert.deepEqual([...SETTINGS_ENTRIES[1].tabs], ["appearance"]);
  const accountIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "account");
  const securityIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "security");
  const agentsIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "agents-skills");
  const extensionsIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "extensions");
  const personalAgentIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "personal-ai-agent");
  const maintenance = SETTINGS_ENTRIES.find((e) => e.id === "maintenance");
  assert.deepEqual([...SETTINGS_ENTRIES[accountIndex].tabs], ["cuenta-danil"]);
  assert.equal(securityIndex, accountIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[securityIndex].tabs], ["security"]);
  assert.ok(!(SETTINGS_ENTRIES[accountIndex].tabs as readonly string[]).includes("security"));
  assert.equal(extensionsIndex, agentsIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[extensionsIndex].tabs], ["extensions"]);
  assert.equal(personalAgentIndex, extensionsIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[personalAgentIndex].tabs], ["external"]);
  assert.ok(maintenance && "footer" in maintenance && maintenance.footer === true);
  assert.deepEqual(maintenance ? [...maintenance.tabs] : [], ["maintenance"]);
  const tabs: string[] = SETTINGS_ENTRIES.flatMap((e) => [...e.tabs]);
  assert.ok(!tabs.includes("connectors"));
  assert.ok(!tabs.includes("operation"));
  assert.ok(!tabs.includes("plugins"));
  assert.ok(!tabs.includes("languages"));
  assert.ok(!tabs.includes("workspaces"));
  assert.ok(!tabs.includes("notify"));
  assert.ok(!tabs.includes("download"));
  assert.ok(!tabs.includes("emails"));
  assert.ok(!tabs.includes("usage"));
  assert.ok(!tabs.includes("plan"));
  assert.ok(!tabs.includes("business"));
  assert.ok(!tabs.includes("fiscal"));
  assert.equal(new Set(tabs).size, tabs.length);
});

test("un pedido connect:<slug> abre Plugins con su intención; un id de panel nunca es un plugin", () => {
  assert.equal(connectRequest("cloudflare"), "connect:cloudflare");
  assert.equal(connectIntentOf("connect:cloudflare"), "cloudflare");
  assert.equal(connectIntentOf("connect:Stripe"), "stripe");
  assert.deepEqual(settingsTarget("connect:stripe"), { entry: "extensions", tab: null });
  assert.equal(connectIntentOf("general"), null);
  assert.equal(connectIntentOf("extensions"), null);
  assert.equal(connectIntentOf("connect:../x"), null);
  assert.equal(connectIntentOf(undefined), null);
  // Un id de proveedor suelto (enlaces guardados) solo abre la página; no pide conectar nada.
  assert.equal(connectIntentOf("cloudflare"), null);
});
