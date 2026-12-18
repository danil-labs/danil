/**
 * Modelo puro para gestionar servidores MCP personalizados del workspace.
 * Construye bloques desde formulario, previsualiza JSON pegado y clasifica
 * servidores sin exponer secretos.
 */
import { maskServerSource } from "./secretScan.ts";

/** Espeja `nombre_valido` en `danil-engine/crates/existing-runtime/src/runtime/mcp.rs`. */
export const MCP_SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RESERVED_MCP_NAMES = new Set(["memory"]);

export type CustomMcpAuthKind = "none" | "bearer" | "headers";

export type CustomMcpHeader = {
  key: string;
  value: string;
};

export type CustomMcpFormInput = {
  name: string;
  url: string;
  auth: CustomMcpAuthKind;
  bearerToken?: string;
  headers?: readonly CustomMcpHeader[];
};

export type BuildMcpBlockError =
  | { kind: "name_empty" }
  | { kind: "name_invalid" }
  | { kind: "name_reserved" }
  | { kind: "url_empty" }
  | { kind: "url_invalid" }
  | { kind: "bearer_empty" }
  | { kind: "headers_empty" }
  | { kind: "header_incomplete" };

export type BuildMcpBlockResult =
  | { ok: true; name: string; block: string }
  | { ok: false; error: BuildMcpBlockError };

export type ParsedMcpServerPreview = {
  name: string;
  urlOrCommand: string;
  hasAuth: boolean;
};

export type ParseMcpBlockError =
  | { kind: "empty" }
  | { kind: "invalid_json" }
  | { kind: "not_object" }
  | { kind: "no_servers" }
  | { kind: "invalid_entry"; name: string }
  | { kind: "invalid_name"; name: string }
  | { kind: "reserved_name"; name: string };

export type ParseMcpBlockResult =
  | { ok: true; servers: ParsedMcpServerPreview[]; block: string }
  | { ok: false; error: ParseMcpBlockError };

export type McpServerEntry = {
  name: string;
  detalle: string;
  managed?: boolean;
};

export type ClassifiedMcpServer = {
  name: string;
  source: string;
  managed: boolean;
  removable: boolean;
};

export type ClassifiedMcpServers = {
  custom: ClassifiedMcpServer[];
  managed: ClassifiedMcpServer[];
  all: ClassifiedMcpServer[];
};

export type McpMutationErrorKind =
  | "mcp_values_over_relay"
  | "mcp_block_invalid"
  | "name_taken"
  | "invalid_name";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateMcpServerName(raw: string): "name_empty" | "name_invalid" | "name_reserved" | null {
  const name = raw.trim();
  if (!name) return "name_empty";
  if (!MCP_SERVER_NAME_RE.test(name)) return "name_invalid";
  if (RESERVED_MCP_NAMES.has(name.toLowerCase())) return "name_reserved";
  return null;
}

export function validateMcpUrl(raw: string): "url_empty" | "url_invalid" | null {
  const value = raw.trim();
  if (!value) return "url_empty";
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "url_invalid";
    if (!parsed.hostname) return "url_invalid";
    return null;
  } catch {
    return "url_invalid";
  }
}

export function buildCustomMcpBlock(input: CustomMcpFormInput): BuildMcpBlockResult {
  const nameError = validateMcpServerName(input.name);
  if (nameError) return { ok: false, error: { kind: nameError } };

  const urlError = validateMcpUrl(input.url);
  if (urlError) return { ok: false, error: { kind: urlError } };

  const name = input.name.trim();
  const url = input.url.trim();
  const entry: { url: string; headers?: Record<string, string> } = { url };

  if (input.auth === "bearer") {
    const cleaned = (input.bearerToken ?? "").trim().replace(/^bearer\s+/i, "").trim();
    if (!cleaned) return { ok: false, error: { kind: "bearer_empty" } };
    entry.headers = { Authorization: `Bearer ${cleaned}` };
  } else if (input.auth === "headers") {
    const built: Record<string, string> = {};
    for (const row of input.headers ?? []) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (!k && !v) continue;
      if (!k || !v) return { ok: false, error: { kind: "header_incomplete" } };
      built[k] = v;
    }
    if (Object.keys(built).length === 0) return { ok: false, error: { kind: "headers_empty" } };
    entry.headers = built;
  }

  return {
    ok: true,
    name,
    block: JSON.stringify({ mcpServers: { [name]: entry } }, null, 2),
  };
}

function extractSource(entry: Record<string, unknown>): string {
  for (const key of ["url", "httpUrl", "command"] as const) {
    const raw = entry[key];
    if (typeof raw === "string" && raw.trim()) {
      return maskServerSource(raw.trim());
    }
  }
  return "";
}

function hasNonEmptyMap(value: unknown): boolean {
  return isRecord(value) && Object.values(value).some((v) => v !== null && v !== undefined && String(v).trim().length > 0);
}

function detectAuth(entry: Record<string, unknown>): boolean {
  if (hasNonEmptyMap(entry.headers) || hasNonEmptyMap(entry.env)) return true;
  for (const key of ["authorization", "token", "apiKey", "auth"] as const) {
    const v = entry[key];
    if (typeof v === "string" && v.trim().length > 0) return true;
  }
  return false;
}

export function parseMcpBlockPreview(raw: string): ParseMcpBlockResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: { kind: "empty" } };

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: { kind: "invalid_json" } };
  }

  if (!isRecord(parsed)) return { ok: false, error: { kind: "not_object" } };

  const container = "mcpServers" in parsed ? parsed.mcpServers : parsed;
  if (!isRecord(container)) return { ok: false, error: { kind: "no_servers" } };

  const entries = Object.entries(container);
  if (entries.length === 0) return { ok: false, error: { kind: "no_servers" } };

  const servers: ParsedMcpServerPreview[] = [];
  for (const [name, value] of entries) {
    const nameError = validateMcpServerName(name);
    if (nameError === "name_reserved") return { ok: false, error: { kind: "reserved_name", name } };
    if (nameError) return { ok: false, error: { kind: "invalid_name", name } };
    if (!isRecord(value)) return { ok: false, error: { kind: "invalid_entry", name } };

    servers.push({
      name,
      urlOrCommand: extractSource(value),
      hasAuth: detectAuth(value),
    });
  }

  return { ok: true, servers, block: JSON.stringify(parsed) };
}

export function classifyMcpServers(servers: readonly McpServerEntry[]): ClassifiedMcpServers {
  const byName = (a: ClassifiedMcpServer, b: ClassifiedMcpServer) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

  const custom: ClassifiedMcpServer[] = [];
  const managed: ClassifiedMcpServer[] = [];

  for (const server of servers) {
    const isManaged = Boolean(server.managed);
    const item: ClassifiedMcpServer = {
      name: server.name,
      source: maskServerSource(server.detalle ?? ""),
      managed: isManaged,
      removable: !isManaged,
    };
    if (isManaged) managed.push(item);
    else custom.push(item);
  }

  custom.sort(byName);
  managed.sort(byName);

  return { custom, managed, all: [...custom, ...managed] };
}

export function mcpMutationErrorKind(error: unknown): McpMutationErrorKind | null {
  if (!isRecord(error)) return null;
  const code = typeof error.code === "string" ? error.code : null;
  const detail = typeof error.detail === "string" ? error.detail : null;
  const what = isRecord(error.what) && typeof error.what.clave === "string" ? error.what.clave : null;

  if (code === "mcp_values_over_relay" || detail === "mcp_values_over_relay") return "mcp_values_over_relay";
  if (code === "mcp_block_invalid" || detail === "mcp_block_invalid") return "mcp_block_invalid";
  if (what === "mcp.error.name_taken" || code === "name_taken") return "name_taken";
  if (what === "mcp.error.invalid_name" || code === "invalid_name") return "invalid_name";
  return null;
}
