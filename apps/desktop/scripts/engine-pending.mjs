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
  /** Sincronización silenciosa en segundo plano del contexto del workspace (`MaterialNotice.tsx`). */
  sync_workspace_context: "main-context-silent-sync",
  /** Lista los túneles de puerto activos de una máquina; lo anuncia `port_tunnel_v1`. */
  port_tunnel_list: "port_tunnel_v1",
  /** Crea, actualiza o elimina un Workspace Project en el motor local; lo anuncia `workspace_projects_v1`. */
  create_workspace_project: "workspace_projects_v1",
  update_workspace_project: "workspace_projects_v1",
  delete_workspace_project: "workspace_projects_v1",
};

export const EVENTOS_PENDIENTES = {
  /** El motor avisa que cambió el contexto del workspace; la ventana refresca solo el activo. */
  "sources-updated": "main-context-silent-sync",
  /** El motor avisa cuando cambia o cierra un túnel de puerto; lo anuncia `port_tunnel_v1`. */
  "port-tunnel-changed": "port_tunnel_v1",
};
