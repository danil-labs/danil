import { t } from "../../ui/src/lib/i18n.ts";

/** Lo que publica el motor en `mcp` al terminar un inicio de sesión; los demás avisos `mcp` no traen nada. */
export type McpLoginEnded = { provider: string; server: string; ok: boolean } | null;

/** Cómo acabó una espera: el motor dijo que sí, dijo que no, o no dijo nada a tiempo. */
export type McpLoginOutcome = "ok" | "not_completed" | "no_answer";

export const MCP_LOGIN_WAIT_MS = 120_000;

/** Lo que se le dice a la persona cuando no salió bien. */
export const mcpLoginFailure = (outcome: Exclude<McpLoginOutcome, "ok">, service: string): string =>
  outcome === "no_answer"
    ? t("mcp.error.sign_in_no_answer", { service })
    : t("mcp.error.sign_in_not_completed", { service });

type Attempt = { timer: ReturnType<typeof setTimeout> | null };

/**
 * Las esperas de inicio de sesión de servidores MCP: toda la que empieza acaba
 * avisando por `settle`, aunque el motor nunca conteste.
 *
 * Van por servidor, no por agente: el motor autoriza un remoto una vez para todos.
 * Contesta una vez por intento, y uno nuevo hace que el anterior conteste «no»;
 * por eso los intentos van en fila y cada «no» es del más antiguo.
 */
export function createMcpLoginWaits(settle: (server: string, outcome: McpLoginOutcome) => void, waitMs = MCP_LOGIN_WAIT_MS) {
  const queues = new Map<string, Attempt[]>();

  const stop = (attempt: Attempt) => {
    if (attempt.timer) clearTimeout(attempt.timer);
    attempt.timer = null;
  };
  /** Se deja de esperar; el motor todavía puede contestar, así que siguen en la fila. */
  const abandon = (server: string) => queues.get(server)?.forEach(stop);

  return {
    abandon,
    /** Empieza un intento. Lo que devuelve lo saca de la fila si la orden falló —el motor no va a contestar— y dice si se le seguía esperando. */
    start(server: string): () => boolean {
      abandon(server);
      const attempt: Attempt = { timer: null };
      attempt.timer = setTimeout(() => {
        attempt.timer = null;
        settle(server, "no_answer");
      }, waitMs);
      queues.set(server, [...(queues.get(server) ?? []), attempt]);
      return () => {
        const live = attempt.timer !== null;
        stop(attempt);
        queues.set(server, (queues.get(server) ?? []).filter((a) => a !== attempt));
        return live;
      };
    },
    ended(end: McpLoginEnded | undefined) {
      if (!end) return;
      if (end.ok) {
        abandon(end.server);
        queues.delete(end.server);
        return settle(end.server, "ok");
      }
      const oldest = queues.get(end.server)?.shift();
      if (!oldest?.timer) return;
      stop(oldest);
      settle(end.server, "not_completed");
    },
  };
}
