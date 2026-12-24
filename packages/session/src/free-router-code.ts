/** Los códigos cerrados del pase del Router IA gratis que contesta el motor. */
const CODE = /^free_router\.[a-z_.]+$/;

/**
 * El código `free_router.*` de un rechazo. Por el IPC llega solo, como cadena; por el relay viene envuelto
 * (`command_failed` con el código en `detail`) y el router lo deja en `what`. `null`: el rechazo no es del pase.
 */
export function freeRouterCode(error: unknown, depth = 0): string | null {
  if (typeof error === "string") return CODE.test(error) ? error : null;
  if (!error || typeof error !== "object" || depth > 3) return null;
  const e = error as Record<string, unknown>;
  for (const part of [e.code, e.detail, e.what, e.clave]) {
    const code = freeRouterCode(part, depth + 1);
    if (code) return code;
  }
  return null;
}
