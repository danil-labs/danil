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
  codex: { provider: "codex", label: "Codex", order: 11 },
  openai: { provider: "codex", label: "Codex", order: 11 },
  antigravity: { provider: "antigravity", label: "Antigravity", order: 12 },
  gemini: { provider: "antigravity", label: "Antigravity", order: 12 },
  opencode: { provider: "opencode", label: "OpenCode", order: 13 },
  zcode: { provider: "zcode", label: "ZCode", order: 14 },
  grok: { provider: "grok", label: "Grok", order: 15 },
};

const AI_NOISE_SUFFIX = /^(?:active\.json|.*\.lock|home|login)$/i;
const CONNECTION_NOISE_DETAIL = /^(?:.*\.lock|active\.json)$/i;
const RAW_WORKSPACE_PREFIX = /^([a-z0-9][a-z0-9_-]{1,15}):\s*(.+)$/i;
const PRESERVED_PREFIXES = new Set(["mcp", "git", "github", "ai", "oauth", "cli"]);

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
  const match = RAW_WORKSPACE_PREFIX.exec(text);
  if (!match) return text;
  const prefix = match[1].toLowerCase();
  if (PRESERVED_PREFIXES.has(prefix)) return text;
  // Un prefijo interno de workspace suele llevar dígitos (p. ej. `4pbfdw8w`, `ws1`).
  if (/\d/.test(prefix) || prefix.endsWith(".json") || prefix.endsWith(".lock")) {
    return match[2].trim();
  }
  return text;
}

function cleanFallbackLabel(raw: string): { label: string; noise: boolean } | null {
  let text = stripWorkspacePrefix(raw.trim());
  if (!text) return null;
  if (/^(?:boveda\.lock|active\.json|[^/\s]+\.lock)$/i.test(text)) {
    return { label: text, noise: true };
  }
  // Quita paréntesis que solo exponen archivos internos como `(boveda.lock)` o `(active.json)`.
  text = text.replace(/\s*\([^)]*\.(?:json|lock)\)\s*/gi, " ").trim();
  // Si trae una ruta interna `<nombre>/<id-o-archivo>`, conserva solo el segmento legible.
  const slashParts = text.split("/").map((p) => p.trim()).filter(Boolean);
  if (slashParts.length > 1) {
    const tail = slashParts[slashParts.length - 1];
    if (/\.(?:json|lock)$/i.test(tail) || /^[a-z0-9]{6,12}$/i.test(tail)) {
      text = slashParts.slice(0, -1).join(" / ");
    }
  }
  text = text.replace(/\.(?:json|lock)$/i, "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return { label: text, noise: false };
}

function classifyReconnectEntry(entry: MigrationReconnectItem): ClassifiedEntry | null {
  const raw = entry.label.trim();
  if (!raw) return null;

  // 1. Cuenta de Danil y credenciales raíz (`seldon-authority.json: conexiones y credenciales de la raíz`).
  if (
    /^seldon-authority\.json\b/i.test(raw) ||
    /conexiones\s+y\s+credenciales\s+de\s+la\s+ra[ií]z/i.test(raw) ||
    /^(?:cuenta\s+de\s+danil|danil\s+account)$/i.test(raw) ||
    /^root\s+(?:connections|credentials)\b/i.test(raw)
  ) {
    return {
      key: "danil",
      order: 0,
      noise: false,
      item: { id: "danil", kind: "danil", label: "Danil" },
    };
  }

  // 2. Cuentas de proveedores de IA en formato crudo (`<ws>: cuenta <provider>/<id|active.json|home|login>`).
  const rawAccount = /^(?:[a-z0-9_-]+:\s*)?(?:cuenta|account)\s+([a-z0-9_-]+)(?:\/(.*))?$/i.exec(raw);
  if (rawAccount) {
    const providerRaw = rawAccount[1].trim();
    const suffix = (rawAccount[2] ?? "").trim();
    const known = resolveProvider(providerRaw);
    const noise = suffix.length > 0 && AI_NOISE_SUFFIX.test(suffix);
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
  const rawConnections = /^(?:[a-z0-9_-]+:\s*)?(?:conexiones|connections)(?:\s*\(([^)]+)\))?$/i.exec(raw);
  if (rawConnections) {
    const detail = (rawConnections[1] ?? "").trim();
    const noise = detail.length > 0 && CONNECTION_NOISE_DETAIL.test(detail);
    return {
      key: "connections",
      order: 20,
      noise,
      item: { id: "connections", kind: "connections", label: "connections" },
    };
  }

  // 5. GitHub o servidores MCP nombrados de forma legible.
  if (/^github$/i.test(raw)) {
    return {
      key: "github",
      order: 25,
      noise: false,
      item: { id: "github", kind: "github", label: "GitHub" },
    };
  }
  if (/^mcp\b/i.test(raw) || entry.kind === "mcp") {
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
