/** Servidor MCP integrado de Danil (`danil-engine#581`): usa la sesión de la persona, no Danil Teams. */
export type ManagedMcpEntry = {
  name: string;
  detalle?: string;
  managed?: boolean;
};

const DANIL_SESSION_DETAIL_RE = /\(Danil session\)\s*$/i;

/** Distingue la ranura integrada `danil` de servidores gobernados por Danil Teams (Harness). */
export function isDanilSessionMcpServer(entry: ManagedMcpEntry): boolean {
  return Boolean(entry.managed) && entry.name === "danil" && DANIL_SESSION_DETAIL_RE.test(entry.detalle ?? "");
}

/** Clave de insignia para un servidor MCP marcado como `managed`. */
export function managedMcpBadgeKey(
  entry: ManagedMcpEntry,
): "settings.tools.danil_session" | "settings.tools.harness" {
  return isDanilSessionMcpServer(entry) ? "settings.tools.danil_session" : "settings.tools.harness";
}
