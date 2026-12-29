import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { readCompatStorage, writeCompatStorage } from "../../../../packages/ui/src/lib/legacyCompat.ts";
import { useAccount } from "../lib/account";
import { WEB_BASE } from "../lib/alpha-mode";
import { opensLoginAlone } from "../lib/authGuard";
import { AUTO_LOGIN, SIGNED_OUT } from "../lib/edge-account";
import { EntryScreen } from "../ui/EntryScreen";
import { MobileLoginUnavailable } from "../ui/MobileLoginUnavailable";

/**
 * La entrada en el navegador. Por el borde es la de identity (WorkOS), como la web: vuelve a la
 * raíz de la web, que es una vuelta exacta de identity, y la raíz manda el teléfono aquí. Tras
 * salir a propósito, si identity no contesta o si se acaba de volver de WorkOS sin sesión, no se
 * abre sola: se ofrece entrar (o reintentar).
 */
export default function SignIn() {
  const { session, loginUrl, unavailable, retry } = useAccount();
  const signedOut = readCompatStorage(window.sessionStorage, SIGNED_OUT) === "1";
  // La de antes de abrir esta pantalla: la que anota esta misma no la frena.
  const [before] = useState(() => ({ lastAuto: readCompatStorage(window.sessionStorage, AUTO_LOGIN), now: Date.now() }));
  const enter = () => {
    if (loginUrl) window.location.assign(loginUrl(new URL(WEB_BASE, window.location.origin).href));
  };
  const auto = Boolean(loginUrl) && opensLoginAlone({ ...before, signedOut, hasSession: Boolean(session), unavailable });
  useEffect(() => {
    if (!auto) return;
    writeCompatStorage(window.sessionStorage, AUTO_LOGIN, String(Date.now()));
    enter();
  }, [auto]);
  if (session) return <Redirect href="/" />;
  if (!loginUrl) return <MobileLoginUnavailable />;
  if (auto) return null;
  return <EntryScreen onEnter={enter} onRetry={unavailable ? retry : undefined} />;
}
