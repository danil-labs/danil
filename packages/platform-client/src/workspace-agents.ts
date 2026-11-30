/**
 * El árbol `.agents/` de un workspace en la cuenta (`platform/workspace-agents-v1`,
 * workspaces `src/workspace-agents-routes.ts`): un repo git por workspace que el motor
 * proyecta en cada máquina. La web, el teléfono y la ventana lo leen por el borde
 * aunque ninguna máquina esté encendida.
 *
 * - `GET  /v1/workspaces/{agents_workspace}/agents/files` → `{ commit, files: [{ path, oid, mode }] }`
 * - `GET  /v1/workspaces/{agents_workspace}/agents/file?path=` → `{ path, ref, oid, encoding: "base64", content, mode }`
 * - `POST /v1/workspaces/{agents_workspace}/agents/seed` (owner/admin, cualquier plan, aditiva) → `{ status, commit, files_seeded, template_repo }`
 *
 * El borde puede no servir todavía una ruta (404 `route_not_found`, 501, 503): eso es
 * `not_yet` y quien llama reintenta solo (regla 10). Sin APIs del DOM salvo `atob`: lo usan la
 * ventana, la web y el teléfono.
 */

/**
 * Una llamada al borde con el contexto de la sesión (el riel la pone: cookie en la web, Bearer en Desk).
 * `key` es la `Idempotency-Key` de la escritura: la misma en cada reintento de un intento.
 */
export type WorkspaceAgentsSend = (
  context: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  key?: string,
) => Promise<{ status: number; body?: unknown }>;

export type WorkspaceAgentsFile = { path: string; oid: string; mode?: string };
export type WorkspaceAgentsTree = { commit: string | null; files: WorkspaceAgentsFile[] };
export type WorkspaceAgentsSeed = {
  /** `seeded`, `already_populated`, `template_empty` (enumeración abierta). */
  status: string;
  commit: string | null;
  files_seeded: number;
  /** El repo de plantilla que eligió el servidor (`null` si no vino). */
  template_repo: string | null;
};

export type WorkspaceAgentsAnswer<T> =
  | { kind: "ok"; value: T }
  /** La ruta o el servicio aún no contesta: se reintenta más tarde. */
  | { kind: "not_yet" }
  /** Ese archivo no existe en el repo. */
  | { kind: "missing" }
  | { kind: "forbidden"; code: string }
  | { kind: "error"; code: string };

const WORKSPACE = /^[A-Za-z0-9_-]{1,128}$/;
const NOT_YET_STATUS = new Set([429, 501, 502, 503, 504]);
const NOT_YET_DETAIL = new Set(["unavailable", "session_not_in_set"]);

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const codeOf = (body: unknown): string | null => {
  const b = record(body);
  const code = b?.code ?? b?.detail;
  return typeof code === "string" && code ? code : null;
};

export const workspaceAgentsPath = (workspace: string, action: "files" | "file" | "seed") =>
  `/v1/workspaces/${encodeURIComponent(workspace)}/agents/${action}`;

async function call<T>(
  send: WorkspaceAgentsSend,
  context: string,
  workspace: string,
  method: "GET" | "POST",
  path: string,
  read: (body: unknown) => T,
  body?: unknown,
  key?: string,
): Promise<WorkspaceAgentsAnswer<T>> {
  if (!context || !WORKSPACE.test(workspace)) return { kind: "error", code: "invalid_workspace_scope" };
  let reply: { status: number; body?: unknown };
  try {
    reply = await send(context, method, path, body, key);
  } catch (e) {
    const detail = typeof record(e)?.detail === "string" ? String(record(e)?.detail) : "";
    // Sin red o con el contexto todavía cargando: se vuelve a intentar.
    if (!detail || NOT_YET_DETAIL.has(detail)) return { kind: "not_yet" };
    return { kind: "error", code: detail };
  }
  const code = codeOf(reply.body);
  if (reply.status >= 200 && reply.status < 300) {
    try {
      return { kind: "ok", value: read(reply.body) };
    } catch {
      return { kind: "error", code: "invalid_reply" };
    }
  }
  if (reply.status === 404) return code === "not_found" ? { kind: "missing" } : { kind: "not_yet" };
  if (NOT_YET_STATUS.has(reply.status)) return { kind: "not_yet" };
  // 401 es la sesión, no el rol: no se presenta como «tu rol no lo permite».
  if (reply.status === 401) return { kind: "error", code: code ?? "session_expired" };
  if (reply.status === 403) return { kind: "forbidden", code: code ?? "http_403" };
  return { kind: "error", code: code ?? `http_${reply.status}` };
}

/** Lo que hay en `main` del repo `.agents/` del workspace. `commit` null: todavía vacío. */
export function workspaceAgentsFiles(send: WorkspaceAgentsSend, context: string, workspace: string) {
  return call(send, context, workspace, "GET", workspaceAgentsPath(workspace, "files"), (body) => {
    const b = record(body);
    if (!b || !Array.isArray(b.files)) throw new Error("bad_files");
    const files = b.files.flatMap((f): WorkspaceAgentsFile[] => {
      const row = record(f);
      if (!row || typeof row.path !== "string" || typeof row.oid !== "string") return [];
      return [{ path: row.path, oid: row.oid, ...(typeof row.mode === "string" ? { mode: row.mode } : {}) }];
    });
    return { commit: typeof b.commit === "string" ? b.commit : null, files } satisfies WorkspaceAgentsTree;
  });
}

/** Base64 → texto UTF-8. Sin `TextDecoder` (algunos motores de React Native) se decodifica por `%XX`. */
function decodeBase64Utf8(content: string): string {
  const raw = atob(content);
  if (typeof TextDecoder !== "undefined") {
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  let escaped = "";
  for (let i = 0; i < raw.length; i++) escaped += `%${raw.charCodeAt(i).toString(16).padStart(2, "0")}`;
  return decodeURIComponent(escaped);
}

/** Un archivo de texto del repo `.agents/` (UTF-8). */
export function readWorkspaceAgentsFile(send: WorkspaceAgentsSend, context: string, workspace: string, path: string) {
  const url = `${workspaceAgentsPath(workspace, "file")}?path=${encodeURIComponent(path)}`;
  return call(send, context, workspace, "GET", url, (body) => {
    const b = record(body);
    if (!b || typeof b.content !== "string") throw new Error("bad_file");
    return b.encoding === "base64" || b.encoding === undefined ? decodeBase64Utf8(b.content) : b.content;
  });
}

/**
 * Siembra idempotente de un paquete (owner/admin; hoy `workspaces` solo acepta `business`). `key`
 * identifica el intento de instalación: quien reintenta porque se perdió la respuesta manda la misma.
 */
export function seedWorkspaceAgents(send: WorkspaceAgentsSend, context: string, workspace: string, key?: string, template = "business") {
  return call(send, context, workspace, "POST", workspaceAgentsPath(workspace, "seed"), (body) => {
    const b = record(body);
    if (!b || typeof b.status !== "string") throw new Error("bad_seed");
    return {
      status: b.status,
      commit: typeof b.commit === "string" ? b.commit : null,
      files_seeded: typeof b.files_seeded === "number" ? b.files_seeded : 0,
      template_repo: typeof b.template_repo === "string" ? b.template_repo : null,
    } satisfies WorkspaceAgentsSeed;
  }, { template }, key);
}
