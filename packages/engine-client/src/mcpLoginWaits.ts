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

/**
 * Las esperas de inicio de sesión de servidores MCP: toda la que empieza acaba
 * avisando por `settle`, aunque el motor nunca conteste.
 *
 * El motor contesta una vez por intento, y un intento nuevo hace que el anterior
 * conteste «no». Por eso se cuentan los que se dejaron de esperar: su respuesta
 * tardía no puede cerrar el intento que está en curso.
 */
export function createMcpLoginWaits(
  settle: (provider: string, server: string, outcome: McpLoginOutcome) => void,
  waitMs = MCP_LOGIN_WAIT_MS,
) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const abandoned = new Map<string, number>();
  const keyOf = (provider: string, server: string) => JSON.stringify([provider, server]);

  const stop = (key: string) => {
    const timer = timers.get(key);
    if (timer === undefined) return false;
    clearTimeout(timer);
    return timers.delete(key);
  };
  const abandon = (key: string) => {
    if (stop(key)) abandoned.set(key, (abandoned.get(key) ?? 0) + 1);
  };

  return {
    start(provider: string, server: string) {
      const key = keyOf(provider, server);
      stop(key);
      timers.set(key, setTimeout(() => {
        abandon(key);
        settle(provider, server, "no_answer");
      }, waitMs));
    },
    /** El intento no llegó a empezar: el motor no va a contestar. */
    drop: (provider: string, server: string) => void stop(keyOf(provider, server)),
    /** La persona dejó de esperar; el motor todavía puede contestar. */
    abandon: (provider: string, server: string) => abandon(keyOf(provider, server)),
    ended(end: McpLoginEnded | undefined) {
      if (!end) return;
      const key = keyOf(end.provider, end.server);
      if (end.ok) {
        stop(key);
        abandoned.delete(key);
        return settle(end.provider, end.server, "ok");
      }
      const late = abandoned.get(key) ?? 0;
      if (late > 0) return void (late === 1 ? abandoned.delete(key) : abandoned.set(key, late - 1));
      if (stop(key)) settle(end.provider, end.server, "not_completed");
    },
  };
}
