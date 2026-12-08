/**
 * Lo que la ventana ya usa y el motor todavía no publica en su contrato.
 *
 * Los guardas `commands` y `bridge` aceptan estos nombres sin que estén en
 * `commands.json`, cada uno con lo que lo trae. Cuando el contrato copiado ya
 * los tiene, la entrada sobra y los guardas fallan hasta quitarla: esta lista
 * solo se vacía.
 */
export const COMANDOS_PENDIENTES = {
  /** Escribe `extensions.danil.icon` en el `agent.json` del agente; lo anuncia `agent_icon_v1`. */
  set_agent_icon: "agent_icon_v1",
  /** Lee el estado de la migración de identidad local en startup (`identity_move`, Ola B). */
  identity_migration_status: "identity_migration_v1",
  /** Reintenta la migración de identidad local tras un fallo recuperable (`identity_move`, Ola B). */
  identity_migration_retry: "identity_migration_v1",
};

export const EVENTOS_PENDIENTES = {
  /** El motor avisa que cambió el contexto del workspace; la ventana refresca solo el activo. */
  "sources-updated": "main-context-silent-sync",
};
