import { AppState } from "react-native";
import { visibleAndActive } from "./focusGate";

/** Foco actual de la app: nativo (`AppState`) y pestaña visible en `/m/`. */
export function foreground(): boolean {
  return visibleAndActive(AppState.currentState, typeof document === "undefined" ? undefined : document.visibilityState);
}

/** Avisa al volver al frente: `AppState`, y en web `focus` y `visibilitychange`. Devuelve la baja. */
export function onReturn(handler: () => void): () => void {
  const sub = AppState.addEventListener("change", (state) => state === "active" && foreground() && handler());
  if (typeof document === "undefined" || typeof window === "undefined") return () => sub.remove();
  const back = () => foreground() && handler();
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  return () => {
    sub.remove();
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
  };
}
