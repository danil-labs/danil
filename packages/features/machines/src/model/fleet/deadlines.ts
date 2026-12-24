/**
 * Toda espera tiene tope y termina con un error con nombre. Los plazos son los
 * del relay (`computers`): lecturas 60 s allá y 15 s aquí, para que la rebanada
 * se marque «sin respuesta» antes; acciones 60 s; lo que enciende una VM 330 s.
 */
import { INTENT_COMMANDS } from "../../../../../platform-client/src/machine.ts";

export const READ_DEADLINE = 15_000;
export const ACTION_DEADLINE = 60_000;
export const INTENT_DEADLINE = 330_000;

export type Deadlines = { read: number; action: number; intent: number };
export const DEADLINES: Deadlines = { read: READ_DEADLINE, action: ACTION_DEADLINE, intent: INTENT_DEADLINE };

const READ = /^(list_|load_|read_|get_|preview_)|_status$|^(workspaces_startup|archived_tasks|session_usage|task_history|session_folder|setup_required|check_environment|account_limits|project_base_branches|chat_background|file_size|pending_requests|task_coordinator|turn_authors|account_credentials_list|account_exists|artifact_history|attachment_preview|office_preview|session_worktree)$|^tree_(changes|diff|files|folder|show|summary|office_preview)$/;

// El panel de una tarea (árbol, cambios, vistas previas) solo lee: abrirla no enciende su VM.
// `archived_tasks` es una lectura (el relay la guarda en su espejo): con la máquina apagada contesta la copia, no la enciende.
export type CommandClass = "read" | "action" | "intent";

export function classOf(command: string): CommandClass {
  if (INTENT_COMMANDS.has(command)) return "intent";
  return READ.test(command) ? "read" : "action";
}

export const isRead = (command: string) => classOf(command) === "read";

/**
 * Lo que la ventana pide sola, sin un gesto de la persona: marcar una tarea
 * vista, vigilar su árbol, sondeos, tamaños, ramas y vistas previas. No son
 * lecturas (no tienen rebanada ni copia en el relay), pero tampoco encienden
 * una VM apagada: con la máquina apagada fallan con `machine_off`. Antes caían
 * en «acción», y abrir o volver a la pestaña de la web encendía la VM.
 */
export const PASSIVE: ReadonlySet<string> = new Set([
  "watch_task_tree", "unwatch_task_tree", "mark_task_seen", "cli_task_opened", "site_sweep", "service_poll",
  "kn_pending", "kn_cloud_state", "source_freshness", "skill_source_freshness", "source_detail", "sync_workspace_context",
  "install_size", "provider_download_size", "machine_list", "tasks_awaiting_quota",
  "git_host_projects", "git_host_areas", "git_host_available_areas", "repo_branches", "publications_of",
  "chat_visual_part", "artifact_read_part", "tree_read_part", "file_read_part", "attachment_read_part", "artifact_upload_part", "tree_upload_part", "has_mcp_app", "task_lifecycle_preview",
  "wsl_state", "launcher_state", "zotero_bib_links",
  "check_git_host", "check_google_drive", "check_integration", "check_mcp",
  "guest_children", "guest_channels", "guest_events",
  // El disco de la máquina: medirlo o limpiarlo nunca la enciende.
  "list_storage", "reclaim_storage", "empty_build_cache", "collect_orphans",
  // El puente de loopback solo opera sobre un login activo en una máquina ya encendida.
  "loopback_login_pending", "loopback_login_deliver",
  // El pase del Router IA gratis lo pide y lo renueva la ventana cada minuto, y vive en la memoria del motor: con la máquina
  // apagada no hay dónde instalarlo. Al encender se pide otro (`free-router-hydration.ts`).
  "set_free_router_union", "free_router_binding", "prove_free_router_binding", "set_free_router_grant", "release_free_router_owner",
]);

/**
 * Subir un tramo de un archivo a S3 (`attachment_upload_part`, `artifact_upload_part`,
 * `tree_upload_part`): de 16 MiB a más de 128 MiB, segundos en la VM pero minutos con
 * poco ancho de banda. Llevan el plazo largo, no el de una acción.
 */
const SLOW_ACTIONS: ReadonlySet<string> = new Set(["attachment_upload_part", "artifact_upload_part", "tree_upload_part"]);

/** El plazo de una orden: `list_storage` es lectura que se espera como acción; los tramos a S3, el largo. */
export function deadlineOf(command: string, kind: CommandClass, deadlines: Deadlines): number {
  if (command === "list_storage") return deadlines.action;
  if (SLOW_ACTIONS.has(command)) return Math.max(deadlines[kind], deadlines.intent);
  return deadlines[kind];
}
