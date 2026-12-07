export type StartupLanguagePacksPlan = "wait" | "idle" | "skip";

/**
 * Decide si el arranque lee `list_language_packs`:
 * - `"wait"`: la lengua elegida no está empotrada; se espera brevemente antes de montar.
 * - `"idle"`: lengua empotrada en Desk (`nativeWindow`); se monta ya y se carga en reposo.
 * - `"skip"`: lengua empotrada en web (`!nativeWindow`); se omite el RPC de arranque
 *   (Ajustes sigue leyendo los paquetes bajo demanda).
 */
export function planStartupLanguagePacks(bundled: boolean, nativeWindow: boolean): StartupLanguagePacksPlan {
  if (!bundled) return "wait";
  return nativeWindow ? "idle" : "skip";
}

/** El lanzador libera las lecturas del motor: un catálogo no puede impedir que se monte. */
export async function mountAfterLanguagePacks(packs: Promise<unknown>, mount: () => void, waitMs = 1000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([packs, new Promise<void>((done) => { timer = setTimeout(done, waitMs); })]);
  } catch {
    // La lengua de respaldo ya está registrada; la lectura tardía sigue por detrás.
  } finally {
    clearTimeout(timer);
  }
  mount();
}
