/**
 * Reglas puras de plan para canales y plugins de Danil (decisión 2026-12-15):
 * - `allowsChannels`: Pro, cualquier Team (con o sin edición Business) o Enterprise en `active` o `canceled_pending`.
 * - `hasBusinessChannels`: solo identifica la edición comercial Business (Team con `edition = "business"`) y Enterprise.
 * Sin dato, ambas fallan cerrado (`false`). Solo deciden qué se pinta; la autorización la hacen los servicios y el motor.
 */
export type PlanEdition = { plan_key: string; edition: string | null };
export type PlanChannelAccess = { plan_key: string; state: string };

const CHANNEL_PLANS: ReadonlySet<string> = new Set(["pro", "team", "enterprise"]);
const CHANNEL_STATES: ReadonlySet<string> = new Set(["active", "canceled_pending"]);

export const PLAN_UPGRADE_REQUIRED_CODE = "plan_upgrade_required";

export const DANIL_CHANNEL_PLUGIN_IDS: ReadonlySet<string> = new Set([
  "messaging",
  "campaigns",
  "inventory",
  "connectors",
]);

export function hasBusinessChannels(access: PlanEdition | null): boolean {
  if (!access) return false;
  return access.plan_key === "enterprise" || (access.plan_key === "team" && access.edition === "business");
}

export function allowsChannels(access: PlanChannelAccess | null | undefined): boolean {
  if (!access) return false;
  return CHANNEL_PLANS.has(access.plan_key) && CHANNEL_STATES.has(access.state);
}

export function isDanilChannelPlugin(id: string | null | undefined): boolean {
  if (!id) return false;
  return DANIL_CHANNEL_PLUGIN_IDS.has(id.trim().toLowerCase());
}

/** Reconoce `403 plan_upgrade_required` del servidor y `plan_upgrade_required` del motor. */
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
  if (normalized === "team" && hasBusinessChannels({ plan_key: "team", edition: edition ?? null })) {
    return DISPLAY_PLAN_NAMES.business;
  }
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
