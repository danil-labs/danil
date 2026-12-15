import { formatOrganizationLabel, type OrganizationLabelInput } from "../../../platform-client/src/plan-rules.ts";
import { t } from "../../../ui/src/lib/i18n.ts";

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
