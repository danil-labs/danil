/**
 * El entorno con que `web-mobile.mjs` compila el teléfono: lo que fija la publicación gana sobre lo que traiga
 * quien compila, con el nombre nuevo y con el anterior (regla 7: sin alfa, la mensajería no se monta).
 */
import { legacyEnvName } from "../../../packages/ui/src/lib/legacyCompat.ts";

/** Fija `name` y su nombre anterior al mismo valor: `buildEnv.ts` lee el nuevo primero. */
const both = (name, value) => ({ [name]: value, [legacyEnvName(name)]: value });

/** Lo que nunca llega al bundle publicado: Supabase, el plano de control de `computers` y el login viejo. */
const DROPPED = /^EXPO_PUBLIC_(SUPABASE_|COMPUTERS_|[A-Z]+_WEB_WORKOS|[A-Z]+_WEB_LOGIN)/;

export function phoneExpoEnv(env, { base, phoneDir, edge, relays }) {
  const out = {
    ...env,
    ...both("DANIL_MOBILE_WEB_BASE", `${base}${phoneDir}`),
    // La raíz de la web de escritorio, para «Ver la versión de escritorio» sin adivinarla de la ruta.
    ...both("EXPO_PUBLIC_DANIL_WEB_BASE", base),
    ...both("EXPO_PUBLIC_DANIL_PHONE_BASE", `${base}${phoneDir}/`),
    ...both("EXPO_PUBLIC_DANIL_ALPHA", "0"),
    ...both("EXPO_PUBLIC_DANIL_PUSH_TEST", "0"),
    EXPO_PUBLIC_DANIL_EDGE_ORIGIN: edge.origin,
    EXPO_PUBLIC_DANIL_EDGE_TIMEOUT_MS: String(edge.timeoutMs),
    EXPO_PUBLIC_DANIL_RELAY_ORIGINS: relays.join(","),
  };
  for (const key of Object.keys(out)) if (DROPPED.test(key)) delete out[key];
  return out;
}
