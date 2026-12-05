import { type Component, createComponent, lazy, Suspense } from "solid-js";
import { enchufarPuertosDelAlta, type PuertosDelAlta } from "../../../features/onboarding/src/model/ports";
import { createDanilSession } from "../../../features/settings/src/components/danil-session";
import { requestAccessInBrowser } from "../../../features/settings/src/queries/license-access";
import { platformErrorMessage } from "../../../features/settings/src/components/free-router-consent";
import { activatePlatform, needsPlatform, syncPlatformFreeRouter, withdrawPlatform } from "../../../features/settings/src/queries/free-router-session";

/**
 * Un componente de settings que el alta pinta a pedido. Llega por `import()`:
 * importado estático aquí volvía a la carga inicial aunque settings lo pida perezoso
 * (el muro de licencia, el consentimiento del Free router, el diálogo de conexión).
 */
function onDemand<P extends object>(load: () => Promise<{ default: Component<P> }>): Component<P> {
  const Part = lazy(load);
  return (props: P) => createComponent(Suspense, { fallback: null, get children() { return createComponent(Part, props); } });
}

const TerminusLicense: PuertosDelAlta["TerminusLicense"] = onDemand(() => import("../../../features/settings/src/screens/TerminusLicense").then((m) => ({ default: m.TerminusLicense })));
const Consentir: PuertosDelAlta["Consentir"] = onDemand(() => import("../../../features/settings/src/components/FreeRouterConsentDialog").then((m) => ({ default: m.Consentir })));
const DialogoDeConexion: PuertosDelAlta["DialogoDeConexion"] = onDemand(() => import("../../../features/settings/src/components/LoginDialog").then((m) => ({ default: m.DialogoDeConexion })));

/** Lo de settings que usa el alta: es de settings y el shell lo enchufa (R3). */
export function enchufarAlta() {
  enchufarPuertosDelAlta({
    createDanilSession,
    requestAccessInBrowser,
    TerminusLicense,
    Consentir,
    DialogoDeConexion,
    activatePlatformFreeRouter: activatePlatform,
    withdrawPlatformFreeRouter: withdrawPlatform,
    syncPlatformFreeRouter,
    needsPlatformFreeRouter: needsPlatform,
    platformFreeRouterError: platformErrorMessage,
  });
}
