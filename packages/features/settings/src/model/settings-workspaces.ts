import { isInactiveOrganizationStatus, isInactivePlanKey } from "./account-plan.ts";
import type { GrupoDelRiel } from "./sessions-port.ts";
import type { SettingsEntryId } from "./settings-entries.ts";

export type SettingsGovernedSection =
  | "context_sources"
  | "mcp_servers"
  | "skills"
  | "agents"
  | "models";

export type EngineWorkspaceLike = {
  id: string;
  name: string;
  logo?: string | null;
};

export type SettingsFallbackAccount = {
  context?: string | null;
  org?: string | null;
  orgName?: string | null;
  plan?: string | null;
  status?: string | null;
  email?: string | null;
  name?: string | null;
  personal?: boolean | null;
};

export type SettingsWorkspaceOption = {
  key: string;
  id: string;
  name: string;
  logo: string | null;
  context: string | null;
  org: string | null;
  orgName: string | null;
  plan: string | null;
  status?: string | null;
  email: string | null;
  isOrg: boolean;
  active: boolean;
  /** `true` cuando la cuenta iniciada tiene 0 workspaces y solo se muestra la tarjeta estática de contexto. */
  isContextOnly?: boolean;
};

export type ResolveSettingsWorkspacesInput = {
  activeId: string | null;
  activeContext: string | null;
  engineWorkspaces: readonly EngineWorkspaceLike[];
  groups: readonly GrupoDelRiel[] | null | undefined;
  /** Información de organización o cuenta iniciada cuando no existen workspaces que listar. */
  fallbackAccount?: SettingsFallbackAccount | null;
};

export type WorkspaceMetadataLabels = {
  personal: string;
  planFree: string;
  planBusiness: string;
  planInactive: string;
};

export type ScopeBadge = {
  kind: "policy" | "org" | "workspace" | "machine";
  tone: "info" | "neutral";
  label: string;
};

export type ScopeBadgeLabels = {
  orgPolicy: string;
  organization: string;
  workspace: string;
  machine?: string;
};

const WORKSPACE_SCOPED_ENTRIES: ReadonlySet<SettingsEntryId> = new Set([
  "general",
  "appearance",
  "ai-accounts",
  "source-control",
  "agents-skills",
  "connections",
]);

/** Una organización distinta de la cuenta personal Free. */
const isOrgGroup = (group: { org?: string | null; plan?: string | null; personal?: boolean | null }) =>
  Boolean(group.org && (group.plan ?? "").trim().toLowerCase() !== "free" && group.personal !== true);

function resolveContextOnlyCard(
  groups: readonly GrupoDelRiel[] | null | undefined,
  activeContext: string | null,
  fallback: SettingsFallbackAccount | null | undefined,
): SettingsWorkspaceOption | null {
  const matchedGroup =
    (activeContext ? groups?.find((g) => g.context_id === activeContext) : undefined) ??
    groups?.[0] ??
    null;

  const sameOrgFallback =
    fallback && (!matchedGroup || !fallback.org || fallback.org === matchedGroup.org)
      ? fallback
      : null;

  const context = matchedGroup?.context_id ?? fallback?.context ?? null;
  const org = matchedGroup?.org || sameOrgFallback?.org || null;
  const orgName = matchedGroup?.org_name?.trim() || sameOrgFallback?.orgName?.trim() || null;
  const plan = matchedGroup?.plan ?? sameOrgFallback?.plan ?? null;
  const status = matchedGroup?.status ?? sameOrgFallback?.status ?? null;
  const email = matchedGroup?.email?.trim() || sameOrgFallback?.email?.trim() || fallback?.email?.trim() || null;
  const accountName = fallback?.name?.trim() || null;
  const personal =
    typeof matchedGroup?.personal === "boolean"
      ? matchedGroup.personal
      : matchedGroup?.org_type
        ? matchedGroup.org_type.trim().toLowerCase() === "personal"
        : (sameOrgFallback?.personal ?? null);

  if (!matchedGroup && !org && !orgName && !accountName && !email && !plan) {
    return null;
  }

  const isOrg = isOrgGroup({ org, plan, personal });
  const primaryName = isOrg
    ? orgName || accountName || email || org
    : accountName || orgName || email || org;

  if (!primaryName) return null;

  return {
    key: JSON.stringify(["context", context, org, email]),
    id: org ?? context ?? email ?? "account",
    name: primaryName,
    logo: null,
    context,
    org,
    orgName,
    plan,
    ...(status ? { status } : {}),
    email,
    isOrg,
    active: true,
    isContextOnly: true,
  };
}

/**
 * Resuelve los workspaces disponibles para el selector de Configuración a partir
 * de una sola fuente de sesión (`groups`), usando `engineWorkspaces` únicamente
 * como mapa de nombre/logo por `id`. Cuando la cuenta iniciada aún no tiene
 * workspaces, devuelve una tarjeta estática de contexto (`isContextOnly: true`).
 */
export function resolveSettingsWorkspaces(
  input: ResolveSettingsWorkspacesInput,
): {
  options: SettingsWorkspaceOption[];
  active: SettingsWorkspaceOption | null;
} {
  const { activeId, activeContext, engineWorkspaces, groups, fallbackAccount } = input;
  const byId = new Map<string, EngineWorkspaceLike>();
  for (const w of engineWorkspaces) byId.set(w.id, w);

  const options: SettingsWorkspaceOption[] = [];
  const seen = new Set<string>();
  let matchedActive = false;

  if (groups && groups.length > 0) {
    for (const group of groups) {
      const available = group.available ?? [];
      const added = group.added;
      const rows = added
        ? available.filter(
            (w) =>
              added.has(w.id) ||
              (w.id === activeId && (!activeContext || activeContext === group.context_id)),
          )
        : available;
      for (const row of rows) {
        const key = JSON.stringify([group.context_id, row.id]);
        if (seen.has(key)) continue;
        seen.add(key);
        const engine = byId.get(row.id);
        const isActive =
          activeId !== null &&
          row.id === activeId &&
          (activeContext ? group.context_id === activeContext : !matchedActive);
        if (isActive) matchedActive = true;
        options.push({
          key,
          id: row.id,
          name: row.name?.trim() || engine?.name || row.id,
          logo: row.logo ?? engine?.logo ?? null,
          context: group.context_id,
          org: group.org || null,
          orgName: group.org_name ?? null,
          plan: group.plan ?? null,
          ...(group.status ? { status: group.status } : {}),
          email: group.email ?? null,
          isOrg: isOrgGroup(group),
          active: isActive,
        });
      }
    }

    if (!matchedActive && activeId !== null) {
      const existing = options.find((o) => o.id === activeId && (!activeContext || o.context === activeContext));
      const activeGroup = activeContext ? groups.find((g) => g.context_id === activeContext) ?? null : null;
      if (existing) {
        existing.active = true;
        matchedActive = true;
      } else if (activeGroup && !options.some((o) => o.id === activeId) && options.length > 0) {
        // Un workspace recién creado que su catálogo aún no lista: permanece en su contexto,
        // nunca como el primero de otro (por ejemplo la cuenta personal Free).
        const engine = byId.get(activeId);
        matchedActive = true;
        options.unshift({
          key: JSON.stringify([activeGroup.context_id, activeId]),
          id: activeId,
          name: engine?.name || activeGroup.org_name || activeId,
          logo: engine?.logo ?? null,
          context: activeGroup.context_id,
          org: activeGroup.org || null,
          orgName: activeGroup.org_name ?? null,
          plan: activeGroup.plan ?? null,
          ...(activeGroup.status ? { status: activeGroup.status } : {}),
          email: activeGroup.email ?? null,
          isOrg: isOrgGroup(activeGroup),
          active: true,
        });
      }
    }
  }

  if (options.length === 0) {
    return {
      options,
      active: resolveContextOnlyCard(groups, activeContext, fallbackAccount),
    };
  }

  // Con un contexto activo conocido, nunca se presenta como activo el primero de otro contexto.
  const knownContext = !!activeContext && !!groups?.some((g) => g.context_id === activeContext);
  const active =
    options.find((o) => o.active) ??
    (activeContext ? options.find((o) => o.context === activeContext) : undefined) ??
    (knownContext ? null : options[0] ?? null);
  return { options, active };
}

function formatPlan(plan: string | null, labels: WorkspaceMetadataLabels): string | null {
  if (!plan) return null;
  const normalized = plan.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "free") return labels.planFree;
  if (normalized === "business") return labels.planBusiness;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

/**
 * Texto secundario discreto en el selector (organización/plan, Personal · Free o Sin plan activo).
 */
export function workspaceMetadataLabel(
  option: Pick<SettingsWorkspaceOption, "isOrg" | "orgName" | "plan" | "status" | "email" | "isContextOnly">,
  labels: WorkspaceMetadataLabels,
): string {
  const inactive =
    isInactiveOrganizationStatus(option.status) ||
    (option.plan != null && isInactivePlanKey(option.plan)) ||
    (option.isContextOnly === true && !(option.plan ?? "").trim());
  const plan = inactive ? labels.planInactive : formatPlan(option.plan, labels);

  if (option.isOrg) {
    const parts = [option.orgName, plan].filter((part): part is string => Boolean(part));
    if (parts.length > 0) return parts.join(" · ");
    return option.email ?? "";
  }

  if (!inactive && (option.plan ?? "").trim().toLowerCase() === "free") {
    return [labels.personal, plan].filter(Boolean).join(" · ");
  }

  if (option.orgName) {
    return [option.orgName, plan].filter(Boolean).join(" · ");
  }

  if (plan) return plan;
  if (option.email) return option.email;
  return "";
}

/**
 * Sección gobernada por Radiant correspondiente a la entrada/pestaña actual, si aplica.
 */
export function governedSectionFor(
  entryId: SettingsEntryId,
  tabId: string,
): SettingsGovernedSection | null {
  if (entryId === "ai-accounts") return "models";
  if (entryId === "agents-skills") return tabId === "skills" ? "skills" : "agents";
  if (entryId === "connections" && tabId === "operation") return "mcp_servers";
  return null;
}

/**
 * Badge discreto de alcance para el encabezado de la sección activa de Configuración.
 */
export function settingsScopeBadge(input: {
  entryId: SettingsEntryId;
  workspace: Pick<SettingsWorkspaceOption, "isOrg" | "isContextOnly"> | null;
  governed: boolean;
  labels: ScopeBadgeLabels;
}): ScopeBadge | null {
  const { entryId, workspace, governed, labels } = input;
  if (governed) {
    return { kind: "policy", tone: "info", label: labels.orgPolicy };
  }
  if (entryId === "computer-use" && labels.machine) {
    return { kind: "machine", tone: "neutral", label: labels.machine };
  }
  if (entryId === "extensions" && workspace?.isOrg) {
    return { kind: "org", tone: "neutral", label: labels.organization };
  }
  if (workspace && !workspace.isContextOnly && WORKSPACE_SCOPED_ENTRIES.has(entryId)) {
    return { kind: "workspace", tone: "neutral", label: labels.workspace };
  }
  return null;
}
