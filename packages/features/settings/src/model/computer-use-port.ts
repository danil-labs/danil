import type { ComputerUseStore } from "../../../../session/src/computer-use.ts";

/** Puerto de Control de Pantalla inyectado desde el shell hacia Configuración (R3). */
export type ComputerUseDeAjustes = {
  store: () => ComputerUseStore;
};

const INTERNAL_BINARY_PATTERN = /[\/\\]|\.(?:exe|bin|dylib|so|sh|py|command)$/i;

/** Detecta rutas internas/relativas o binarios para guiar hacia `CFBundleIdentifier` o nombre `.app`. */
export function looksLikeInternalBinaryPath(raw: string): boolean {
  return INTERNAL_BINARY_PATTERN.test(raw.trim());
}
