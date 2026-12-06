/**
 * Subidas multiparte de archivos de tareas (`workspaces`, contrato
 * `terminus-workspace` `docs/plans/2026-11-29-archivos-sin-limite.md`). El
 * borde solo ve cuerpos JSON pequeños: los bytes van directo a S3 con las URL
 * prefirmadas de cada parte (`putUploadPart`). Sin tope de tamaño: solo cuenta
 * la cuota de disco del plan, y ese error lo da el motor de la máquina.
 *
 * Toda ruta lleva `X-Danil-Workspace` igual al id de la ruta: lo pone el
 * transporte (la web en `web-session-contexts.ts`, Desk en Rust) a partir de
 * `uploadWorkspaceOf`, para que no haya un encabezado que contradiga la ruta.
 */
import { TASK_UPLOADS_ORIGIN } from "./upload-origin.ts";
import { edgeFetch, edgeUntil, nextDelay, type EdgeMethod, type EdgeReply } from "./client.ts";
import { sessionWorkspaceCatalog, type Workspace } from "./workspaces.ts";

export type Upload = { id: string; name: string; size: number; part_size: number; part_count: number; expires_at: string };
export type UploadPartUrl = { part_number: number; url: string; expires_at: string };
export type UploadedPart = { part_number: number; etag: string; size: number };
export type UploadedFile = { name: string; size: number; url: string; expires_at: string };
export type UploadState = { upload: Upload; parts: UploadedPart[] };

/** El transporte del borde con la sesión de la tarea ya puesta (`X-Danil-Session`). */
export type UploadSend = <T = unknown>(method: EdgeMethod, path: string, body?: unknown, idempotencyKey?: string) => Promise<EdgeReply<T>>;

/** La ruta de creación todavía no existe en el servidor (404/501/503): la regla 10 dice esperar, no fallar en rojo. */
export class UploadsUnavailable extends Error {
  readonly detail = "uploads_unavailable";
  constructor() { super("uploads_unavailable"); }
}

/** `complete` vio partes que faltan en S3 (`409 upload_incomplete`). */
export class UploadIncomplete extends Error {
  readonly detail = "upload_incomplete";
  readonly missing: number[];
  constructor(missing: number[]) { super("upload_incomplete"); this.missing = missing; }
}

/** El rechazo de una ruta de subida: `detail` es el `code` del `problem+json`. */
export type UploadRefusal = { detail: string; status: number };

const ACCOUNT_ID = /^[1-9][0-9]{0,18}$/;
/** El id opaco de la subida viaja en un segmento de ruta: sin `/`, `%` ni query (lo exige el transporte). */
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,8192}$/;
const UPLOAD_PATH = /^\/v1\/workspaces\/([1-9][0-9]{0,18})\/uploads(?:\/[A-Za-z0-9_-]{1,8192}(?:\/(?:parts|complete))?)?$/;

/** El workspace de una ruta de subidas, para el encabezado `X-Danil-Workspace`; `null` si no es una. */
export function uploadWorkspaceOf(path: string): string | null {
  return UPLOAD_PATH.exec(path.split("?")[0])?.[1] ?? null;
}

/** Si `(method, path)` es una de las cinco rutas de subida. */
export function isUploadRoute(method: string, path: string): boolean {
  const m = /^\/v1\/workspaces\/[1-9][0-9]{0,18}\/uploads(\/[A-Za-z0-9_-]{1,8192})?(\/(parts|complete))?$/.exec(path);
  if (!m) return false;
  const [, id, tail] = m;
  if (!id) return method === "POST";
  if (!tail) return method === "GET" || method === "DELETE";
  return method === "POST";
}

const codeOf = (reply: EdgeReply) => {
  const code = (reply.body as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : `http_${reply.status}`;
};
const refusal = (reply: EdgeReply): UploadRefusal => ({ detail: codeOf(reply), status: reply.status });

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Las cinco rutas de un workspace. `createBudgetMs` es cuánto se espera a que
 * la creación aparezca (404/501/503 sin importar el `code`) antes de decir
 * «todavía no disponible».
 */
export function uploadsClient(send: UploadSend, workspace: string, options: { createBudgetMs?: number; minDelayMs?: number } = {}) {
  if (!ACCOUNT_ID.test(workspace)) throw new Error("invalid_workspace_scope");
  const base = `/v1/workspaces/${workspace}/uploads`;
  const one = (id: string) => {
    if (!UPLOAD_ID.test(id)) throw { detail: "upload_not_found", status: 404 } satisfies UploadRefusal;
    return `${base}/${id}`;
  };
  const transport = { send: (<T>(method: EdgeMethod, path: string, body?: unknown, key?: string) => send<T>(method, path, body, key)) as typeof edgeFetch };
  const patience = (signal?: AbortSignal) => ({ signal, retryBudgetMs: 60_000, minDelayMs: options.minDelayMs });
  const until = async <T>(method: EdgeMethod, path: string, body: unknown, signal?: AbortSignal) => {
    try {
      return await edgeUntil<T>(method, path, body, patience(signal), transport);
    } catch (error) {
      if (error && typeof error === "object" && "status" in error && "detail" in error) {
        throw { detail: String((error as UploadRefusal).detail), status: Number((error as UploadRefusal).status) } satisfies UploadRefusal;
      }
      throw error;
    }
  };

  return {
    async create(input: { name: string; size: number; content_type?: string }, signal?: AbortSignal): Promise<Upload> {
      const budget = options.createBudgetMs ?? 20_000;
      const deadline = Date.now() + budget;
      const key = crypto.randomUUID();
      const body = { name: input.name, size: input.size, ...(input.content_type ? { content_type: input.content_type } : {}) };
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        let reply: EdgeReply<{ upload?: Upload }> | null = null;
        try {
          reply = await send<{ upload?: Upload }>("POST", base, body, key);
        } catch (error) {
          // Sin red o sin sesión: lo de sin red se reintenta; lo demás sube tal cual.
          if ((error as { detail?: unknown } | null)?.detail !== "unavailable") throw error;
        }
        if (reply && reply.status >= 200 && reply.status < 300) {
          const upload = readUpload(reply.body?.upload);
          if (!upload) throw { detail: "invalid_upload_reply", status: reply.status } satisfies UploadRefusal;
          return upload;
        }
        if (reply && ![404, 429, 501, 503].includes(reply.status)) throw refusal(reply);
        const wait = nextDelay(attempt, reply?.retry_after_ms, options.minDelayMs ?? 1000);
        if (Date.now() + wait > deadline) throw new UploadsUnavailable();
        await sleep(wait, signal);
      }
    },
    async parts(id: string, partNumbers: number[], signal?: AbortSignal): Promise<UploadPartUrl[]> {
      const reply = await until<{ parts?: unknown }>("POST", `${one(id)}/parts`, { part_numbers: partNumbers }, signal);
      const list = Array.isArray(reply.body?.parts) ? reply.body.parts : [];
      return list.flatMap((p): UploadPartUrl[] => {
        const r = p as Partial<UploadPartUrl> | null;
        return r && Number.isSafeInteger(r.part_number) && typeof r.url === "string" && r.url.startsWith("https://")
          ? [{ part_number: r.part_number!, url: r.url, expires_at: typeof r.expires_at === "string" ? r.expires_at : "" }]
          : [];
      });
    },
    /** `null` si la subida ya no existe (venció o se abortó). */
    async status(id: string, signal?: AbortSignal): Promise<UploadState | null> {
      try {
        const reply = await until<{ upload?: unknown; parts?: unknown }>("GET", one(id), undefined, signal);
        const upload = readUpload(reply.body?.upload);
        if (!upload) return null;
        const parts = (Array.isArray(reply.body?.parts) ? reply.body.parts : []).flatMap((p): UploadedPart[] => {
          const r = p as Partial<UploadedPart> | null;
          return r && Number.isSafeInteger(r.part_number) && Number.isSafeInteger(r.size)
            ? [{ part_number: r.part_number!, etag: typeof r.etag === "string" ? r.etag : "", size: r.size! }]
            : [];
        });
        return { upload, parts };
      } catch (error) {
        if ((error as UploadRefusal | null)?.status === 404) return null;
        throw error;
      }
    },
    async complete(id: string, signal?: AbortSignal): Promise<UploadedFile> {
      // Un 409 no lo reintenta `edgeUntil`: se lee aquí para saber qué partes faltan.
      const reply = await send<{ file?: unknown; code?: unknown; missing?: unknown }>("POST", `${one(id)}/complete`, {}, crypto.randomUUID()).catch(() => null);
      if (reply?.status === 409 && reply.body?.code === "upload_incomplete") {
        const missing = Array.isArray(reply.body.missing) ? reply.body.missing.filter((n): n is number => Number.isSafeInteger(n)) : [];
        throw new UploadIncomplete(missing);
      }
      const done = reply && reply.status >= 200 && reply.status < 300 ? reply : await until<{ file?: unknown }>("POST", `${one(id)}/complete`, {}, signal);
      const f = done.body?.file as Partial<UploadedFile> | undefined;
      if (!f || typeof f.url !== "string" || !f.url.startsWith("https://") || !Number.isSafeInteger(f.size)) {
        throw { detail: "invalid_upload_reply", status: done.status } satisfies UploadRefusal;
      }
      return { name: typeof f.name === "string" ? f.name : "", size: f.size!, url: f.url, expires_at: typeof f.expires_at === "string" ? f.expires_at : "" };
    },
    async abort(id: string): Promise<void> {
      if (!UPLOAD_ID.test(id)) return;
      await send("DELETE", one(id), undefined, crypto.randomUUID()).catch(() => undefined);
    },
  };
}

export type UploadsClient = ReturnType<typeof uploadsClient>;

function readUpload(value: unknown): Upload | null {
  const u = value as Partial<Upload> | null | undefined;
  if (!u || typeof u.id !== "string" || !UPLOAD_ID.test(u.id) || !Number.isSafeInteger(u.size) || !Number.isSafeInteger(u.part_size) ||
    !Number.isSafeInteger(u.part_count) || u.part_size! < 1 || u.part_count! < 1) return null;
  return { id: u.id, name: typeof u.name === "string" ? u.name : "", size: u.size!, part_size: u.part_size!, part_count: u.part_count!, expires_at: typeof u.expires_at === "string" ? u.expires_at : "" };
}

/** El transporte de una sesión: la web y Desk, por `danil_edge_fetch`. */
export function edgeUploadSend(context: string | null | undefined): UploadSend {
  return <T>(method: EdgeMethod, path: string, body?: unknown, key?: string) => edgeFetch<T>(method, path, body, key, context ?? undefined);
}

/**
 * El id de cuenta (`/v1/workspaces/{id}`) del workspace del motor dentro de la
 * organización de `context`; `null` si la cuenta no lo conoce.
 */
export async function accountWorkspaceOf(context: string | null | undefined, engineWorkspace: string | null | undefined): Promise<string | null> {
  if (!engineWorkspace) return null;
  const rows = await sessionWorkspaceCatalog((ctx, method, path) => edgeFetch(method as EdgeMethod, path, undefined, undefined, ctx || undefined), context ?? "").catch(() => null);
  if (!rows) return ACCOUNT_ID.test(engineWorkspace) ? engineWorkspace : null;
  const ids = rows.flatMap((item) => {
    const row = item as Partial<Workspace> | null;
    if (!row || typeof row.id !== "string" || !ACCOUNT_ID.test(row.id)) return [];
    return row.engine_workspace_id === engineWorkspace || row.id === engineWorkspace ? [row.id] : [];
  });
  const unique = [...new Set(ids)];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * Por qué no entró una parte en S3. `expired`: la URL venció (403) y hay que pedir otra.
 * `detail` es lo que ve la persona: `part_put_<status>`, o `upload_origin_not_allowed`
 * si la URL no es del bucket que deja salir la política de contenido (no se reintenta).
 */
export class PartPutFailure extends Error {
  readonly status: number;
  readonly expired: boolean;
  readonly detail: string;
  readonly permanent: boolean;
  constructor(status: number, detail = `part_put_${status}`) {
    super(detail);
    this.status = status;
    this.expired = status === 403;
    this.detail = detail;
    this.permanent = detail === "upload_origin_not_allowed";
  }
}

/** Si la ventana puede hacer el `PUT` a `url`: solo al bucket de `upload-origin.ts`, que es el que abre la CSP. */
export function uploadUrlAllowed(url: string): boolean {
  try {
    return new URL(url).origin === TASK_UPLOADS_ORIGIN;
  } catch {
    return false;
  }
}

/**
 * Sube una parte a su URL prefirmada con `XMLHttpRequest` (el único que da
 * progreso de subida) y devuelve el `ETag`. Nunca registra la URL: lleva firma.
 * `blob` es un `File.slice()` sin tipo: no manda `Content-Type`, que no entra en la firma.
 */
export function putUploadPart(url: string, blob: Blob, onProgress: (loaded: number) => void, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    // Otro origen lo cortaría la CSP sin decir por qué (status 0, cinco reintentos en rojo).
    if (!uploadUrlAllowed(url)) return reject(new PartPutFailure(0, "upload_origin_not_allowed"));
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    const done = () => signal?.removeEventListener("abort", stop);
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader("ETag");
        if (etag) resolve(etag);
        else reject(new PartPutFailure(0));
      } else reject(new PartPutFailure(xhr.status));
    };
    xhr.onerror = () => { done(); reject(new PartPutFailure(0)); };
    xhr.ontimeout = () => { done(); reject(new PartPutFailure(0)); };
    xhr.onabort = () => { done(); reject(signal?.reason ?? new DOMException("Aborted", "AbortError")); };
    signal?.addEventListener("abort", stop, { once: true });
    xhr.send(blob);
  });
}
