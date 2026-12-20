/**
 * Modelo puro de Configuración › Plugins: partición del catálogo,
 * localización ES/EN, reglas de plan mínimo y validación del manifiesto privado.
 */
import type {
  ConnectorSecretAuthConfig,
  ExtensionCatalogItem,
  ExtensionLocalizedText,
  ExtensionProposal,
} from "../../../../platform-client/src/extensions.ts";
import type { OAuthProviderStatus } from "./connectors.ts";

export type PlatformScopeResolver = (
  workspace: string | null,
  context: string | null,
) => { contextId: string | null; orgId: string | null; workspaceId: string | null };

export type ExtensionFace = "mcp" | "channel" | "ui" | "connections";

export type ExtensionActionErrorKind =
  | "plan_upgrade_required"
  | "organization_admin_required"
  | "extension_not_removable"
  | "extension_manifest_invalid"
  | "carrier_not_allowed"
  | "unavailable"
  | "unknown";

export type PrivateManifestParseResult =
  | { ok: true; manifest: Record<string, unknown>; id: string; version: string }
  | { ok: false; error: "empty" | "invalid_json" | "not_object" | "missing_fields" | "unsupported_runtime" };

const INSTALLED_ATTENTION_STATUSES = new Set([
  "needs_review",
  "needs_reconnect",
  "paused",
  "pending_consent",
]);
const PRIVATE_RUNTIMES = new Set(["remote_mcp", "http_template"]);

export function extensionRequiresSecretConnection(item: ExtensionCatalogItem): boolean {
  if (!item.has_connections_face) return false;
  const auth = item.manifest?.auth ?? [];
  return auth.some((entry) => entry.kind === "secret");
}

const PROVIDER_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * Proveedor OAuth personal (WorkOS Pipes) que declara el manifiesto del plugin: su `auth[]` de
 * `kind: "oauth2"` (o una conexión `oauth_account`). Lo que el front sabe del proveedor sale del
 * manifiesto; si `credentials` lo ofrece lo dice `/v1/credentials/providers`.
 */
export function extensionOAuthProvider(item: ExtensionCatalogItem): string | null {
  for (const entry of item.manifest?.auth ?? []) {
    if (entry.kind === "oauth2" && typeof entry.provider === "string" && PROVIDER_RE.test(entry.provider)) {
      return entry.provider;
    }
  }
  for (const conn of item.manifest?.connections ?? []) {
    if (conn.kind !== "oauth_account" && conn.kind !== "oauth") continue;
    const provider = (conn.providers ?? []).find((p) => typeof p === "string" && PROVIDER_RE.test(p));
    if (provider) return provider;
  }
  return null;
}

export type ExtensionConnectMode = "oauth" | "secret" | null;

/**
 * Cómo se conecta la cuenta del plugin. OAuth si el manifiesto lo declara, salvo que `credentials`
 * no lo ofrezca (`not_offered`/`unavailable`) y el plugin tenga token: entonces el token sellado. Un
 * plugin solo OAuth siempre abre su diálogo, que explica por qué no está disponible.
 */
export function extensionConnectMode(
  item: ExtensionCatalogItem,
  oauthStatus: OAuthProviderStatus | null,
): ExtensionConnectMode {
  const hasSecret = extensionRequiresSecretConnection(item);
  if (extensionOAuthProvider(item) !== null) {
    const offered = oauthStatus?.kind !== "not_offered" && oauthStatus?.kind !== "unavailable";
    if (offered || !hasSecret) return "oauth";
  }
  return hasSecret ? "secret" : null;
}

/** `true` si la extensión declara conexión de canales de mensajería (WhatsApp/Instagram/Web). */
export function extensionHasMessagingChannels(item: ExtensionCatalogItem): boolean {
  const connections = item.manifest?.connections ?? [];
  return connections.some((conn) => conn.kind === "messaging_channel");
}

/** Encuentra una extensión del catálogo a partir de un slug o proveedor (`danil://connect?provider=…`). */
export function findExtensionByIntent(
  items: readonly ExtensionCatalogItem[],
  intent: string,
): ExtensionCatalogItem | null {
  const target = intent.trim().toLowerCase();
  if (!target) return null;
  for (const item of items) {
    if (item.id.toLowerCase() === target || item.slug.toLowerCase() === target) return item;
    if (extensionOAuthProvider(item) === target) return item;
    if (extensionConnectionProvider(item).toLowerCase() === target) return item;
  }
  return null;
}

export function extensionIsLocalStdio(item: ExtensionCatalogItem): boolean {
  const servers = item.manifest?.servers ?? [];
  return servers.some((entry) => entry.runtime === "local_stdio");
}

export function extensionAllowedHosts(item: ExtensionCatalogItem): string[] {
  const hosts = item.manifest?.permissions?.hosts ?? [];
  return hosts.filter((h): h is string => typeof h === "string" && h.trim().length > 0);
}

export function extensionConnectionProvider(item: ExtensionCatalogItem): string {
  const fromManifest = item.manifest?.connections?.[0]?.providers?.[0];
  return typeof fromManifest === "string" && fromManifest.trim() ? fromManifest.trim() : item.slug;
}

export function extensionSecretSlot(item: ExtensionCatalogItem): string {
  const secretAuth = item.manifest?.auth?.find((entry) => entry.kind === "secret");
  const slotName = secretAuth?.slots?.[0]?.name;
  return typeof slotName === "string" && slotName.trim() ? slotName.trim() : "api_key";
}

export function extensionSecretAuthConfig(item: ExtensionCatalogItem): ConnectorSecretAuthConfig {
  const secretAuth = item.manifest?.auth?.find((entry) => entry.kind === "secret");
  const firstSlot = secretAuth?.slots?.[0];
  const slot = typeof firstSlot?.name === "string" && firstSlot.name.trim() ? firstSlot.name.trim() : "api_key";
  const injectAs = firstSlot?.inject?.as;
  const injectName = firstSlot?.inject?.name?.trim();
  if (injectAs === "header" && injectName) {
    return { type: "header", header_name: injectName, slot };
  }
  if (injectAs === "query" && injectName) {
    return { type: "query", param_name: injectName, slot };
  }
  return { type: "bearer", slot };
}

export function localizedExtensionText(
  text: ExtensionLocalizedText | null | undefined,
  lang: string,
): string {
  if (!text) return "";
  if (lang.toLowerCase().startsWith("en") && typeof text.en === "string" && text.en.trim()) {
    return text.en.trim();
  }
  return text.es?.trim() || text.en?.trim() || "";
}

export function isExtensionInInstalledSection(item: ExtensionCatalogItem): boolean {
  return item.installed || (item.status !== null && INSTALLED_ATTENTION_STATUSES.has(item.status));
}

export function partitionExtensions(items: readonly ExtensionCatalogItem[]): {
  installed: ExtensionCatalogItem[];
  available: ExtensionCatalogItem[];
} {
  const installed: ExtensionCatalogItem[] = [];
  const available: ExtensionCatalogItem[] = [];
  for (const item of items) {
    if (isExtensionInInstalledSection(item)) installed.push(item);
    else available.push(item);
  }
  installed.sort((a, b) => {
    if (a.removable !== b.removable) return a.removable ? 1 : -1;
    if (a.status === "needs_review" && b.status !== "needs_review") return -1;
    if (b.status === "needs_review" && a.status !== "needs_review") return 1;
    return a.id.localeCompare(b.id);
  });
  available.sort((a, b) => a.id.localeCompare(b.id));
  return { installed, available };
}

export function pendingExtensionProposals(proposals: readonly ExtensionProposal[]): ExtensionProposal[] {
  return proposals.filter((proposal) => proposal.status === "pending");
}

/**
 * `true` si el plan no alcanza para instalar el plugin. En Free ningún plugin de Danil se instala
 * (solo Pro y superiores, aunque el manifiesto declare `plan_minimum: "free"`); un plugin privado de
 * la organización sigue su `plan_minimum`. El servidor responde `plan_upgrade_required` igual.
 */
export function requiresPlanUpgrade(item: ExtensionCatalogItem, plan: string | null | undefined): boolean {
  if (!item.removable) return false;
  const normalizedPlan = (plan ?? "").trim().toLowerCase();
  if (normalizedPlan !== "free") return false;
  if (item.publisher.tier === "first_party") return true;
  return item.plan_minimum !== "free";
}

export function extensionFaces(item: ExtensionCatalogItem): ExtensionFace[] {
  const faces: ExtensionFace[] = [];
  if (item.tools_count > 0) faces.push("mcp");
  if (item.has_channel_face) faces.push("channel");
  if (item.has_ui_face) faces.push("ui");
  if (item.has_connections_face) faces.push("connections");
  return faces;
}

export function extensionActionErrorKind(error: unknown): ExtensionActionErrorKind {
  if (!error || typeof error !== "object") return "unknown";
  const record = error as { code?: unknown; status?: unknown; detail?: unknown };
  const code =
    typeof record.code === "string"
      ? record.code
      : typeof record.detail === "string"
        ? record.detail
        : null;
  if (code === "plan_upgrade_required") return "plan_upgrade_required";
  if (code === "organization_admin_required") return "organization_admin_required";
  if (code === "extension_not_removable") return "extension_not_removable";
  if (code === "extension_manifest_invalid") return "extension_manifest_invalid";
  if (code === "carrier_not_allowed") return "carrier_not_allowed";
  if (
    code === "unavailable" ||
    code === "route_unavailable" ||
    record.status === 404 ||
    record.status === 501 ||
    record.status === 503
  ) {
    return "unavailable";
  }
  return "unknown";
}

export function parsePrivateExtensionManifestInput(raw: string): PrivateManifestParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "not_object" };
  }
  const manifest = parsed as Record<string, unknown>;
  const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  const display = manifest.display;
  const servers = manifest.servers;
  if (!id || !version || !display || typeof display !== "object" || !Array.isArray(servers) || servers.length === 0) {
    return { ok: false, error: "missing_fields" };
  }
  const hasSupportedRuntime = servers.some(
    (entry) =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as { runtime?: unknown }).runtime === "string" &&
      PRIVATE_RUNTIMES.has((entry as { runtime: string }).runtime),
  );
  if (!hasSupportedRuntime) return { ok: false, error: "unsupported_runtime" };
  return { ok: true, manifest, id, version };
}

/** Resumen de «Disponible en» de una instalación. */
export type ExtensionWorkspaceScopeSummary =
  | { kind: "all" }
  | { kind: "this" }
  | { kind: "some"; count: number; includesActive: boolean };

/**
 * Cómo leer el alcance por workspace (`workspace_ids`, `null` o ausente = todos) desde el workspace
 * activo: todos, solo este o N workspaces (incluya o no el activo).
 */
export function extensionWorkspaceScopeSummary(
  workspaceIds: readonly string[] | null | undefined,
  activeWorkspaceId: string | null,
): ExtensionWorkspaceScopeSummary {
  if (!workspaceIds || workspaceIds.length === 0) return { kind: "all" };
  const includesActive = activeWorkspaceId !== null && workspaceIds.includes(activeWorkspaceId);
  if (workspaceIds.length === 1 && includesActive) return { kind: "this" };
  return { kind: "some", count: workspaceIds.length, includesActive };
}

/**
 * La selección que se guarda: «todos» es `null`; si no, los IDs marcados, ordenados y sin repetir,
 * conservando los que quien administra no ve en su lista (no se pierden al guardar). Una selección
 * vacía no es válida (`null` en `ok`): para quitarlo de todos, se quita el plugin.
 */
export function nextExtensionWorkspaceScope(
  all: boolean,
  checked: readonly string[],
  hiddenKept: readonly string[],
): { ok: true; value: string[] | null } | { ok: false } {
  if (all) return { ok: true, value: null };
  const ids = [...new Set([...checked, ...hiddenKept])].sort();
  return ids.length > 0 ? { ok: true, value: ids } : { ok: false };
}

/**
 * El cuerpo de `install`: una instalación nueva (sin estado o quitada) nace disponible solo en el
 * workspace activo; reactivar o reconectar no manda `workspace_ids` y conserva el alcance que tenía.
 */
export function extensionInstallPayload<P extends { workspace_ids?: string[] | null }>(
  item: Pick<ExtensionCatalogItem, "installed" | "status">,
  payload: P,
  activeWorkspaceId: string | null,
): P {
  const isNew = !item.installed && (item.status === null || item.status === "removed");
  return isNew ? { ...payload, workspace_ids: initialExtensionWorkspaceScope(activeWorkspaceId) } : payload;
}

/** El alcance con que nace una instalación nueva: el workspace activo, o todos si no hay uno. */
export function initialExtensionWorkspaceScope(activeWorkspaceId: string | null): string[] | null {
  return activeWorkspaceId && /^[1-9][0-9]{0,18}$/.test(activeWorkspaceId) ? [activeWorkspaceId] : null;
}

/**
 * Si el plugin tiene alcance por workspace: los de la organización que se pueden quitar. El núcleo
 * no se limita y uno que corre en la máquina de la persona no pasa por el Hub.
 */
export function extensionHasWorkspaceScope(item: ExtensionCatalogItem): boolean {
  return item.removable && item.install_scope !== "personal" && !extensionIsLocalStdio(item);
}
