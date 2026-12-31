/** La clave del fallo: en `what` o `message_key`, o tal cual en `detail` cuando la manda el motor al teléfono. Sin tipos de pantalla: también la usa `/m/`. */
export function errorKey(error: unknown, depth = 0): string | null {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object" || depth > 2) return null;
  const { what, clave, message_key, detail } = error as Record<string, unknown>;
  return errorKey(what ?? clave ?? message_key ?? detail, depth + 1);
}
