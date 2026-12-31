import { CREDITS_RECHECK_MS, isCreditsBlocked } from "@danil/tasks";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useAccountMaybe } from "./account";
import type { CreditsReading } from "./edge";

/**
 * Lo que treasury dice de Danil Credits para la organización activa, mientras `on`. Se vuelve a leer al terminar un
 * turno (`running`), al cambiar de contexto y, con el aviso a la vista, al volver a la app y cada 30 s; `null` mientras no se sepa. Una tarea de otra organización no lo lee.
 */
export function useCreditsAccess(on: boolean, context: string | undefined, running: boolean): CreditsReading | null {
  const plane = useAccountMaybe()?.plane;
  const read = plane?.creditsAccess;
  const scope = `${plane?.scope ?? ""}\n${context ?? ""}`;
  const [held, setHeld] = useState<{ scope: string; reading: CreditsReading | null } | null>(null);
  // Un fallo pasajero no borra lo que treasury dijo de esta misma organización.
  const keep = (reading: CreditsReading | null) => setHeld((prev) => (!reading && prev?.scope === scope ? prev : { scope, reading }));
  // Un turno gasta: la primera lectura al terminar no sale de lo guardado.
  const spent = useRef(false);
  useEffect(() => {
    if (running) spent.current = true;
    if (!on || running || !read) return;
    let alive = true;
    void read(context, spent.current).then((reading) => { if (alive) keep(reading); });
    spent.current = false;
    return () => { alive = false; };
  }, [on, running, scope, read]);
  const reading = on && held?.scope === scope ? held.reading : null;
  const blocked = isCreditsBlocked(reading);
  useEffect(() => {
    if (!blocked || running || !read) return;
    let alive = true, asking = false;
    const recheck = () => {
      if (asking || AppState.currentState !== "active") return;
      asking = true;
      void read(context, true).then((next) => { asking = false; if (alive) keep(next); });
    };
    const timer = setInterval(recheck, CREDITS_RECHECK_MS);
    const activity = AppState.addEventListener("change", (state) => { if (state === "active") recheck(); });
    return () => { alive = false; clearInterval(timer); activity.remove(); };
  }, [blocked, running, scope, read]);
  return reading;
}
