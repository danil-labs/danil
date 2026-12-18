import { asFailure, type Failure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import { extensionActionErrorKind } from "../model/extensions";

/** La frase de un fallo al instalar, quitar o decidir una propuesta; lo desconocido pasa por `asFailure`. */
export function actionFailure(error: unknown): Failure {
  const kind = extensionActionErrorKind(error);
  if (kind === "plan_upgrade_required") {
    return { what: t("settings.extensions.plan_required_pro"), detail: "plan_upgrade_required" };
  }
  if (kind === "organization_admin_required") {
    return { what: t("settings.extensions.error.admin_required"), detail: kind };
  }
  if (kind === "carrier_not_allowed") {
    return { what: t("settings.extensions.error.carrier_not_allowed"), detail: kind };
  }
  if (kind === "extension_not_removable") {
    return { what: t("settings.extensions.error.not_removable"), detail: kind };
  }
  return asFailure(error);
}
