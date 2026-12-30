#!/usr/bin/env node
/**
 * Que cada comando registrado tenga quien lo invoque, y cada `invoke` un comando.
 *
 * Registrado es lo que atiende la ventana (`src-tauri/src/extracted/mod.rs`) más
 * lo que el contrato del motor declara (`src-tauri/crates/engine-protocol/commands.json`).
 *
 * ## La otra mitad del puente
 *
 * `bridge.mjs` cubre los nombres de evento. Esto cubre la mitad que aquel deja
 * escrita como pendiente: **los nombres de comando de `invoke()`**. El agujero es
 * el mismo y peor de tapar, porque `invoke<T>("...")` es una **aserción** y no una
 * validación — el genérico describe lo que uno espera de vuelta, no lo que Rust
 * promete, y el nombre del comando es una cadena suelta que no mira nadie:
 *
 *   - `tsc` la da por buena: para TypeScript es un `string` cualquiera.
 *   - `cargo` la da por buena: para Rust el comando existe y está registrado.
 *   - El único que se entera es el usuario, al pulsar el botón.
 *
 * Y se entera mal. Un comando que no existe rechaza la promesa con un mensaje del
 * runtime de Tauri, así que la pantalla se queda como estaba o aparece un error
 * que no se parece a «esto no está conectado».
 *
 * ## Los dos sentidos son dos defectos distintos, y por eso los dos fallan
 *
 * A diferencia de `bridge.mjs` —que solo exige que lo escuchado se emita, porque
 * emitir sin oyente es una decisión legítima— aquí las dos direcciones son
 * defectos:
 *
 *   - **Invocado y no registrado**: revienta al abrir esa pantalla. Es el que
 *     duele.
 *   - **Registrado y no invocado**: es código muerto que aparenta estar vivo.
 *     Mantiene compilando —y por tanto vigente— la cadena entera que cuelga de
 *     él, y el `invoke_handler` es justo el sitio donde nadie mira si algo sobra,
 *     porque quitarlo no rompe nada.
 *
 * Si un comando se registra a propósito antes de tener interfaz que lo use, va en
 * `SIN_INTERFAZ` con el motivo escrito al lado. Que cueste una línea es el punto.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
// `.pathname` en Windows da `/C:/…` y revienta.
import { fileURLToPath } from "node:url";
import { walkFiles } from "../git.mjs";
import { COMANDOS_PENDIENTES } from "../engine-pending.mjs";

const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const LIB = fileURLToPath(new URL("../../src-tauri/src/extracted/mod.rs", import.meta.url));
const CONTRACT = fileURLToPath(new URL("../../src-tauri/crates/engine-protocol/commands.json", import.meta.url));
// Extensiones del motor fuera de la huella (`engine-protocol` `EXTENSIONS`): las despacha
// la ventana igual que el contrato.
const EXTENSIONS = fileURLToPath(new URL("../../src-tauri/crates/engine-protocol/extensions", import.meta.url));
const WEB = fileURLToPath(new URL("../../src", import.meta.url));
const PACKAGES = join(REPO, "packages");
const FEATURES = join(PACKAGES, "features");
/**
 * **Todos los árboles de interfaz, no uno.**
 *
 * Incluye `apps/desktop/src` y los `src/` de `packages/` (incluidas las features),
 * dejando fuera `test/` y `node_modules/`.
 */
const ARBOLES = [
  WEB,
  ...(existsSync(PACKAGES)
    ? readdirSync(PACKAGES, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== "features")
        .map((entry) => join(PACKAGES, entry.name, "src"))
    : []),
  ...(existsSync(FEATURES)
    ? readdirSync(FEATURES, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(FEATURES, entry.name, "src"))
    : []),
].filter((d) => existsSync(d));

/**
 * Comandos registrados que todavía no invoca nadie, con el porqué. Vacío es lo
 * normal: el registro es la lista de lo que la app hace, no de lo que podría.
 */
const SIN_INTERFAZ = {
  set_agent_avatar: "obsoleto: el motor responde `deprecated_use_agent_icon` y lo retira del contrato con el siguiente release; el ícono es `set_agent_icon`",
  ...Object.fromEntries([
    "free_router_binding", "prove_free_router_binding", "set_free_router_grant", "clear_free_router_grant", "release_free_router_owner",
  ].map(command => [command, "el pase de plataforma del Free router (TW#72 1d): la ventana lo pide y lo renueva en su propio cambio; hoy solo fija la unión al re-sellar"])),
  change_agent_folders: "la configuración global solo administra workspace; el CLI conserva la asignación de carpetas y el contrato congelado",
  set_go_usage_key: "la conexión única de OpenCode reemplaza el campo de Go; se conserva el contrato y las claves guardadas de clientes anteriores",
  consent_text: "el contrato conserva la lectura antigua; el router usa la política y referencia de aceptación de workspaces_startup",
  delete_session: "contrato legacy; la ventana exige task_lifecycle_v1 con previa y consentimiento",
  danil_connect_options: "Desk tiene una sola cuenta (login por identity): no hay «Continuar como <correo>»; queda en el contrato del motor",
  // La columna derecha de la tarea nueva se quitó: sus archivos viven dentro de la tarea. Siguen en el contrato del motor.
  create_empty_session: "la pedía la columna derecha de la tarea nueva, que ya no existe; queda en el contrato del motor",
  // La sesión vive en el motor: estas órdenes las llama Rust (`desk_auth/engine_session.rs`), no la webview.
  ...Object.fromEntries([
    "person_session_login", "person_session_login_complete", "person_session_status", "person_session_logout", "person_session_select_organization", "person_session_fetch", "person_session_sse_open", "person_session_sse_close",
  ].map(command => [command, "las llama desk_auth en Rust detrás de danil_session_status, danil_sign_in, danil_sign_in_complete, danil_sign_out, danil_edge_fetch, danil_plugin_sse_open y danil_plugin_sse_close"])),
  danil_connected_detach: "quitar una máquina conectada aún no tiene pantalla; el motor la vuelve a inscribir mientras haya sesión",
  engine_adoption_status: "el login inicial lee el avance de la adopción del motor en su propio cambio",
  engine_adoption_retry: "el login inicial ofrece reintentar la adopción del motor en su propio cambio",
  // Extensión de orquestadores: las pide el relay de Danil Machines (MCP remoto), no una pantalla.
  connect_external: "la pide el MCP remoto de Danil Machines por el relay",
  connection_call: "la pide el MCP remoto de Danil Machines por el relay",
  disconnect_external: "la pide Danil Machines al revocar una conexión",
  run_activity_command: "el CLI ejecuta mantenimiento; los clientes solo consultan sus registros",
  import_chat_background: "la ventana manda el fondo reducido como `data:` (`set_chat_background`); queda en el contrato congelado para motores anteriores",
  git_host_pending_setup: "el CLI del motor lo usa para completar la conexión; permanece en el contrato congelado",
  finish_git_host_setup: "el CLI del motor espera la instalación; la ventana actualiza al regresar",
  set_session_pinned: "el gesto de fijar lo implementa la tarea de frontend en paralelo",
  // Lo pide el conector del motor al recibir `memory.changed` del relay (danil-engine #108).
  sync_workspace_memory: "la sincronización de la memoria la programa el conector; ninguna pantalla la pide",
  // Los pide el conector al recibir `credentials.changed` y `credentials.reseal` del relay (danil-engine #144, #145).
  sync_account_credentials: "la reconciliación de las credenciales la programa el conector; ninguna pantalla la pide",
  reseal_account_credential: "sellar para otra máquina lo pide el relay al conector; ninguna pantalla lo hace",
  github_account_installations: "las instalaciones de la GitHub App se retiraron de la ventana, la web y el teléfono; queda en el contrato congelado del motor",
  // El backend prepara los árboles; esta lectura aún no tiene pantalla.
  session_worktree: "el árbol y sus notas aún no se pintan en ninguna pantalla",
  // El renombre lo hace hoy el agente con `git branch -m`; la app lo reconcilia.
  worktree_rename_branch: "el renombre al entregar aún no tiene gesto en pantalla",
  // Lo incluido se repara entero con `install_tool {"tool":"bundled-work-tools"}`.
  set_workspace_terminal_theme: "el selector de terminal no se ofrece hoy (docs/visual-system.md); el comando es del motor",
  install_base_tool: "lo usa bootstrap::prepare_runtime; la ventana repara lo incluido con install_tool",
  remove_tool: "lo incluido con Danil no se desinstala; queda en el contrato congelado",
  remove_google_drive: "quitar el binario de Drive es de Configuración; el onboarding solo desconecta",
  // Del contrato de danil-engine dev; la ventana los llama en danil#243.
  google_drive_desktop_status: "lo llama el alta de Drive con la app oficial (danil#243)",
  install_google_drive_desktop: "lo llama el alta de Drive con la app oficial (danil#243)",
  open_google_drive_desktop: "lo llama el alta de Drive con la app oficial (danil#243)",
  list_local_models: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  local_runtime: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  install_local_runtime: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  remove_local_runtime: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  start_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  stop_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  install_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  cancel_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  local_downloads: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  remove_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  set_active_local_model: "modelos locales retirados: el motor lo conserva en el contrato y contesta chat.failure.local_models_removed",
  // draw.io y Typst salieron de la ventana y del teléfono; sus comandos siguen en el contrato congelado del motor.
  ...Object.fromEntries([
    "read_drawio_asset", "tree_typst_export", "tree_typst_target",
    "typst_live_open", "typst_live_change", "typst_live_close_doc", "typst_live_reveal", "typst_live_stop",
  ].map(command => [command, "draw.io y Typst se retiraron de la ventana y del teléfono; el comando queda en el contrato congelado del motor"])),
  danil_client_token: "lo pide proxy::account_relay_token desde el Rust de la ventana: la credencial de máquina no sale del motor",
  import_chat_background_data: "lo usaba «Usar este workspace aquí», ya borrado; el fondo llegará desde la cuenta de Danil en la fase 2 (docs/account-workspace.md)",
  remove_provider: "sin forma confiable de saber qué instaló Danil, se quitó el botón",
  remove_gh: "sin forma confiable de saber qué instaló Danil, se quitó el botón",
  // Sin pantalla hasta el metabuscador del workspace: una archivada no se
  // desarchiva ni tiene historial por carpeta.
  list_archived: "el índice de archivadas por carpeta espera al metabuscador del workspace",
  backup_task_work: "respaldar vivía en el Historial de tareas, que salió de la ventana",
  restore_task_work: "restaurar vivía en el Historial de tareas, que salió de la ventana",
  create_agent_thread: "los temas antiguos se conservan para lectura; las conversaciones nuevas nacen como tareas",
  sources_in_use: "traer material ya no espera a que acabe el turno que lo lee; el motor lo usa para no cambiar de rama bajo un turno",
  materialize_workspace: "lo pide la web por el relay a la máquina elegida (features/machines/router.ts); la ventana local abre sus propios workspaces",
  ensure_project: "lo pide la web por el relay antes de crear una tarea en otra máquina; el motor lo llama solo en send_message y run_shell_command",
  sync_workspace: "lo llama el conector del motor al recibir workspace.changed del relay",
  ...Object.fromEntries([
    "list_spaces", "create_space", "rename_space", "set_space_folders", "delete_space", "space_delete_preview", "move_task_to_space", "share_space", "guest_sync_spaces",
  ].map(command => [command, "los espacios (Spaces) se retiraron del cliente en la simplificación de navegación; queda en el contrato congelado del motor"])),
  danil_workspace_link: "vínculo del prototipo retirado en el motor (E1, danil-engine #455): contesta unsupported y queda en el contrato congelado",
  danil_workspace_unlink: "vínculo del prototipo retirado en el motor (E1, danil-engine #455): contesta unsupported y queda en el contrato congelado",
  danil_workspace_link_status: "vínculo del prototipo retirado en el motor (E1, danil-engine #455): contesta unsupported y queda en el contrato congelado",
  danil_workspace_set_account: "vínculo del prototipo retirado en el motor (E1, danil-engine #455): contesta unsupported; la ventana dejó de llamarlo en #964",
  state_copy: "lo pide el router de máquinas (features/machines/router.ts, `native`): la barra lee de esa copia las tareas y proyectos de otra máquina",
  state_resource: "lo pide el router de máquinas (features/machines/router.ts, `native`): la barra de esta máquina sale de su índice con la versión que ya tiene",
  state_manifest: "la ventana pide cada recurso con su versión (state_resource); el manifiesto lo leen los motores de otras máquinas para sus copias",
  tree_diff: "el diff de un turno se pintaba bajo cada turno del chat; ahora «Editó N archivos» abre el panel de la tarea en «Cambios» (tree_changes)",
  ...Object.fromEntries([
    "list_activity", "read_activity", "read_activity_log",
  ].map(command => [command, "se retiró la pestaña Actividad de Configuración; sigue en uso desde apps/mobile"])),
  ...Object.fromEntries([
    "wsl_state", "wsl_catalog", "wsl_enable", "wsl_install", "wsl_connect", "wsl_job_pause", "wsl_job_dismiss", "wsl_resume_forget", "wsl_distro_user", "wsl_reboot", "guest_remove",
  ].map(command => [command, "la UI de alta/gestión WSL vivía en Configuración › Máquinas; se conserva el código Rust para revisión en Windows"])),
  ...Object.fromEntries([
    "install_language_pack", "remove_language_pack", "list_bundled_language_packs", "install_bundled_language_pack",
  ].map(command => [command, "se retiró la pestaña Lenguas de Configuración y Maayatʼaan (yua) ya viaja embebido en src/locales/yua; queda en el contrato del motor"])),
  // La pestaña Configuración › Barra de workspaces se retiró; los workspaces se administran desde el riel principal.
  remove_workspace: "la llamaba Configuración › Barra de workspaces, ya retirada; queda en el contrato del motor",
  set_workspace_worktrees_root: "la llamaba Configuración › Barra de workspaces, ya retirada; queda en el contrato del motor",
  // La edición del logo del workspace vive en Danil Harness, no en Configuración › Apariencia.
  set_workspace_logo: "la edición del logo del workspace vive en Danil Harness; queda en el contrato del motor",
  set_workspace_logo_png: "la edición del logo del workspace vive en Danil Harness; queda en el contrato del motor",
  // La pestaña Memoria de Configuración › Conectores se retiró; la memoria nativa es automática.
  set_memory_provider: "la pestaña Memoria de Configuración › Conectores se retiró; queda en el contrato del motor",
  // El interruptor «Usar el GitHub de esta computadora» se retiró de Control git; queda en el contrato del motor.
  set_workspace_host_github: "el interruptor de GitHub local se retiró de Control git; queda en el contrato del motor",
  // Llamadores indirectos (inyectados o pasados como parámetro de transporte) y comandos retirados del front que siguen en el contrato congelado.
  set_permission_mode: "lo invoca `saveTaskMode` por el parámetro `call` (`packages/features/chat/src/queries/task-mode.ts`) y `apps/mobile/src/lib/engine.ts`",
  artifact_upload_part: "lo pasa `PreviewActions.ts` como comando a `downloadThroughMachine` (`packages/host/src/large-download.ts`, extensión `download_url_v1`)",
  tree_upload_part: "lo pasa `tree-download.ts` como comando a `downloadThroughMachine` (`packages/host/src/large-download.ts`, extensión `download_url_v1`) y `apps/mobile`",
  add_workspace: "lo invoca el Rust del invitado (`guests/child.rs`) y `apps/mobile`; Desk crea/agrega workspaces desde el borde y el catálogo",
  queue_ready: "reemplazado por `chat_queue_dispatch_v1` (despacho en motor o envío manual); queda en el contrato congelado",
  site_open_local: "auxiliar de webview local en `sites.rs`; queda registrado junto a `site_open`",
  site_zoom: "auxiliar de zoom de webview en `sites.rs`; queda registrado junto a `site_open`",
  local_extension_install: "extensión `local_extensions_v1`; la UI de Desk hoy usa `local_extension_sync` y `local_extension_uninstall`",
  local_extension_list: "extensión `local_extensions_v1`; la UI de Desk hoy usa `local_extension_sync` y `local_extension_uninstall`",
  ...Object.fromEntries([
    "account_relay_token", "danil_account_refresh", "danil_account_remove_photo", "danil_account_set_photo",
    "danil_connect_start", "danil_connect_status", "danil_disconnect", "danil_sessions",
    "danil_set_default_account", "danil_workspace_account",
  ].map(command => [command, "flujo legacy de conexión de cuenta Danil retirado de la UI en favor de `danil_session_*`; queda en el contrato congelado y `proxy.rs`"])),
  ...Object.fromEntries([
    "get_radiant_identity", "list_governed_mcp_logins", "list_radiant_connections", "list_radiant_workspaces",
    "mcp_logout", "radiant_cancel_login", "radiant_connect_account", "radiant_govern_disable",
    "radiant_govern_enable", "radiant_govern_refresh", "radiant_login", "radiant_logout",
    "radiant_select_organization", "radiant_select_workspace", "radiant_set_server", "radiant_status",
    "radiant_usage_set_opt_in", "radiant_usage_status",
  ].map(command => [command, "flujo Radiant/gobernado retirado de Ajustes de Desk; queda en el contrato congelado del motor"])),
  ...Object.fromEntries([
    "list_source_branches", "remove_source", "set_root", "set_source_branch",
    "source_detail", "source_freshness", "update_source",
  ].map(command => [command, "UI de fuentes/contexto secundario retirada de Ajustes, compositor y proyectos; queda en el contrato congelado del motor"])),
  ...Object.fromEntries([
    "start_browser_login", "finish_browser_login", "cancel_browser_login",
  ].map(command => [command, "flujo de login git por navegador reemplazado por la GitHub App; queda en el contrato congelado del motor"])),
  // `docs/agents.md` § Estado observable: el comando de agregación existe
  // para que el riel deje de sondear; el riel mismo no está construido.
};

/**
 * `invoke<Tipo>("nombre"` y sus envoltorios directos en `packages/` (`callEngine`,
 * `callShellEngine`, `callShellViewEngine`, `invokeNative`, `deskInvoke`, `rpc`).
 */
const INVOCA =
  /\b(?:invoke|callEngine|callShellEngine|callShellViewEngine|invokeNative|deskInvoke|rpc)\s*(?:<(?:[^<>()]|\([^()]*\)|<[^<>]*>)*?>)?\s*\(\s*"([^"]+)"/g;
/** Toda aparición de `invoke`, para cazar las que la de arriba no explica. */
const INVOCA_TODO = /\binvoke\s*[<(]/g;
/** Puentes finos que solo reenvían el nombre recibido; sus llamadores se escanean arriba. */
const ENVOLTORIOS_INVOKE = new Set([
  "packages/session/src/shell-queries.ts",
  "packages/session/src/shell-view-queries.ts",
]);

function linea(texto, index) {
  return texto.slice(0, index).split("\n").length;
}

// ------------------------------------------------------- lo que Rust registra

const lib = readFileSync(LIB, "utf8");
const bloque = lib.match(/generate_handler!\s*\[([\s\S]*?)\]/);
if (!bloque) {
  console.error(
    `No encuentro \`generate_handler![...]\` en ${relative(process.cwd(), LIB)}.\n` +
      `Ahí vive el registro de comandos; sin él este chequeo no mira nada.`,
  );
  process.exit(2);
}

const registrados = new Map();
for (const l of bloque[1].split("\n")) {
  const sin = l.replace(/\/\/.*$/, "").trim().replace(/,$/, "");
  if (!sin) continue;
  // `modulo::comando` — al frontend solo le llega el último segmento.
  const m = sin.match(/^([\w:]+::)?(\w+)$/);
  if (m) registrados.set(m[2], (m[1] ?? "").replace(/::$/, "") || "lib");
}

// Lo que atiende el motor: su registro no vive en este repositorio, así que
// manda el contrato congelado (`commands.json`).
const manifest = JSON.parse(readFileSync(CONTRACT, "utf8"));
for (const command of manifest.commands) {
  if (!["invoke", "stream", "desktop"].includes(command.kind)) continue;
  if (!registrados.has(command.name)) registrados.set(command.name, `contrato (${command.path})`);
}
for (const file of existsSync(EXTENSIONS) ? readdirSync(EXTENSIONS).filter((f) => f.endsWith(".json")) : []) {
  for (const command of JSON.parse(readFileSync(`${EXTENSIONS}/${file}`, "utf8")).commands ?? []) {
    if (!["invoke", "stream"].includes(command.kind)) continue;
    if (!registrados.has(command.name)) registrados.set(command.name, `extensión ${file} (${command.path})`);
  }
}

// ------------------------------------------------- lo que el frontend invoca

const invocados = new Map();
const dinamicos = [];
for (const { f } of ARBOLES.flatMap((dir) =>
  [...walkFiles(dir, [".ts", ".tsx"])]
    .filter((f) => !/\.(?:test|spec)\.tsx?$/.test(f) && !f.endsWith(".d.ts"))
    .map((f) => ({ dir, f })),
)) {
  const texto = readFileSync(f, "utf8");
  const rel = relative(REPO, f).replaceAll("\\", "/");
  // Se lee el archivo entero y no línea a línea: el genérico de `invoke<T>` se
  // parte en varias líneas cuando el tipo de vuelta es un objeto escrito ahí.
  const explicados = new Set();
  for (const m of texto.matchAll(INVOCA)) {
    explicados.add(m.index);
    if (!invocados.has(m[1])) invocados.set(m[1], []);
    invocados.get(m[1]).push(`${rel}:${linea(texto, m.index)}`);
  }
  // Lo que quede sin explicar es un `invoke` con el nombre en una variable: no
  // se puede seguir, así que se reporta en vez de darlo por comprobado.
  if (!ENVOLTORIOS_INVOKE.has(rel)) {
    for (const m of texto.matchAll(INVOCA_TODO)) {
      if (!explicados.has(m.index)) dinamicos.push(`${rel}:${linea(texto, m.index)}`);
    }
  }
}

// ------------------------------------------------------------------ el fallo

const fantasmas = [...invocados].filter(
  ([n]) => !n.startsWith("plugin:") && !registrados.has(n) && !(n in COMANDOS_PENDIENTES),
);
const llegados = Object.keys(COMANDOS_PENDIENTES).filter((n) => registrados.has(n));
const muertos = [...registrados.keys()]
  .filter((n) => !invocados.has(n) && !(n in SIN_INTERFAZ))
  .sort();

if (dinamicos.length) {
  console.error(
    `\`invoke\` con el nombre en una variable — no puedo seguirlo:\n` +
      dinamicos.map((d) => `  ${d}`).join("\n") +
      `\n\nEl nombre del comando va como literal para que esto pueda comprobarlo.\n`,
  );
}

for (const [n, donde] of fantasmas) {
  console.error(`Nadie registra «${n}» — lo invoca ${donde.join(", ")}`);
}
for (const n of llegados) {
  console.error(`«${n}» ya está en el contrato: quítalo de scripts/engine-pending.mjs.`);
}
for (const n of muertos) {
  console.error(`Nadie invoca «${n}» — lo registra ${registrados.get(n)}`);
}

if (!fantasmas.length && !muertos.length && !dinamicos.length && !llegados.length) {
  console.log(
    `Los ${registrados.size} comandos registrados los invoca alguien` +
      (Object.keys(SIN_INTERFAZ).length
        ? `, salvo ${Object.keys(SIN_INTERFAZ).length} con motivo escrito`
        : "") +
      `.`,
  );
  process.exit(0);
}

console.error(
  `\nEl nombre de un comando es una cadena suelta en las tres capas: \`tsc\` no lo\n` +
    `mira, \`cargo\` tampoco, e \`invoke<T>\` es una aserción y no una validación.\n` +
    `Invocar lo que nadie registra revienta al abrir esa pantalla; registrar lo\n` +
    `que nadie invoca deja vivo —y compilando— todo lo que cuelga de ahí.`,
);
process.exit(1);
