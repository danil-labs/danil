// Higiene de foco y reconexión (E8). Puro: no importa React Native, así lo recorren las pruebas en Node.

/** Activo (nativo) y visible (web `/m/`). Sin `document` (nativo) cuenta como visible. */
export function visibleAndActive(appState: string | null | undefined, visibility: string | null | undefined): boolean {
  return appState === "active" && (visibility == null || visibility === "visible");
}

/** Deja pasar como máximo una vez por ventana; `hit()` también abre la ventana (p. ej. la carga inicial). */
export function cooldown(ms: number, now: () => number = Date.now) {
  let last = Number.NEGATIVE_INFINITY;
  return {
    hit(): boolean {
      const at = now();
      if (at - last < ms) return false;
      last = at;
      return true;
    },
    mark(): void {
      last = now();
    },
  };
}

/** Una sola llamada en vuelo compartida; tras resolverse (o fallar) la siguiente llama de nuevo. */
export function singleflight<T>(call: () => Promise<T>): () => Promise<T> {
  let flying: Promise<T> | null = null;
  return () => {
    if (!flying) {
      const mine: Promise<T> = call().finally(() => {
        if (flying === mine) flying = null;
      });
      flying = mine;
    }
    return flying;
  };
}
