import { hasOrganizationSelector } from "../../../host/src/channels-upgrade.ts";
import type { PlanAccess } from "../../../platform-client/src/organization-access.ts";
import {
  buildBridgeOrgContext,
  formatOrganizationLabel,
  ORG_SWITCHER_CAPABILITY,
  type BridgeOrgContext,
  type OrganizationLabelInput,
} from "../../../platform-client/src/plan-rules.ts";
import { t } from "../../../ui/src/lib/i18n.ts";
import { sessionRailState } from "./session-groups";

/**
 * Etiqueta visible de organización y plan en cabeceras, menús y selectores:
 * «Tu cuenta personal (Free)» frente a «Organización X (Plan)».
 */
export function organizationDisplayLabel(input: OrganizationLabelInput): string {
  return formatOrganizationLabel(input, {
    personal: t("shell.organization.personal"),
    personalWithPlan: (plan) => t("shell.organization.personal_with_plan", { plan }),
    orgWithPlan: (name, plan) => t("shell.organization.with_plan", { name, plan }),
  });
}

/** Resuelve nombre, tipo y plan de la organización activa combinando riel de sesiones y lectura de billing. */
export function resolveActiveOrganizationInfo(
  workspace: string | null | undefined,
  context: string | null | undefined,
  billing: PlanAccess | null | undefined,
): OrganizationLabelInput | null {
  const groups = sessionRailState()?.groups() ?? [];
  const group =
    (context ? groups.find((g) => g.context_id === context) : undefined) ??
    (workspace ? groups.find((g) => g.available?.some((w) => w.id === workspace)) : undefined);
  if (!group) {
    if (!billing) return null;
    return { plan: billing.plan_key, edition: billing.edition };
  }
  const matchesBilling = billing && billing.organization_id === group.org ? billing : null;
  return {
    name: group.org_name ?? group.org,
    plan: matchesBilling?.plan_key ?? group.plan,
    edition: matchesBilling ? matchesBilling.edition : undefined,
    personal: group.personal,
    type: group.org_type,
  };
}

/** Metadatos aditivos de organización y capacidades que `PluginFrame` envía en `danil:context` / `hostContext`. */
export function resolveActiveBridgeOrgContext(
  workspace: string | null | undefined,
  context: string | null | undefined,
  billing: PlanAccess | null | undefined,
): BridgeOrgContext {
  const info = resolveActiveOrganizationInfo(workspace, context, billing);
  return buildBridgeOrgContext({
    ...(info ?? {}),
    capabilities: hasOrganizationSelector() ? [ORG_SWITCHER_CAPABILITY] : [],
  });
}
