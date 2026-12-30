import { billingHref, reactivateHref } from "../../../../platform-client/src/billing-route.ts";
import type { GrupoDelRiel } from "./sessions-port.ts";

export { billingHref, reactivateHref };

export type AccountPlanGroup = Pick<
  GrupoDelRiel,
  | "context_id"
  | "org"
  | "org_name"
  | "plan"
  | "role"
  | "personal"
  | "org_type"
  | "status"
  | "email"
  | "family"
  | "added"
  | "available"
>;

export type AccountOrganization = {
  id: string;
  name?: string | null;
  plan?: string | null;
  role?: string | null;
  type?: string | null;
  status?: string | null;
};

type AccountCatalogOrganization = {
  context_id: string | null;
  org: string | null;
  org_name?: string | null;
  plan: string | null;
  role?: string | null;
  personal?: boolean;
  status?: string | null;
};

type AccountWebGroup = {
  context?: string;
  org: string;
  name?: string | null;
  plan?: string | null;
  role?: string | null;
  personal?: boolean;
  status?: string | null;
};

export type AccountPlanTarget = {
  org: string;
  orgName: string | null;
  plan: string | null;
  role: string | null;
  /** Solo de la marca explícita (`personal` o `type`), nunca del plan; `null` si no viene. */
  personal: boolean | null;
  /** Estado de la organización/suscripción si lo publica identity/organizations. */
  status?: string | null;
};

export type ResolveAccountPlanInput = {
  workspace: string | null;
  context?: string | null;
  groups?: readonly AccountPlanGroup[] | null;
  webGroup?: AccountWebGroup | null;
  organizations?: readonly AccountOrganization[] | null;
  activeOrganizationId?: string | null;
  catalogOrganizations?: readonly AccountCatalogOrganization[] | null;
};

export type ResolveAccountPlanStateInput = ResolveAccountPlanInput & {
  signedIn: boolean;
  nativeWindow?: boolean;
  webOrigin?: string;
};

export type AccountPlanState =
  | { kind: "hidden" }
  | { kind: "manage"; org: string; orgName: string | null; plan: string; personal: boolean; href: string }
  | {
      kind: "activate";
      org: string | null;
      orgName: string | null;
      reason: "free" | "inactive";
      cta: "activate_plan" | "view_plans";
      personal: boolean;
      href: string;
    };

/** `personal` explícito manda; si no, `type === "personal"`; sin ninguno, no se sabe. Free o Pro no lo deciden. */
function personalOf(
  ...marks: ({ personal?: boolean | null; type?: string | null } | null | undefined)[]
): boolean | null {
  for (const mark of marks) if (typeof mark?.personal === "boolean") return mark.personal;
  for (const mark of marks) {
    const type = typeof mark?.type === "string" ? mark.type.trim().toLowerCase() : "";
    if (type) return type === "personal";
  }
  return null;
}

const ADMIN_ROLES = new Set(["owner", "admin"]);
const INACTIVE_PLANS = new Set([
  "", "none", "inactive", "canceled", "cancelled", "past_due", "unpaid", "expired", "incomplete", "incomplete_expired",
]);
const INACTIVE_STATUSES = new Set([
  "blocked", "terminated", "suspended", "inactive", "canceled", "cancelled", "past_due",
]);
const PLAN_LABEL_KEYS: Record<string, string> = {
  free: "settings.account.plan_free",
  pro: "settings.account.plan_pro",
  team: "settings.account.plan_team",
  business: "settings.account.plan_business",
  enterprise: "settings.account.plan_enterprise",
};

/** Solo `owner` y `admin` pueden ver y administrar el plan de la organización. */
export function isPlanAdminRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return ADMIN_ROLES.has(role.trim().toLowerCase());
}

/** Estado de suscripción u organización inactiva/suspendida/cancelada. */
export function isInactiveOrganizationStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return INACTIVE_STATUSES.has(status.trim().toLowerCase());
}

/** Clave de plan vacía o explícitamente inactiva/cancelada. */
export function isInactivePlanKey(plan: string | null | undefined): boolean {
  const normalized = (plan ?? "").trim().toLowerCase();
  return INACTIVE_PLANS.has(normalized);
}

/** Plan de pago confirmado y activo (excluye Free y cualquier plan o estado inactivo). */
function isActivePaidPlan(
  plan: string | null | undefined,
  status?: string | null,
): boolean {
  if (isInactiveOrganizationStatus(status)) return false;
  const normalized = (plan ?? "").trim().toLowerCase();
  if (!normalized || normalized === "free" || INACTIVE_PLANS.has(normalized)) return false;
  return true;
}

/**
 * Resuelve el grupo de sesión correspondiente al workspace/contexto elegido en
 * Configuración. Cuando hay varias organizaciones y ninguna coincide, devuelve
 * `null` para no mostrar datos de otra organización por error.
 */
export function resolveAccountGroup(
  groups: readonly AccountPlanGroup[] | null | undefined,
  selection: { workspace: string | null; context?: string | null },
): AccountPlanGroup | null {
  if (!groups || groups.length === 0) return null;
  if (selection.context) {
    const byContext = groups.find((group) => group.context_id === selection.context);
    if (byContext) return byContext;
  }
  if (selection.workspace) {
    const byWorkspace = groups.find(
      (group) =>
        group.added?.has(selection.workspace!) ||
        group.available?.some((row) => row.id === selection.workspace),
    );
    if (byWorkspace) return byWorkspace;
  }
  return groups.length === 1 ? groups[0] : null;
}

function buildTarget(fields: {
  org: string;
  orgName: string | null;
  plan: string | null;
  role: string | null;
  personal: boolean | null;
  status: string | null;
}): AccountPlanTarget {
  return {
    org: fields.org,
    orgName: fields.orgName,
    plan: fields.plan,
    role: fields.role,
    personal: fields.personal,
    ...(fields.status ? { status: fields.status } : {}),
  };
}

/**
 * Resuelve organización, plan, rol y estado para el workspace/contexto activo,
 * unificando el riel de sesiones (Desk y Web), `groupAccount` (Web),
 * `organizations` (Desk/Web) y `webRailCatalog` (Web).
 */
export function resolveAccountPlan(input: ResolveAccountPlanInput): AccountPlanTarget | null {
  const findOrg = (orgId: string) =>
    input.organizations?.find((item) => item.id === orgId) ?? null;
  const findCatalogOrg = (orgId: string | null, contextId: string | null) => {
    const list = input.catalogOrganizations;
    if (!list?.length) return null;
    if (contextId) {
      const byContext = list.find((item) => item.context_id === contextId);
      if (byContext) return byContext;
    }
    if (orgId) {
      return list.find((item) => item.org === orgId) ?? null;
    }
    return null;
  };

  const group = resolveAccountGroup(input.groups, {
    workspace: input.workspace,
    context: input.context ?? null,
  });
  if (group) {
    const orgInfo = findOrg(group.org);
    const catInfo = findCatalogOrg(group.org, group.context_id);
    return buildTarget({
      org: group.org,
      orgName: group.org_name ?? orgInfo?.name ?? catInfo?.org_name ?? null,
      plan: group.plan ?? orgInfo?.plan ?? catInfo?.plan ?? null,
      role: group.role ?? orgInfo?.role ?? catInfo?.role ?? null,
      personal: personalOf({ personal: group.personal, type: group.org_type }, orgInfo, catInfo),
      status: group.status ?? orgInfo?.status ?? catInfo?.status ?? null,
    });
  }

  if (
    input.webGroup &&
    (!input.context || !input.webGroup.context || input.webGroup.context === input.context)
  ) {
    const orgInfo = findOrg(input.webGroup.org);
    const catInfo = findCatalogOrg(input.webGroup.org, input.webGroup.context ?? null);
    return buildTarget({
      org: input.webGroup.org,
      orgName: input.webGroup.name ?? orgInfo?.name ?? catInfo?.org_name ?? null,
      plan: input.webGroup.plan ?? orgInfo?.plan ?? catInfo?.plan ?? null,
      role: input.webGroup.role ?? orgInfo?.role ?? catInfo?.role ?? null,
      personal: personalOf(input.webGroup, orgInfo, catInfo),
      status: input.webGroup.status ?? orgInfo?.status ?? catInfo?.status ?? null,
    });
  }

  if (input.organizations?.length) {
    const orgInfo = input.activeOrganizationId
      ? findOrg(input.activeOrganizationId)
      : input.organizations.length === 1
        ? input.organizations[0]
        : null;
    if (orgInfo) {
      const catInfo = findCatalogOrg(orgInfo.id, input.context ?? null);
      return buildTarget({
        org: orgInfo.id,
        orgName: orgInfo.name ?? catInfo?.org_name ?? null,
        plan: orgInfo.plan ?? catInfo?.plan ?? null,
        role: orgInfo.role ?? catInfo?.role ?? null,
        personal: personalOf(orgInfo, catInfo),
        status: orgInfo.status ?? catInfo?.status ?? null,
      });
    }
  }

  if (input.catalogOrganizations?.length) {
    const withOrg = input.catalogOrganizations.filter(
      (item): item is AccountCatalogOrganization & { org: string } => Boolean(item.org),
    );
    const catInfo =
      (input.context ? withOrg.find((item) => item.context_id === input.context) : undefined) ??
      (withOrg.length === 1 ? withOrg[0] : undefined);
    if (catInfo) {
      const orgInfo = findOrg(catInfo.org);
      return buildTarget({
        org: catInfo.org,
        orgName: catInfo.org_name ?? orgInfo?.name ?? null,
        plan: catInfo.plan ?? orgInfo?.plan ?? null,
        role: catInfo.role ?? orgInfo?.role ?? null,
        personal: personalOf(catInfo, orgInfo),
        status: catInfo.status ?? orgInfo?.status ?? null,
      });
    }
  }

  return null;
}

/**
 * Resuelve el estado visual completo del bloque Plan en Configuración → Cuenta:
 * - `hidden`: sin sesión iniciada, miembro confirmado sin rol admin, o plan pagado sin rol admin confirmado.
 * - `manage`: plan pagado activo y rol `owner`/`admin`.
 * - `activate`: sin suscripción de pago activa (Free, organización inactiva/cancelada o sesión sin organizaciones).
 */
export function resolveAccountPlanState(input: ResolveAccountPlanStateInput): AccountPlanState {
  if (!input.signedIn) return { kind: "hidden" };

  const target = resolveAccountPlan(input);

  // Nunca exponer controles de cobro a miembros confirmados sin rol admin.
  if (target?.role && target.role.trim() && !isPlanAdminRole(target.role)) {
    return { kind: "hidden" };
  }
  if (
    !target &&
    input.groups?.length &&
    input.groups.every((g) => Boolean(g.role?.trim()) && !isPlanAdminRole(g.role))
  ) {
    return { kind: "hidden" };
  }

  const nativeWindow = Boolean(input.nativeWindow);
  const webOrigin = input.webOrigin || "https://app.danil.ai";

  if (target && isActivePaidPlan(target.plan, target.status)) {
    if (!isPlanAdminRole(target.role)) return { kind: "hidden" };
    return {
      kind: "manage",
      org: target.org,
      orgName: target.orgName,
      plan: target.plan!,
      personal: target.personal === true,
      href: nativeWindow ? deskBillingUrl(target.org, webOrigin) : billingHref(),
    };
  }

  // Con múltiples grupos donde alguno es pagado y no se pudo identificar el activo, no afirmar «sin plan».
  if (!target && input.groups?.some((g) => isActivePaidPlan(g.plan, g.status))) {
    return { kind: "hidden" };
  }

  const isFree = Boolean(
    target &&
      (target.plan ?? "").trim().toLowerCase() === "free" &&
      !isInactiveOrganizationStatus(target.status),
  );
  const hasInactiveOrg = Boolean(target?.org && !isFree);
  const cta: "activate_plan" | "view_plans" = hasInactiveOrg ? "activate_plan" : "view_plans";
  const href = hasInactiveOrg
    ? nativeWindow
      ? reactivateHref(target!.org, undefined, webOrigin)
      : reactivateHref(target!.org)
    : nativeWindow
      ? deskPlansUrl(webOrigin, target?.org)
      : billingHref();

  return {
    kind: "activate",
    org: target?.org ?? null,
    orgName: target?.orgName ?? null,
    reason: isFree ? "free" : "inactive",
    cta,
    personal: target?.personal === true,
    href,
  };
}

/** URL de billing en la web que abre Desk para la organización seleccionada. */
export function deskBillingUrl(org: string, origin = "https://app.danil.ai"): string {
  const url = new URL("/billing", origin);
  url.search = new URLSearchParams({ org, return: "desk" }).toString();
  return url.href;
}

/** Los planes en la web que abre Desk sin plan pagado, de la organización que se está viendo: el navegador puede tener otra cuenta. */
export function deskPlansUrl(origin = "https://app.danil.ai", org?: string | null): string {
  return org ? deskBillingUrl(org, origin) : new URL("/billing?return=desk", origin).href;
}

/** Clave de traducción para el nombre del plan activo; `null` si es personalizado o si es Team y no se sabe la edición. */
export function planLabelKey(plan: string | null | undefined, edition?: string | null): string | null {
  if (!plan) return null;
  const normalized = plan.trim().toLowerCase();
  if (normalized === "team") return edition === undefined ? null : PLAN_LABEL_KEYS[edition === "business" ? "business" : "team"];
  return Object.hasOwn(PLAN_LABEL_KEYS, normalized) ? PLAN_LABEL_KEYS[normalized] : null;
}
