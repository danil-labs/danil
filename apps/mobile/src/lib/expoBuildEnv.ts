/**
 * Las variables públicas de compilación del teléfono, leídas por `buildEnv.ts`: el nombre nuevo
 * (`EXPO_PUBLIC_DANIL_*`) y, mientras dure `legacyCompat.ts`, el anterior. Expo solo incrusta en el bundle los
 * `process.env.EXPO_PUBLIC_…` escritos literalmente, así que el objeto se arma aquí, a mano, una vez.
 * Los scripts (`web-mobile.mjs`) siguen emitiendo el nombre anterior hasta Ola B/C.
 */
import { buildFlag, readBuildEnv } from "../../../../packages/session/src/buildEnv.ts";

/** La base de la web cuando la compilación no fija otra (las rutas conservadas de `legacyCompat.ts`). */
export { DEFAULT_WEB_BASE } from "../../../../packages/ui/src/lib/legacyCompat.ts";

const EXPO_ENV = {
  EXPO_PUBLIC_DANIL_ALPHA: process.env.EXPO_PUBLIC_DANIL_ALPHA,
  EXPO_PUBLIC_TERMINUS_ALPHA: process.env.EXPO_PUBLIC_TERMINUS_ALPHA,
  EXPO_PUBLIC_DANIL_BRIDGE_ONLY: process.env.EXPO_PUBLIC_DANIL_BRIDGE_ONLY,
  EXPO_PUBLIC_TERMINUS_BRIDGE_ONLY: process.env.EXPO_PUBLIC_TERMINUS_BRIDGE_ONLY,
  EXPO_PUBLIC_DANIL_WEB_BASE: process.env.EXPO_PUBLIC_DANIL_WEB_BASE,
  EXPO_PUBLIC_TERMINUS_WEB_BASE: process.env.EXPO_PUBLIC_TERMINUS_WEB_BASE,
};

/** Las secciones de alfa (`=1`); la web publicada compila sin ellas. */
export const BUILD_ALPHA = buildFlag(EXPO_ENV, "EXPO_PUBLIC_DANIL_ALPHA");
/** El bridge de desarrollo sincroniza sin sesión de Danil (`=1`, solo Android en desarrollo). */
export const BUILD_BRIDGE_ONLY = buildFlag(EXPO_ENV, "EXPO_PUBLIC_DANIL_BRIDGE_ONLY");
/** La raíz de la web de escritorio que fijó la compilación (`web-mobile.mjs`), o `undefined`. */
export const BUILD_WEB_BASE = readBuildEnv(EXPO_ENV, "EXPO_PUBLIC_DANIL_WEB_BASE");
