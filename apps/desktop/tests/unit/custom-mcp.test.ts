import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomMcpBlock,
  classifyMcpServers,
  mcpMutationErrorKind,
  parseMcpBlockPreview,
  validateMcpServerName,
  validateMcpUrl,
} from "../../../../packages/features/settings/src/model/custom-mcp.ts";

test("validateMcpServerName enforces engine rules and reserved names", () => {
  assert.equal(validateMcpServerName("danil-crm"), null);
  assert.equal(validateMcpServerName("crm_2026"), null);
  assert.equal(validateMcpServerName("A".repeat(64)), null);
  assert.equal(validateMcpServerName(""), "name_empty");
  assert.equal(validateMcpServerName("   "), "name_empty");
  assert.equal(validateMcpServerName("danil crm"), "name_invalid");
  assert.equal(validateMcpServerName("-leading"), "name_invalid");
  assert.equal(validateMcpServerName("crm.prod"), "name_invalid");
  assert.equal(validateMcpServerName("a".repeat(65)), "name_invalid");
  assert.equal(validateMcpServerName("memory"), "name_reserved");
});

test("validateMcpUrl accepts only valid http and https URLs", () => {
  assert.equal(validateMcpUrl("https://crm-mcp.danil.ai/mcp"), null);
  assert.equal(validateMcpUrl("http://localhost:8080/mcp"), null);
  assert.equal(validateMcpUrl(""), "url_empty");
  assert.equal(validateMcpUrl("crm-mcp.danil.ai/mcp"), "url_invalid");
  assert.equal(validateMcpUrl("ftp://crm-mcp.danil.ai/mcp"), "url_invalid");
  assert.equal(validateMcpUrl("javascript:alert(1)"), "url_invalid");
});

test("buildCustomMcpBlock builds blocks for none, bearer and custom headers", () => {
  const noAuth = buildCustomMcpBlock({
    name: "  danil-crm ",
    url: " https://crm-mcp.danil.ai/mcp ",
    auth: "none",
  });
  assert.equal(noAuth.ok, true);
  if (noAuth.ok) {
    assert.equal(noAuth.name, "danil-crm");
    assert.deepEqual(JSON.parse(noAuth.block), {
      mcpServers: {
        "danil-crm": { url: "https://crm-mcp.danil.ai/mcp" },
      },
    });
  }

  const withBearer = buildCustomMcpBlock({
    name: "danil-crm",
    url: "https://crm-mcp.danil.ai/mcp",
    auth: "bearer",
    bearerToken: "dnl_crm_secret_123",
  });
  assert.equal(withBearer.ok, true);
  if (withBearer.ok) {
    assert.deepEqual(JSON.parse(withBearer.block), {
      mcpServers: {
        "danil-crm": {
          url: "https://crm-mcp.danil.ai/mcp",
          headers: { Authorization: "Bearer dnl_crm_secret_123" },
        },
      },
    });
  }

  const withRedundantPrefix = buildCustomMcpBlock({
    name: "danil-crm",
    url: "https://crm-mcp.danil.ai/mcp",
    auth: "bearer",
    bearerToken: "Bearer dnl_crm_secret_456",
  });
  assert.equal(withRedundantPrefix.ok, true);
  if (withRedundantPrefix.ok) {
    assert.deepEqual(JSON.parse(withRedundantPrefix.block), {
      mcpServers: {
        "danil-crm": {
          url: "https://crm-mcp.danil.ai/mcp",
          headers: { Authorization: "Bearer dnl_crm_secret_456" },
        },
      },
    });
  }

  const withHeaders = buildCustomMcpBlock({
    name: "custom-api",
    url: "https://mcp.example.com",
    auth: "headers",
    headers: [
      { key: " X-API-Key ", value: " key-123 " },
      { key: "", value: "" },
      { key: "X-Org", value: "sales" },
    ],
  });
  assert.equal(withHeaders.ok, true);
  if (withHeaders.ok) {
    assert.deepEqual(JSON.parse(withHeaders.block), {
      mcpServers: {
        "custom-api": {
          url: "https://mcp.example.com",
          headers: { "X-API-Key": "key-123", "X-Org": "sales" },
        },
      },
    });
  }
});

test("buildCustomMcpBlock reports validation errors clearly", () => {
  assert.deepEqual(buildCustomMcpBlock({ name: "", url: "https://a.ai", auth: "none" }), {
    ok: false,
    error: { kind: "name_empty" },
  });
  assert.deepEqual(buildCustomMcpBlock({ name: "bad name", url: "https://a.ai", auth: "none" }), {
    ok: false,
    error: { kind: "name_invalid" },
  });
  assert.deepEqual(buildCustomMcpBlock({ name: "crm", url: "not-a-url", auth: "none" }), {
    ok: false,
    error: { kind: "url_invalid" },
  });
  assert.deepEqual(buildCustomMcpBlock({ name: "crm", url: "https://a.ai", auth: "bearer", bearerToken: "  " }), {
    ok: false,
    error: { kind: "bearer_empty" },
  });
  assert.deepEqual(
    buildCustomMcpBlock({ name: "crm", url: "https://a.ai", auth: "headers", headers: [{ key: "", value: "" }] }),
    { ok: false, error: { kind: "headers_empty" } },
  );
  assert.deepEqual(
    buildCustomMcpBlock({
      name: "crm",
      url: "https://a.ai",
      auth: "headers",
      headers: [{ key: "Authorization", value: "" }],
    }),
    { ok: false, error: { kind: "header_incomplete" } },
  );
});

test("parseMcpBlockPreview extracts servers, masks secrets and detects auth", () => {
  const block = JSON.stringify({
    mcpServers: {
      "danil-crm": {
        url: "https://crm-mcp.danil.ai/mcp?api_key=supersecret",
        headers: { Authorization: "Bearer dnl_crm_123456" },
      },
      local_cli: {
        command: "npx @acme/mcp --token secretval",
        env: { ACME_TOKEN: "abc" },
      },
      open_docs: {
        httpUrl: "https://docs.example.com/mcp",
      },
    },
  });

  const parsed = parseMcpBlockPreview(block);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.servers, [
      { name: "danil-crm", urlOrCommand: "https://crm-mcp.danil.ai/mcp?•••", hasAuth: true },
      { name: "local_cli", urlOrCommand: "npx @acme/mcp --token •••", hasAuth: true },
      { name: "open_docs", urlOrCommand: "https://docs.example.com/mcp", hasAuth: false },
    ]);
  }

  const flat = parseMcpBlockPreview(JSON.stringify({ billing: { url: "https://billing.danil.ai/mcp" } }));
  assert.equal(flat.ok, true);
  if (flat.ok) {
    assert.deepEqual(flat.servers, [
      { name: "billing", urlOrCommand: "https://billing.danil.ai/mcp", hasAuth: false },
    ]);
  }
});

test("parseMcpBlockPreview rejects empty, malformed and invalid entries", () => {
  assert.deepEqual(parseMcpBlockPreview("   "), { ok: false, error: { kind: "empty" } });
  assert.deepEqual(parseMcpBlockPreview("{ broken"), { ok: false, error: { kind: "invalid_json" } });
  assert.deepEqual(parseMcpBlockPreview("[]"), { ok: false, error: { kind: "not_object" } });
  assert.deepEqual(parseMcpBlockPreview(JSON.stringify({ mcpServers: {} })), {
    ok: false,
    error: { kind: "no_servers" },
  });
  assert.deepEqual(parseMcpBlockPreview(JSON.stringify({ mcpServers: { "bad name": { url: "https://a.ai" } } })), {
    ok: false,
    error: { kind: "invalid_name", name: "bad name" },
  });
  assert.deepEqual(parseMcpBlockPreview(JSON.stringify({ mcpServers: { memory: { url: "https://a.ai" } } })), {
    ok: false,
    error: { kind: "reserved_name", name: "memory" },
  });
  assert.deepEqual(parseMcpBlockPreview(JSON.stringify({ mcpServers: { crm: "invalid" } })), {
    ok: false,
    error: { kind: "invalid_entry", name: "crm" },
  });
});

test("classifyMcpServers separates custom vs managed servers and masks secrets", () => {
  const result = classifyMcpServers([
    { name: "danil", detalle: "https://mcp.danil.ai/mcp (Danil session)", managed: true },
    { name: "zeta-crm", detalle: "https://user:pass@crm.danil.ai/mcp?token=abc", managed: false },
    { name: "alpha-crm", detalle: "https://crm-mcp.danil.ai/mcp" },
    { name: "danil-connectors", detalle: "https://connectors.danil.ai/mcp", managed: true },
  ]);

  assert.deepEqual(
    result.custom.map((s) => ({ name: s.name, source: s.source, removable: s.removable })),
    [
      { name: "alpha-crm", source: "https://crm-mcp.danil.ai/mcp", removable: true },
      { name: "zeta-crm", source: "https://crm.danil.ai/mcp?•••", removable: true },
    ],
  );
  assert.deepEqual(
    result.managed.map((s) => ({ name: s.name, managed: s.managed, removable: s.removable })),
    [
      { name: "danil", managed: true, removable: false },
      { name: "danil-connectors", managed: true, removable: false },
    ],
  );
  assert.deepEqual(
    result.all.map((s) => s.name),
    ["alpha-crm", "zeta-crm", "danil", "danil-connectors"],
  );
});

test("mcpMutationErrorKind detects relay and engine MCP errors", () => {
  assert.equal(mcpMutationErrorKind({ code: "mcp_values_over_relay" }), "mcp_values_over_relay");
  assert.equal(mcpMutationErrorKind({ what: "blocked", detail: "mcp_values_over_relay" }), "mcp_values_over_relay");
  assert.equal(mcpMutationErrorKind({ code: "mcp_block_invalid" }), "mcp_block_invalid");
  assert.equal(mcpMutationErrorKind({ what: { clave: "mcp.error.name_taken" }, detail: "memory" }), "name_taken");
  assert.equal(mcpMutationErrorKind({ what: { clave: "mcp.error.invalid_name" }, detail: "bad" }), "invalid_name");
  assert.equal(mcpMutationErrorKind(new Error("other")), null);
});
