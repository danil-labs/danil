/**
 * Manifest, service worker y cabeceras de caché del teléfono (`<base>m/`).
 * Las etiquetas del `<head>`, los íconos y `sw.js` están en `apps/mobile/public/`.
 * El service worker solo muestra avisos push: sin `fetch` ni caché, así que
 * `index.html`, el manifest y `sw.js` se revalidan; lo que lleva hash, largo.
 *
 * `scope` es `/`: el inicio de sesión de Danil vive en `/` y, fuera del scope,
 * iOS lo abre en una vista de Safari aparte. `id` y `start_url` NO se cambian
 * (obliga a reinstalar); el `id` no es `/`, que es el de la app de Danil.
 */

import { LEGACY_NAME } from "../../../packages/ui/src/lib/legacyCompat.ts";

export const PHONE_DIR = "m";
const SIGN_IN_TOKEN = '"__DANIL_SIGN_IN__"';
const LEGACY_SIGN_IN_TOKEN = `"__${LEGACY_NAME.toUpperCase()}_SIGN_IN__"`;

/** Íconos copiados de `apps/mobile/public/icons/`, rutas relativas a `<base>m/`. */
export const PHONE_ICONS = [
  { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
];

/** El manifest del teléfono para la base de la web (`/terminus/` por omisión). */
export function phoneManifest(base) {
  const phone = `${base}${PHONE_DIR}/`;
  return {
    id: phone,
    name: "Danil",
    short_name: "Danil",
    description: "Tus tareas de Danil desde el teléfono.",
    lang: "es",
    dir: "ltr",
    start_url: phone,
    scope: "/",
    display: "standalone",
    orientation: "natural",
    // `surface` de los temas de `packages/ui`: el de la barra de arriba de la app.
    theme_color: "#ffffff",
    background_color: "#ffffff",
    icons: PHONE_ICONS.map((icon) => ({ ...icon, src: `${phone}${icon.src}` })),
  };
}

/**
 * Reglas de `_headers` para el teléfono (y los bundles de la web de escritorio).
 * Cloudflare suma las cabeceras de todas las reglas que coinciden; la de
 * `<base>*` (CSP) la escribe `vite.config.ts`.
 */
export function phoneHeaders(base) {
  const phone = `${base}${PHONE_DIR}/`;
  const fresh = "  Cache-Control: no-cache";
  const forever = "  Cache-Control: public, max-age=31536000, immutable";
  return [
    phone,
    fresh,
    `${phone}index.html`,
    fresh,
    `${phone}sw.js`,
    fresh,
    `${phone}manifest.webmanifest`,
    "  Content-Type: application/manifest+json",
    fresh,
    `${phone}_expo/static/*`,
    forever,
    `${base}assets/*`,
    forever,
    "",
  ];
}

/** `sw.js` con la entrada de este build: el aviso de inicio de sesión vuelve al teléfono. */
export function phoneWorker(source, login, base) {
  const token = source.includes(SIGN_IN_TOKEN)
    ? SIGN_IN_TOKEN
    : source.includes(LEGACY_SIGN_IN_TOKEN)
      ? LEGACY_SIGN_IN_TOKEN
      : null;
  if (!token) throw new Error("sw.js sin __DANIL_SIGN_IN__");
  const url = new URL(login, "https://danil.invalid");
  if (url.origin !== "https://danil.invalid") throw new Error(`la entrada ${login} no es del mismo origen`);
  url.searchParams.set("next", `${base}${PHONE_DIR}/`);
  return source.replace(token, JSON.stringify(`${url.pathname}${url.search}`));
}
