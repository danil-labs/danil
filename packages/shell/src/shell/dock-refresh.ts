import { type Accessor, createMemo } from "solid-js";

/**
 * La clave de relectura de `list_agents` de una carpeta del dock: las altas (`harness:encargados`) la relevan
 * en todas; el reloj de 10 s solo en la carpeta activa. Las demás, bajo demanda o por eventos.
 * Una carpeta inactiva no se suscribe al reloj y, al dejar de ser activa, conserva su última ronda
 * (no vuelve a 0: sería una relectura de más).
 */
export function createRosterRefreshKey(altas: Accessor<number>, rondas: Accessor<number>, isActive: Accessor<boolean>): Accessor<string> {
  let lastRound = 0;
  return createMemo(() => {
    if (isActive()) lastRound = rondas();
    return `${altas()}:${lastRound}`;
  });
}

/** Un tic del reloj de relectura: con la pestaña oculta no cuenta. */
export const nextRound = (rondas: number, doc: Pick<Document, "visibilityState">): number => (doc.visibilityState === "visible" ? rondas + 1 : rondas);
