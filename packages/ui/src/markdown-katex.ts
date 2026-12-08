/** KaTeX va en su propio trozo para no pesar en la carga inicial: solo hace falta con una fórmula. */
import katex, { type KatexOptions } from "katex";

/** Sin `trust` no hay `\href`, `\url` ni `\html…`; los topes frenan una fórmula que crece sin fin. */
export const OPCIONES_KATEX = {
  throwOnError: true,
  trust: false,
  strict: "ignore",
  maxSize: 20,
  maxExpand: 1000,
} as const satisfies KatexOptions;

const MAX_KATEX_CACHE = 512;
type EntradaKatex = { ok: true; html: string } | { ok: false; error: string };
const cacheKatex = new Map<string, EntradaKatex>();

function guardarEnCache(clave: string, entrada: EntradaKatex) {
  if (cacheKatex.size >= MAX_KATEX_CACHE) {
    const primera = cacheKatex.keys().next().value;
    if (primera !== undefined) cacheKatex.delete(primera);
  }
  cacheKatex.set(clave, entrada);
}

/** Pinta `tex` dentro de `destino` y devuelve el error de KaTeX, o `null` si se pudo. */
export function pintarFormula(tex: string, bloque: boolean, destino: HTMLElement): string | null {
  const clave = `${bloque ? "1" : "0"}\u0000${tex}`;
  let entrada = cacheKatex.get(clave);
  if (entrada) {
    // LRU: refresca posición al final del Map.
    cacheKatex.delete(clave);
    cacheKatex.set(clave, entrada);
  } else {
    try {
      entrada = { ok: true, html: katex.renderToString(tex, { ...OPCIONES_KATEX, displayMode: bloque }) };
    } catch (e) {
      entrada = { ok: false, error: (e as Error).message };
    }
    guardarEnCache(clave, entrada);
  }
  if (entrada.ok) {
    destino.innerHTML = entrada.html;
    return null;
  }
  destino.textContent = "";
  return entrada.error;
}
