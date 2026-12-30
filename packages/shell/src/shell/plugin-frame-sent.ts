/**
 * Lo último enviado al documento actual del iframe, por clave. `onLoad` y `danil:ready` / `ui/initialize`
 * llegan en cualquier orden por documento: el mensaje idéntico no se reenvía, y un documento nuevo olvida lo
 * enviado al anterior. Solo cuenta como enviado lo que `dispatch` confirma (`false`: el iframe aún no existe).
 */
export function createSentTracker() {
  const last = new Map<string, string>();
  let seenLoad = false;
  let seenReadyBeforeLoad = false;
  return {
    /** Envía `payload` con `dispatch` si difiere de lo último enviado con esa clave; lo anota solo si `dispatch` devuelve `true`. */
    sendIfChanged(key: string, payload: unknown, dispatch: () => boolean): boolean {
      const text = JSON.stringify(payload);
      if (last.get(key) === text) return false;
      if (!dispatch()) return false;
      last.set(key, text);
      return true;
    },
    /** La próxima vez se envía aunque sea igual: quien vuelve a tocar un aviso quiere volver a esa pantalla. */
    forget(key: string) {
      last.delete(key);
    },
    /** El evento `load` del iframe: un `danil:ready` previo era de este mismo documento; si no, es un documento nuevo. */
    onLoad() {
      if (seenReadyBeforeLoad) seenReadyBeforeLoad = false;
      else last.clear();
      seenLoad = true;
    },
    /** `danil:ready` o `ui/initialize`. Antes del `load` del documento no se olvida nada: ese `load` aún no llegó. */
    onReady() {
      if (!seenLoad) seenReadyBeforeLoad = true;
    },
  };
}
