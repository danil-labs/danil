/**
 * Los comandos que la app móvil manda al motor de una máquina, por cualquiera
 * de sus dos caminos: el relay de Danil Machines y el bridge de desarrollo.
 * Son funciones de ventana (`service invoke`, `commands.json`), con los nombres
 * del contrato renombrado (`agent` = agente con nombre, `provider` = Codex,
 * Claude…). Es una lista cerrada: el bridge rechaza el resto con 403 y el
 * cliente del relay ni lo envía (`command_not_allowed`). Un comando nuevo se
 * agrega aquí a propósito, nunca un pase genérico al motor, y se anota en
 * `apps/mobile/docs/mobile.md` («Lista cerrada»).
 */
export const APP_READS = [
  "list_activity",
  "read_activity",
  "read_activity_log",
  "list_workspaces",
  "list_storage",
  "list_projects",
  "list_spaces",
  "list_live_sessions",
  "list_agents",
  "list_agent_profiles",
  "list_agent_status",
  "list_providers",
  "load_session",
  // La cola que guarda el motor de la tarea (`chat_queue_v1`): lo retenido y lo que quizá ya salió.
  "load_queue",
  "pending_requests",
  "list_active_turns",
  // Desde cuándo corre el turno: el reloj del turno en curso.
  "list_live_turns",
  "list_workspace_attention",
  // El cuadro de escribir, como el de la ventana: modelos y razonamiento,
  // permisos, la barra de comandos, las menciones y la rama base.
  "list_models",
  // Las superficies de cada agente (OpenCode: «OpenCode» con Go y «Modelos
  // gratuitos») y el texto del consentimiento de los gratuitos, con su versión:
  // el mismo que firma la ventana (`workspaces::consent_text`).
  "list_surfaces",
  "consent_text",
  "list_permission_modes",
  "list_slash_menu",
  "list_mentions",
  "project_base_branches",
  // Archivar pregunta antes si algo lo impide (cambios sin guardar).
  "task_blockers",
  // Las cuentas de IA de cada máquina y su consumo.
  "list_accounts",
  "account_status",
  "account_limits",
  // El fondo de los chats del workspace, detrás de la conversación.
  "chat_background",
  // Lo enriquecido del chat, como en la ventana: las visualizaciones del agente
  // (su árbol `terminus-chat-visuals`), y las imágenes, archivos y adjuntos que
  // el mensaje nombra por su ruta en la máquina.
  "tree_show",
  // Los archivos de la tarea: sus árboles y la lista de cada uno. Se leen igual que en la ventana,
  // sin encender nada que no esté encendido, y un archivo se abre con `tree_show`.
  "list_task_trees",
  "tree_files",
  // Un visual que no cabe de una vez: por partes de 512 KiB, con sus imágenes incrustadas.
  "chat_visual_part",
  // El visor de archivos: los bytes de un video, un audio o una descarga por partes
  // (`tree_parts_v1`) y el PDF de un Office.
  "tree_read_part",
  // Lo que el chat nombra fuera de los árboles (una ruta suelta o un adjunto `entradas/…`), por partes
  // para Descargar (`chat_file_parts_v1`); el motor revalida que sea de la tarea.
  "file_read_part",
  "attachment_read_part",
  "tree_office_preview",
  "preview_file",
  "attachment_preview",
  // Carpeta nueva y clonar en la máquina: dónde quedan y cómo va un clon.
  "get_project_directory",
  "project_clone_status",
  // Llevar el trabajo de una carpeta a la máquina donde nace la tarea: qué hay sin subir y la llave para sellar.
  "work_status",
  "work_key",
  // El PR de cada tarea en su tarjeta: git por carpeta, primero las tareas visibles.
  "list_session_git",
  // La UI nueva (`APP_FEATURES`): Mantener despierta y las
  // archivadas de todas las carpetas. Un motor anterior que no las conoce apaga
  // solo esa función (`isUnknownCommand`).
  "keep_awake_status",
  "archived_tasks",
  // Los túneles de puertos (`port_tunnel_v1`): abrir desde el teléfono un `localhost` de la máquina de la tarea.
  "port_tunnel_list",
  // Sesiones interactivas de terminal (`terminal_v1`) y navegador compartido (`browser_v1`).
  "terminal_list",
  "browser_status",
] as const;

export const APP_ACTIONS = [
  "send_message",
  "inject_message",
  // Soltar la cola retenida, y quitar de ella un mensaje (`chat_queue_dispatch_v1`).
  "queue_resume",
  "save_queue",
  "stop_turn",
  "respond_permission",
  // Cambiar el modo de permisos con el turno en marcha: el turno vivo no relee el del cuadro.
  "set_permission_mode",
  // Cambiar de CLI dentro de la tarea (`provider_handoff_v1`): el siguiente
  // turno abre sesión nueva con la conversación como texto o retoma la aparcada.
  "set_session_provider",
  // Guardar en la tarea el modelo y el esfuerzo que la persona eligió en el chip
  // (`session_model_v1`): el siguiente turno que llegue sin modelo sigue con ese.
  "set_session_model",
  "answer_question",
  "mark_task_seen",
  // La tarjeta de vista previa: Fijar, Archivar y Cambiarle el nombre.
  "set_session_pinned",
  "rename_session",
  "set_task_archived",
  "finish_task",
  "delete_session",
  // Bifurcar / continuar una conversación desde un turno concreto (`fork::prepare_session_continuation`).
  "prepare_session_continuation",
  // `!` en el cuadro: un comando de terminal en la carpeta de la tarea.
  "run_shell_command",
  "stop_shell_command",
  // El pase del Router IA gratis (`free_router_platform_v1`): enlazar, pedirlo, renovarlo y soltarlo al salir. Lo manda
  // el teléfono solo, y ninguna enciende la máquina (`PASSIVE` en la flota).
  "set_free_router_union",
  "free_router_binding",
  "prove_free_router_binding",
  "set_free_router_grant",
  "release_free_router_owner",
  // Adjuntar desde el teléfono: el archivo viaja en base64 y queda en la máquina.
  // `guardar_adjunto` acepta documentos y el nombre original (motor con
  // `attachment_documents_v1`); el de imágenes queda para los motores anteriores.
  "guardar_imagen_pegada",
  "guardar_adjunto",
  "prepare_attachments",
  // Archivos de cualquier tamaño (`attachment_url_v1`): la máquina baja de una
  // URL prefirmada del bucket de subidas y sube tramos a S3; los bytes nunca
  // pasan por el relay.
  "attachment_fetch_start",
  "attachment_fetch_status",
  "attachment_fetch_cancel",
  "attachment_upload_part",
  // Descargas de cualquier tamaño (`download_url_v1`): la máquina sube un tramo
  // de una versión sellada o de un archivo del árbol directo a una URL PUT
  // prefirmada del bucket de subidas; el navegador baja de la URL GET.
  "artifact_upload_part",
  "tree_upload_part",
  // Iniciar sesión en una cuenta de IA en otra máquina (enlace y código) y cerrarla.
  "add_account",
  "rename_account",
  "login_account",
  "submit_login_code",
  "cancel_login",
  "loopback_login_pending",
  "loopback_login_deliver",
  "discard_account",
  "remove_account",
  // El próximo turno corre con esta cuenta. No enciende la máquina: el uso solo se muestra si ya está encendida.
  "set_active_account",
  // Aceptar o retirar el consentimiento de los modelos gratuitos de un agente en
  // el workspace (`workspaces::set_provider_consent`). Sin él, el catálogo
  // gratuito llega vacío y el motor no lanza turnos por esa superficie.
  "set_provider_consent",
  // «Nueva carpeta» y «Clonar repo» desde la tarea nueva: el clon corre en segundo
  // plano y avisa con el evento `project_clone`.
  "create_project",
  "start_project_clone",
  "cancel_project_clone",
  // Llevar trabajo (`@danil/carry`): exportar en el origen, copiar por partes, importar y cancelar.
  "work_export",
  "work_read_part",
  "work_write_part",
  "work_import",
  "work_cancel",
  // Una tarea nueva en otra máquina dentro del space de esta: el space se comparte antes con la cuenta.
  "share_space",
  // Los espacios desde el teléfono: crear, renombrar y eliminar. Eliminar enseña
  // antes lo que se detiene o descarta (`space_delete_preview`) y manda de vuelta
  // eso mismo (`seen`): si el motor ve algo más, no borra.
  "create_space",
  "rename_space",
  "space_delete_preview",
  "delete_space",
  // Mantener despierta la máquina de la tarea: Siempre (`on`), Con agentes (`agent`) o Apagado (`off`).
  "set_keep_awake",
  // Proyectos del workspace (`workspace_projects_v1`): materializar, actualizar o archivar en la máquina.
  "create_workspace_project",
  "update_workspace_project",
  "delete_workspace_project",
  // Abrir y cerrar el túnel de un puerto (`port_tunnel_v1`); el motor revalida que sea de la tarea.
  "port_tunnel_open",
  "port_tunnel_close",
  // Sesiones interactivas de terminal PTY (`terminal_v1`).
  "terminal_open",
  "terminal_write",
  "terminal_resize",
  "terminal_close",
  // Sesión en vivo de navegador compartido con el agente (`browser_v1`).
  "browser_open",
  "browser_navigate",
  "browser_input",
  "browser_resize",
  "browser_close",
  "browser_take_control",
  "browser_release_control",
  "browser_stop_agent",
  "browser_approve_domain",
  "browser_deny_domain",
  "browser_viewer",
] as const;

export const APP_COMMANDS: readonly AppCommand[] = [...APP_READS, ...APP_ACTIONS];

export type AppCommand = (typeof APP_READS)[number] | (typeof APP_ACTIONS)[number];

export function isAppCommand(command: string): command is AppCommand {
  return (APP_COMMANDS as readonly string[]).includes(command);
}

export function isAppAction(command: string): boolean {
  return (APP_ACTIONS as readonly string[]).includes(command);
}

/**
 * Lo que la UI nueva enciende por función, con los comandos que usa. El
 * primero es la lectura que la prueba: si la máquina no la conoce, la función
 * no se enseña para esa máquina (`CommandSupport.feature`).
 */
export const APP_FEATURES = {
  spaces: ["list_spaces", "create_space", "rename_space", "space_delete_preview", "delete_space"],
  keep_awake: ["keep_awake_status", "set_keep_awake"],
  port_tunnels: ["port_tunnel_list", "port_tunnel_open", "port_tunnel_close"],
  terminal: ["terminal_list", "terminal_open", "terminal_write", "terminal_resize", "terminal_close"],
  browser: [
    "browser_status",
    "browser_open",
    "browser_navigate",
    "browser_input",
    "browser_resize",
    "browser_close",
    "browser_take_control",
    "browser_release_control",
    "browser_stop_agent",
    "browser_approve_domain",
    "browser_deny_domain",
    "browser_viewer",
  ],
  archived: ["archived_tasks"],
} as const satisfies Record<string, readonly AppCommand[]>;

export type AppFeature = keyof typeof APP_FEATURES;

/** Estados de atención que avisan cuando una tarea entra en ellos. */
export const NEEDS_YOU = ["approving", "asked", "failed"] as const;
