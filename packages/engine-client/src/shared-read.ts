/**
 * Una lectura del motor en vuelo, compartida por quien la pide con la misma clave mientras no vuelve.
 * Arranque progresivo (7b.6): el riel, el panel del chat, las menciones y la página del proyecto pedían
 * `list_agents` del mismo proyecto y máquina a la vez. Cada quien recibe su copia: nadie pisa la de otro.
 */
const inFlight = new Map<string, Promise<unknown>>();

export function sharedRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  let shared = inFlight.get(key) as Promise<T> | undefined;
  if (!shared) {
    const started = read();
    shared = started;
    inFlight.set(key, started);
    void started.then(() => inFlight.delete(key), () => inFlight.delete(key));
  }
  return shared.then((value) => (typeof structuredClone === "function" ? structuredClone(value) : value));
}

/** La clave de `list_agents`: proyecto y máquina (sin máquina, la de la ventana). */
export const agentsReadKey = (project: string, machine?: string | null) => `list_agents\u0000${project}\u0000${machine ?? ""}`;
