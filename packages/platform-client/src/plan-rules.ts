/**
 * Reglas puras de visualización de plan y contrato del puente de canales:
 * - `hasBusinessChannels`: identifica la edición comercial Business (Team con `edition = "business"`) y Enterprise para etiquetas y recorrido.
 * - `isPlanUpgradeRequired`: reconoce `403 plan_upgrade_required` del servidor (la autoridad de conexión es el servidor vía el scope `messaging:channels:connect`).
 * Ninguna función aquí decide por adelantado si permitir o bloquear conexiones de canales.
 */
export type PlanEdition = { plan_key: string; edition: string | null };

export const PLAN_UPGRADE_REQUIRED_CODE = "plan_upgrade_required";
export const ORG_SWITCHER_CAPABILITY = "org-switcher";
export const ORG_SWITCHER_OPEN_MESSAGE = "danil/org-switcher:open";

export type HostOrgKind = "personal" | "organization";
export type HostPlanKey = "free" | "pro" | "team" | "enterprise";

export type BridgeOrgContext = {
  orgName?: string;
  orgKind?: HostOrgKind;
  planKey?: HostPlanKey;
  planLabel?: string;
  capabilities?: string[];
};

const HOST_PLAN_KEYS: ReadonlySet<string> = new Set<HostPlanKey>(["free", "pro", "team", "enterprise"]);

export function hasBusinessChannels(access: PlanEdition | null): boolean {
  if (!access) return false;
  return access.plan_key === "enterprise" || (access.plan_key === "team" && access.edition === "business");
}

/** Reconoce `403 plan_upgrade_required` del servidor. */
export function isPlanUpgradeRequired(
  status: number | null | undefined,
  code: string | null | undefined,
): boolean {
  if (!code || code.trim() !== PLAN_UPGRADE_REQUIRED_CODE) return false;
  return status === undefined || status === null || status === 0 || status === 403;
}

const DISPLAY_PLAN_NAMES: Record<string, string> = {
  free: "Free",
  pro: "Pro",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
};

export function planDisplayName(
  plan: string | null | undefined,
  edition?: string | null,
): string | null {
  const normalized = (plan ?? "").trim().toLowerCase();
  if (!normalized) return null;
  // Business es Team con su edición. Sin la edición (`undefined`) no se sabe cuál de los dos es, y no se nombra ninguno.
  if (normalized === "team") return edition === undefined ? null : hasBusinessChannels({ plan_key: "team", edition }) ? DISPLAY_PLAN_NAMES.business : DISPLAY_PLAN_NAMES.team;
  return Object.hasOwn(DISPLAY_PLAN_NAMES, normalized) ? DISPLAY_PLAN_NAMES[normalized] : null;
}

export type OrganizationLabelInput = {
  name?: string | null;
  plan?: string | null;
  edition?: string | null;
  personal?: boolean | null;
  type?: string | null;
};

export type OrganizationLabelTemplates = {
  personal: string;
  personalWithPlan: (plan: string) => string;
  orgWithPlan: (name: string, plan: string) => string;
};

/**
 * Formatea la etiqueta visible de la cuenta personal o de una organización con su plan:
 * «Tu cuenta personal (Free)» frente a «Organización X (Plan)».
 * La marca de personal solo sale de `personal === true` o `type === "personal"`, nunca del plan.
 */
export function formatOrganizationLabel(
  input: OrganizationLabelInput,
  labels: OrganizationLabelTemplates,
): string {
  const isPersonal =
    input.personal === true || (input.type ?? "").trim().toLowerCase() === "personal";
  const plan = planDisplayName(input.plan, input.edition);
  if (isPersonal) {
    return plan ? labels.personalWithPlan(plan) : labels.personal;
  }
  const name = (input.name ?? "").trim();
  if (!name) return "";
  return plan ? labels.orgWithPlan(name, plan) : name;
}

/**
 * Normaliza los campos aditivos del puente `danil:context` / `hostContext` (contrato G4/G5):
 * solo incluye los campos presentes para mantener compatibilidad con hosts y clientes previos.
 */
export function buildBridgeOrgContext(
  input: OrganizationLabelInput & { capabilities?: readonly string[] },
): BridgeOrgContext {
  const out: BridgeOrgContext = {};
  const orgName = (input.name ?? "").trim();
  if (orgName) out.orgName = orgName;
  const rawType = (input.type ?? "").trim().toLowerCase();
  if (input.personal === true || rawType === "personal") {
    out.orgKind = "personal";
  } else if (input.personal === false || rawType.length > 0 || orgName.length > 0) {
    out.orgKind = "organization";
  }
  const normalizedPlan = (input.plan ?? "").trim().toLowerCase();
  if (normalizedPlan === "business") {
    out.planKey = "team";
  } else if (HOST_PLAN_KEYS.has(normalizedPlan)) {
    out.planKey = normalizedPlan as HostPlanKey;
  }
  const planLabel = planDisplayName(input.plan, input.edition);
  if (planLabel) out.planLabel = planLabel;
  if (input.capabilities && input.capabilities.length > 0) {
    out.capabilities = [...input.capabilities];
  }
  return out;
}
