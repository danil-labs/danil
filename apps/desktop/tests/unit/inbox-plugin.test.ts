import assert from "node:assert/strict";
import test from "node:test";
import { buildPluginUrl, inboxAgentPlugin } from "../../../../packages/shell/src/shell/inbox-plugin.ts";

test("buildPluginUrl appends module, agent_id, tab, and hide_agent_list query params when set", () => {
  const url = buildPluginUrl("https://messaging.danil.ai", {
    module: "agents",
    agentId: "ag_123",
    tab: "test",
    hideAgentList: true,
  });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("module"), "agents");
  assert.equal(parsed.searchParams.get("agent_id"), "ag_123");
  assert.equal(parsed.searchParams.get("tab"), "test");
  assert.equal(parsed.searchParams.get("hide_agent_list"), "1");
});

test("buildPluginUrl omits tab when absent or null", () => {
  const url = buildPluginUrl("https://messaging.danil.ai", {
    module: "inbox",
    tab: null,
    hideAgentList: true,
  });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("module"), "inbox");
  assert.equal(parsed.searchParams.has("tab"), false);
  assert.equal(parsed.searchParams.get("hide_agent_list"), "1");
});

test("inboxAgentPlugin defaults to the live test tab and allows explicit tab override", () => {
  const defaultNav = inboxAgentPlugin("ag_42", "Ventas");
  assert.deepEqual(defaultNav.navigation, {
    module: "agents",
    agentId: "ag_42",
    tab: "test",
    hideAgentList: true,
  });

  const configNav = inboxAgentPlugin("ag_42", "Ventas", "general");
  assert.deepEqual(configNav.navigation, {
    module: "agents",
    agentId: "ag_42",
    tab: "general",
    hideAgentList: true,
  });

  const noTabNav = inboxAgentPlugin("ag_42", "Ventas", null);
  assert.deepEqual(noTabNav.navigation, {
    module: "agents",
    agentId: "ag_42",
    hideAgentList: true,
  });
});
