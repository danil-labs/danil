import assert from "node:assert/strict";
import test from "node:test";
import { SETTINGS_ENTRIES, settingsTarget } from "../../../../packages/features/settings/src/model/settings-entries.ts";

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
  assert.deepEqual(settingsTarget("plugins"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("operation"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("connectors"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("drive"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("cloudflare"), { entry: "connections", tab: "connectors" });
  assert.equal(settingsTarget("zotero"), null);
  assert.deepEqual(settingsTarget("mcp"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("memory"), { entry: "connections", tab: "connectors" });
  assert.deepEqual(settingsTarget("conexiones"), { entry: "personal-ai-agent", tab: "external" });
  assert.deepEqual(settingsTarget("external"), { entry: "personal-ai-agent", tab: "external" });
  assert.deepEqual(settingsTarget("personal-ai-agent"), { entry: "personal-ai-agent", tab: null });
  assert.equal(settingsTarget("projects"), null);
  assert.equal(settingsTarget("proyectos"), null);
  assert.equal(settingsTarget("secrets"), null);
  assert.equal(settingsTarget("secretos"), null);
  assert.deepEqual(settingsTarget("radiant"), { entry: "connections", tab: "connectors" });
  assert.equal(settingsTarget("integrations"), null);
  assert.equal(settingsTarget("support"), null);
  assert.equal(settingsTarget("customers"), null);
  assert.deepEqual(settingsTarget("connections"), { entry: "connections", tab: null });
  assert.deepEqual(settingsTarget("extensions"), { entry: "extensions", tab: null });
  assert.deepEqual(settingsTarget("computer-use"), { entry: "computer-use", tab: null });
  assert.deepEqual(settingsTarget("maintenance"), { entry: "maintenance", tab: null });
  assert.deepEqual(settingsTarget("download"), { entry: "maintenance", tab: null });
});

test("twelve flat entries in final order, extensions after connections, computer-use before maintenance, maintenance in footer, every tab in exactly one", () => {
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
      "connections",
      "extensions",
      "personal-ai-agent",
      "computer-use",
      "maintenance",
    ],
  );
  assert.deepEqual([...SETTINGS_ENTRIES[0].tabs], ["general"]);
  assert.deepEqual([...SETTINGS_ENTRIES[1].tabs], ["appearance"]);
  const accountIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "account");
  const securityIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "security");
  const connectionsIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "connections");
  const extensionsIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "extensions");
  const personalAgentIndex = SETTINGS_ENTRIES.findIndex((e) => e.id === "personal-ai-agent");
  const maintenance = SETTINGS_ENTRIES.find((e) => e.id === "maintenance");
  assert.deepEqual([...SETTINGS_ENTRIES[accountIndex].tabs], ["cuenta-danil"]);
  assert.equal(securityIndex, accountIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[securityIndex].tabs], ["security"]);
  assert.ok(!(SETTINGS_ENTRIES[accountIndex].tabs as readonly string[]).includes("security"));
  assert.deepEqual([...SETTINGS_ENTRIES[connectionsIndex].tabs], ["connectors"]);
  assert.equal(extensionsIndex, connectionsIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[extensionsIndex].tabs], ["extensions"]);
  assert.equal(personalAgentIndex, extensionsIndex + 1);
  assert.deepEqual([...SETTINGS_ENTRIES[personalAgentIndex].tabs], ["external"]);
  assert.ok(maintenance && "footer" in maintenance && maintenance.footer === true);
  assert.deepEqual(maintenance ? [...maintenance.tabs] : [], ["maintenance"]);
  const tabs: string[] = SETTINGS_ENTRIES.flatMap((e) => [...e.tabs]);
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
