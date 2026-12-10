import { codeOf } from "./status/index.ts";

/**
 * Lector único de código de fallo delegando en `codeOf` del catálogo de estados.
 * Conserva el respaldo para códigos estructurados no catalogados (`e.code` / `e.detail`).
 */
export function errorCode(e: unknown): string | null {
  if (!e || typeof e !== "object") return null;
  const canonical = codeOf(e);
  if (canonical) return canonical;
  const { detail, code } = e as { detail?: unknown; code?: unknown };
  if (typeof code === "string") return code;
  if (typeof detail === "string") return detail;
  const inner = detail && typeof detail === "object" ? (detail as { code?: unknown }).code : undefined;
  if (typeof inner === "string") return inner;
  return null;
}

/** El motor no conoce la orden (`command` del proxy o del relay): un motor anterior; solo esa función se apaga. */
export function unknownCommand(error: unknown): boolean {
  if (error === "service.error.command") return true;
  if (!error || typeof error !== "object") return false;
  const code = errorCode(error);
  return (
    code === "command" ||
    code === "unsupported" ||
    code === "service.error.command" ||
    (error as { what?: { clave?: unknown } }).what?.clave === "shell.service.command"
  );
}
