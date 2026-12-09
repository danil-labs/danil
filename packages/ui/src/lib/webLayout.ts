/**
 * Qué Danil abre el navegador: el de escritorio (`<base>`) o el del teléfono
 * (`<base>m/`, la app de Expo compilada para web). Un teléfono abre el del
 * teléfono y una tablet o una computadora, el normal. Desde el teléfono se
 * puede pedir el de escritorio, pero solo para esa visita (`sessionStorage`):
 * la web de escritorio no tiene enlace de vuelta y, guardada para siempre, la
 * elección dejaba a la PWA del teléfono sin su versión.
 */
import { readCompatStorage } from "./legacyCompat.ts";

export type WebLayout = "desktop" | "mobile";

export const WEB_LAYOUT_KEY = "danil.web.layout";
/** La carpeta de la versión del teléfono bajo la base de la web. */
export const MOBILE_WEB_DIR = "m";

type Browser = { matchMedia(query: string): { matches: boolean }; sessionStorage: { getItem(key: string): string | null } };

/**
 * Pantalla chica y táctil. En vertical, un teléfono mide menos de 600 px de ancho y una tablet
 * (desde 600 dp en Android, 744 px en iPad) no. En horizontal, el alto de un teléfono no pasa de
 * ~480 px y el de una tablet de 7" con la barra del navegador queda arriba de 500 px.
 * No basta el `User-Agent`, que un iPad o un navegador de escritorio pueden fingir.
 * La misma regla está copiada en `apps/desktop/web.html` y `apps/mobile/public/index.html` (scripts sin módulos).
 */
export const PHONE_QUERY = "(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)";

export function chosenWebLayout(browser: Browser): WebLayout {
  let saved: string | null = null;
  try {
    saved = readCompatStorage(browser.sessionStorage, WEB_LAYOUT_KEY);
  } catch {
    // Almacenamiento bloqueado: decide la pantalla.
  }
  if (saved === "desktop" || saved === "mobile") return saved;
  return browser.matchMedia(PHONE_QUERY).matches ? "mobile" : "desktop";
}
