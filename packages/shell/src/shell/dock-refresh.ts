/**
 * La clave de relectura de `list_agents` de una carpeta del dock: las altas (`harness:encargados`) la relevan
 * en todas; el reloj de 10 s solo en la carpeta activa. Las demás, bajo demanda o por eventos.
 */
export const rosterRefreshKey = (altas: number, rondas: number, isActive: boolean): string => `${altas}:${isActive ? rondas : 0}`;

/** Un tic del reloj de relectura: con la pestaña oculta no cuenta. */
export const nextRound = (rondas: number, doc: Pick<Document, "visibilityState">): number => (doc.visibilityState === "visible" ? rondas + 1 : rondas);
