/**
 * La lectura de las variables de compilación (`DANIL_*` y `EXPO_PUBLIC_DANIL_*`), con respaldo automático a
 * su nombre anterior mientras dure la ventana de `legacyCompat.ts`. Quien compila puede pasar ya el nombre
 * nuevo; los scripts siguen emitiendo el anterior hasta Ola B/C, así que los dos se leen.
 *
 * Recibe el entorno como objeto: en Node y Vite es `process.env`; en Expo tiene que armarse con accesos
 * literales (`process.env.EXPO_PUBLIC_…`), porque Expo solo incrusta los que ve escritos así.
 */
import { DEFAULT_WEB_BASE, legacyEnvName } from "../../ui/src/lib/legacyCompat.ts";

export type BuildEnvSource = Readonly<Record<string, string | undefined>>;
export type BuildEnvName = `DANIL_${string}` | `EXPO_PUBLIC_DANIL_${string}`;

/**
 * El valor de `name`, o el de su nombre anterior si el nuevo no está definido; `undefined` si ninguno. Un nuevo
 * definido gana aunque esté vacío, como las lecturas que reemplaza (la base vacía era `/`).
 */
export function readBuildEnv(env: BuildEnvSource, name: BuildEnvName): string | undefined {
  const current = env[name];
  if (current !== undefined) return current;
  const legacy = legacyEnvName(name);
  return legacy === null ? undefined : env[legacy];
}

/** Una bandera de compilación: solo `"1"` la enciende (como las lecturas que reemplaza). */
export function buildFlag(env: BuildEnvSource, name: BuildEnvName): boolean {
  return readBuildEnv(env, name) === "1";
}

/** La base de la web normalizada con una barra a cada lado; sin variable, la conservada (`DEFAULT_WEB_BASE`). */
export function webBuildBase(env: BuildEnvSource): string {
  const raw = readBuildEnv(env, "DANIL_WEB_BASE") ?? DEFAULT_WEB_BASE;
  return `/${raw.replace(/^\/+|\/+$/g, "")}/`.replace("//", "/");
}
