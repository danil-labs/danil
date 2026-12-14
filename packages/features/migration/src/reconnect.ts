import type { MigrationReconnectItem } from "./model.ts";

export type ReconnectCategoryKind = "danil" | "ai" | "connections" | "github" | "mcp" | "other";

export type ReconnectProviderId = "claude" | "codex" | "antigravity" | "opencode" | "zcode" | "grok";

export type GroupedReconnectItem = {
  /** Clave estable de deduplicación y de `<For>`. */
  id: string;
  kind: ReconnectCategoryKind;
  /** Proveedor de IA conocido (mapea a `MarcaAgente` en `@danil/ui`). */
  provider?: ReconnectProviderId;
  /** Nombre limpio para marca o etiqueta de respaldo cuando no hay categoría localizada fija. */
  label: string;
};

type ClassifiedEntry = {
  key: string;
  order: number;
  noise: boolean;
  item: GroupedReconnectItem;
};

type ProviderMeta = {
  provider: ReconnectProviderId;
  label: string;
  order: number;
};

const KNOWN_PROVIDERS: Record<string, ProviderMeta> = {
  claude: { provider: "claude", label: "Claude", order: 10 },
  "claude code": { provider: "claude", label: "Claude", order: 10 },
  codex: { provider: "codex", label: "ChatGPT/Codex", order: 11 },
  "chatgpt/codex": { provider: "codex", label: "ChatGPT/Codex", order: 11 },
  openai: { provider: "codex", label: "ChatGPT/Codex", order: 11 },
  antigravity: { provider: "antigravity", label: "Antigravity", order: 12 },
  gemini: { provider: "antigravity", label: "Antigravity", order: 12 },
  opencode: { provider: "opencode", label: "OpenCode", order: 13 },
  zcode: { provider: "zcode", label: "ZCode", order: 14 },
  grok: { provider: "grok", label: "Grok", order: 15 },
};

const WORKSPACE_PREFIX_CHARS = /^[a-z0-9._-]+$/i;
const IDENT_CHARS = /^[a-z0-9_-]+$/i;
const PRESERVED_PREFIXES = new Set(["mcp", "git", "github", "ai", "oauth", "cli"]);
const INTERNAL_RUNTIME_FILES = new Set([
  "danil-token",
  "danil-endpoint.json",
  "danil-endpoint.capabilities.json",
  "danil-runtime.lock",
  "seldon-token",
  "seldon-endpoint.json",
  "seldon-endpoint.capabilities.json",
  "seldon-runtime.lock",
]);

const WINDOWS_DRIVE_PREFIX = /^[a-z]:[/\\]/i;

function extractRuntimeFileCandidate(text: string): string {
  const trimmed = text.trim();
  const searchFrom = WINDOWS_DRIVE_PREFIX.test(trimmed) ? 2 : 0;
  const colon = trimmed.indexOf(":", searchFrom);
  if (colon > 0) {
    return trimmed.slice(0, colon).trim().toLowerCase();
  }
  return trimmed.toLowerCase();
}

function matchesInternalRuntimeFile(value: string): boolean {
  if (!value) return false;
  if (INTERNAL_RUNTIME_FILES.has(value)) return true;
  const basename = value.split(/[/\\]/).pop()?.trim() ?? "";
  return INTERNAL_RUNTIME_FILES.has(basename);
}

function isInternalRuntimeFile(normalized: string): boolean {
  if (matchesInternalRuntimeFile(extractRuntimeFileCandidate(normalized))) {
    return true;
  }
  const withoutPrefix = stripLeadingIdPrefix(normalized);
  if (withoutPrefix === normalized) return false;
  return matchesInternalRuntimeFile(extractRuntimeFileCandidate(withoutPrefix));
}

function isInternalFileExt(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.endsWith(".json") || lower.endsWith(".lock");
}

function isAiNoiseSuffix(suffix: string): boolean {
  const lower = suffix.toLowerCase();
  return lower === "active.json" || lower === "home" || lower === "login" || lower.endsWith(".lock");
}

function isConnectionNoiseDetail(detail: string): boolean {
  const lower = detail.toLowerCase();
  return lower === "active.json" || lower.endsWith(".lock");
}

function isNoiseFileLabel(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower === "boveda.lock" || lower === "active.json") return true;
  return lower.endsWith(".lock") && lower.length > 5 && !lower.includes("/") && !/\s/.test(lower);
}

function collapseWhitespace(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).join(" ");
}

function stripLeadingIdPrefix(normalized: string): string {
  const colon = normalized.indexOf(":");
  if (colon <= 0) return normalized;
  const prefix = normalized.slice(0, colon);
  if (!IDENT_CHARS.test(prefix)) return normalized;
  return normalized.slice(colon + 1).trimStart();
}

function resolveProvider(raw: string): ProviderMeta | null {
  const lower = raw.trim().toLowerCase();
  if (lower in KNOWN_PROVIDERS) return KNOWN_PROVIDERS[lower];
  if (lower.startsWith("opencode-")) return KNOWN_PROVIDERS.opencode;
  return null;
}

function capitalizeWord(value: string): string {
  const clean = value.trim();
  if (!clean) return clean;
  return clean[0].toUpperCase() + clean.slice(1);
}

function stripWorkspacePrefix(text: string): string {
  const colon = text.indexOf(":");
  if (colon <= 0) return text;
  const prefix = text.slice(0, colon);
  if (!WORKSPACE_PREFIX_CHARS.test(prefix)) return text;
  const lower = prefix.toLowerCase();
  if (PRESERVED_PREFIXES.has(lower)) return text;
  // Un prefijo interno de workspace suele llevar dígitos (p. ej. `4pbfdw8w`, `ws1`).
  if (/\d/.test(lower) || isInternalFileExt(lower)) {
    const rest = text.slice(colon + 1).trim();
    if (rest) return rest;
  }
  return text;
}

function stripInternalFileParens(text: string): string {
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const open = text.indexOf("(", cursor);
    if (open === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    const close = text.indexOf(")", open + 1);
    if (close === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    // Con `(` anidados antes del primer `)`, evalúa el par más interno en una sola pasada O(n).
    const innerOpen = text.lastIndexOf("(", close - 1);
    const segmentStart = innerOpen > open ? innerOpen : open;
    const inner = text.slice(segmentStart + 1, close);
    if (isInternalFileExt(inner)) {
      parts.push(text.slice(cursor, segmentStart), " ");
    } else {
      parts.push(text.slice(cursor, close + 1));
    }
    cursor = close + 1;
  }

  return collapseWhitespace(parts.join(""));
}

function cleanFallbackLabel(raw: string): { label: string; noise: boolean } | null {
  let text = stripWorkspacePrefix(raw.trim());
  if (!text) return null;
  if (isNoiseFileLabel(text)) {
    return { label: text, noise: true };
  }
  // Quita paréntesis que solo exponen archivos internos como `(boveda.lock)` o `(active.json)`.
  text = stripInternalFileParens(text);
  // Si trae una ruta interna `<nombre>/<id-o-archivo>`, conserva solo el segmento legible.
  const slashParts = text.split("/").map((p) => p.trim()).filter(Boolean);
  if (slashParts.length > 1) {
    const tail = slashParts[slashParts.length - 1];
    if (isInternalFileExt(tail) || /^[a-z0-9]{6,12}$/i.test(tail)) {
      text = slashParts.slice(0, -1).join(" / ");
    }
  }
  if (isInternalFileExt(text)) {
    text = text.slice(0, text.lastIndexOf("."));
  }
  text = collapseWhitespace(text);
  if (!text) return null;
  return { label: text, noise: false };
}

function classifyReconnectEntry(entry: MigrationReconnectItem): ClassifiedEntry | null {
  const raw = entry.label.trim();
  if (!raw) return null;
  const normalized = collapseWhitespace(raw);
  if (isInternalRuntimeFile(normalized)) return null;
  const normalizedLower = normalized.toLowerCase();

  // 1. Cuenta de Danil y credenciales raíz (`seldon-authority.json: conexiones y credenciales de la raíz`).
  if (
    /^seldon-authority\.json\b/i.test(normalized) ||
    normalizedLower.includes("conexiones y credenciales de la raíz") ||
    normalizedLower.includes("conexiones y credenciales de la raiz") ||
    normalizedLower === "cuenta de danil" ||
    normalizedLower === "danil account" ||
    /^root (?:connections|credentials)\b/i.test(normalized)
  ) {
    return {
      key: "danil",
      order: 0,
      noise: false,
      item: { id: "danil", kind: "danil", label: "Danil" },
    };
  }

  // 2. Cuentas de proveedores de IA en formato crudo (`<ws>: cuenta <provider>/<id|active.json|home|login>`).
  const withoutPrefix = stripLeadingIdPrefix(normalized);
  const lowerWithoutPrefix = withoutPrefix.toLowerCase();
  const accountPrefix = lowerWithoutPrefix.startsWith("cuenta ")
    ? "cuenta "
    : lowerWithoutPrefix.startsWith("account ")
      ? "account "
      : null;
  if (accountPrefix) {
    const remainder = withoutPrefix.slice(accountPrefix.length);
    const slash = remainder.indexOf("/");
    const providerRaw = slash === -1 ? remainder : remainder.slice(0, slash);
    if (IDENT_CHARS.test(providerRaw)) {
      const suffix = slash === -1 ? "" : remainder.slice(slash + 1).trim();
      const known = resolveProvider(providerRaw);
      const noise = suffix.length > 0 && isAiNoiseSuffix(suffix);
      if (known) {
        return {
          key: `ai:${known.provider}`,
          order: known.order,
          noise,
          item: { id: `ai:${known.provider}`, kind: "ai", provider: known.provider, label: known.label },
        };
      }
      const label = capitalizeWord(providerRaw);
      return {
        key: `ai:${label.toLowerCase()}`,
        order: 19,
        noise,
        item: { id: `ai:${label.toLowerCase()}`, kind: "ai", label },
      };
    }
  }

  // 3. Nombres limpios de proveedores de IA (`Claude Code`, `Codex`, `Antigravity`, `OpenCode`...).
  const directProvider = resolveProvider(raw);
  if (directProvider) {
    return {
      key: `ai:${directProvider.provider}`,
      order: directProvider.order,
      noise: false,
      item: {
        id: `ai:${directProvider.provider}`,
        kind: "ai",
        provider: directProvider.provider,
        label: directProvider.label,
      },
    };
  }

  // 4. Control de código, proveedores e integraciones (`<ws>: conexiones (providers|integrations|boveda.json|boveda.lock)`).
  let matchedConnections = false;
  let connectionDetail = "";
  if (lowerWithoutPrefix === "conexiones" || lowerWithoutPrefix === "connections") {
    matchedConnections = true;
  } else if (lowerWithoutPrefix.startsWith("conexiones") || lowerWithoutPrefix.startsWith("connections")) {
    const keywordLen = lowerWithoutPrefix.startsWith("conexiones") ? 10 : 11;
    const rest = withoutPrefix.slice(keywordLen).trimStart();
    if (rest.startsWith("(") && rest.endsWith(")") && rest.length > 2) {
      const inner = rest.slice(1, -1);
      if (!inner.includes(")")) {
        matchedConnections = true;
        connectionDetail = inner.trim();
      }
    }
  }
  if (matchedConnections) {
    const noise = connectionDetail.length > 0 && isConnectionNoiseDetail(connectionDetail);
    return {
      key: "connections",
      order: 20,
      noise,
      item: { id: "connections", kind: "connections", label: "connections" },
    };
  }

  // 5. GitHub o servidores MCP nombrados de forma legible.
  if (normalizedLower === "github") {
    return {
      key: "github",
      order: 25,
      noise: false,
      item: { id: "github", kind: "github", label: "GitHub" },
    };
  }
  if (/^mcp\b/i.test(normalized) || entry.kind === "mcp") {
    const cleaned = cleanFallbackLabel(raw);
    const label = cleaned?.label ?? raw;
    return {
      key: `mcp:${label.toLowerCase()}`,
      order: 30,
      noise: false,
      item: { id: `mcp:${label.toLowerCase()}`, kind: "mcp", label },
    };
  }

  // 6. Respaldo limpio para entradas futuras del motor sin exponer IDs ni archivos internos.
  const cleaned = cleanFallbackLabel(raw);
  if (!cleaned) return null;
  return {
    key: `other:${cleaned.label.toLowerCase()}`,
    order: 40,
    noise: cleaned.noise,
    item: { id: `other:${cleaned.label.toLowerCase()}`, kind: "other", label: cleaned.label },
  };
}

/**
 * Agrupa, deduplica y traduce a categorías legibles la lista cruda `reauth_required` del motor.
 * Nunca expone IDs internos de workspace ni archivos de estado (`boveda.json`, `boveda.lock`,
 * `active.json`, `seldon-authority.json`). El ruido puro (`*.lock`, `active.json`) se ignora
 * cuando existe otra entrada real para esa categoría y sirve solo como respaldo si es la única.
 */
export function groupReconnectItems(items: readonly MigrationReconnectItem[]): GroupedReconnectItem[] {
  const primary = new Map<string, { order: number; item: GroupedReconnectItem }>();
  const noiseOnly = new Map<string, { order: number; item: GroupedReconnectItem }>();

  for (const entry of items) {
    const classified = classifyReconnectEntry(entry);
    if (!classified) continue;
    if (classified.noise) {
      if (!primary.has(classified.key) && !noiseOnly.has(classified.key)) {
        noiseOnly.set(classified.key, { order: classified.order, item: classified.item });
      }
      continue;
    }
    if (!primary.has(classified.key)) {
      primary.set(classified.key, { order: classified.order, item: classified.item });
    }
    noiseOnly.delete(classified.key);
  }

  const combined = new Map(primary);
  for (const [key, value] of noiseOnly) {
    // El ruido suelto sin categoría conocida (`other:*`) solo entra si no hubo ninguna categoría real.
    if (key.startsWith("other:") && primary.size > 0) continue;
    combined.set(key, value);
  }

  return [...combined.values()]
    .sort((a, b) => a.order - b.order || a.item.label.localeCompare(b.item.label))
    .map((entry) => entry.item);
}
