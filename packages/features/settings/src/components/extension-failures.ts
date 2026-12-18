import { asFailure, type Failure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import { extensionActionErrorKind } from "../model/extensions";

/**
 * La frase de un fallo al instalar, quitar o decidir una propuesta. Plan, permiso, portador y núcleo
 * no removible son avisos (sin detalle técnico, ver `isExtensionNotice`); lo desconocido pasa por `asFailure`.
 */
const NOTICES = new WeakSet<Failure>();
const notice = (what: string): Failure => {
  const failure: Failure = { what, detail: "" };
  NOTICES.add(failure);
  return failure;
};

export function actionFailure(error: unknown): Failure {
  const kind = extensionActionErrorKind(error);
  if (kind === "plan_upgrade_required") {
    return notice(t("settings.extensions.plan_required_pro"));
  }
  if (kind === "organization_admin_required") {
    return notice(t("settings.extensions.error.admin_required"));
  }
  if (kind === "carrier_not_allowed") {
    return notice(t("settings.extensions.error.carrier_not_allowed"));
  }
  if (kind === "extension_not_removable") {
    return notice(t("settings.extensions.error.not_removable"));
  }
  return asFailure(error);
}

/** `true` para los avisos de `actionFailure` (plan, permiso, portador, núcleo): se pintan como aviso, no como error. */
export function isExtensionNotice(failure: Failure): boolean {
  return NOTICES.has(failure);
}
