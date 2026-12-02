/**
 * Lo último que se envió al documento actual del iframe, por clave. `onLoad` y `danil:ready` / `ui/initialize`
 * llegan en cualquier orden por documento: el segundo mensaje idéntico no se reenvía, y el primero de un
 * documento nuevo olvida lo enviado al anterior.
 */
export function createSentTracker() {
  const last = new Map<string, string>();
  let phase: "done" | "load" | "ready" = "done";
  return {
    /** `true` si `payload` difiere de lo último enviado con esa clave (y lo anota). */
    changed(key: string, payload: unknown): boolean {
      const text = JSON.stringify(payload);
      if (last.get(key) === text) return false;
      last.set(key, text);
      return true;
    },
    handshake(step: "load" | "ready") {
      if (phase === "done") last.clear();
      phase = phase === "done" || phase === step ? step : "done";
    },
  };
}
