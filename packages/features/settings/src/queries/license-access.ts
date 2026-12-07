/**
 * Pedir acceso a Danil por correo (`license_required`). Separado del muro
 * (`screens/TerminusLicense.tsx`) para que la sesión y el alta lo usen sin
 * traer el componente, que es perezoso.
 */
import "../../../../ui/src/locales/danilPhrases";
import { accessMailto } from "../../../../ui/src/index";
import { t } from "../../../../ui/src/lib/i18n";
import { openExternal } from "./engine-open";

/** El código con que el plano de control (o el motor) dice que la cuenta no tiene Terminus. */
export const LICENSE_REQUIRED = "license_required";

const accessRequestHref = () => accessMailto(t("danil.license.request_subject"));

/** En la web, el cliente de correo del navegador. */
export const requestAccessInPage = () => window.location.assign(accessRequestHref());

/** En el escritorio, el cliente de correo del sistema. */
export const requestAccessInBrowser = () => void openExternal({ target: accessRequestHref() }).catch(() => {});
