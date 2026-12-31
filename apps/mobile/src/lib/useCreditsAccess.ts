import { useEffect, useState } from "react";
import { useAccountMaybe } from "./account";
import type { CreditsReading } from "./edge";

/**
 * Lo que treasury dice de Danil Credits para la organización activa, mientras `on`. Se vuelve a leer al terminar un
 * turno (`running`) y al cambiar de contexto; `null` mientras no se sepa. Una tarea de otra organización no lo lee.
 */
export function useCreditsAccess(on: boolean, context: string | undefined, running: boolean): CreditsReading | null {
  const plane = useAccountMaybe()?.plane;
  const read = plane?.creditsAccess;
  const scope = `${plane?.scope ?? ""}\n${context ?? ""}`;
  const [held, setHeld] = useState<{ scope: string; reading: CreditsReading | null } | null>(null);
  useEffect(() => {
    if (!on || running || !read) return;
    let alive = true;
    void read(context).then((reading) => { if (alive) setHeld({ scope, reading }); });
    return () => { alive = false; };
  }, [on, running, scope]);
  return on && held?.scope === scope ? held.reading : null;
}
