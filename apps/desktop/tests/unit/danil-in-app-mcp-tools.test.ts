import assert from "node:assert/strict";
import { test } from "node:test";
import { isDanilSessionMcpServer, managedMcpBadgeKey } from "../../../../packages/features/settings/src/model/mcp-session.ts";

test("built-in Danil in-app MCP server is distinguished from Harness-governed servers", () => {
  const builtIn = {
    name: "danil",
    detalle: "https://edge.danil.ai/v1/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(builtIn), true);
  assert.equal(managedMcpBadgeKey(builtIn), "settings.tools.danil_session");

  const apiHostBuiltIn = {
    name: "danil",
    detalle: "https://api.danil.ai/v1/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(apiHostBuiltIn), true);
  assert.equal(managedMcpBadgeKey(apiHostBuiltIn), "settings.tools.danil_session");

  const harnessOther = {
    name: "jira",
    detalle: "https://mcp.atlassian.com/v1/sse",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessOther), false);
  assert.equal(managedMcpBadgeKey(harnessOther), "settings.tools.harness");

  const harnessNamedDanil = {
    name: "danil",
    detalle: "https://corp.internal/mcp",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessNamedDanil), false);
  assert.equal(managedMcpBadgeKey(harnessNamedDanil), "settings.tools.harness");

  const manualDanil = {
    name: "danil",
    detalle: "https://edge.danil.ai/v1/mcp (Danil session)",
    managed: false,
  };
  assert.equal(isDanilSessionMcpServer(manualDanil), false);
  assert.equal(managedMcpBadgeKey(manualDanil), "settings.tools.harness");

  const connectorsBuiltIn = {
    name: "danil-connectors",
    detalle: "https://edge.danil.ai/v1/credentials/relay/mcp (Danil session)",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(connectorsBuiltIn), true);
  assert.equal(managedMcpBadgeKey(connectorsBuiltIn), "settings.tools.danil_session");

  const harnessNamedConnectors = {
    name: "danil-connectors",
    detalle: "https://corp.internal/relay/mcp",
    managed: true,
  };
  assert.equal(isDanilSessionMcpServer(harnessNamedConnectors), false);
  assert.equal(managedMcpBadgeKey(harnessNamedConnectors), "settings.tools.harness");
});
