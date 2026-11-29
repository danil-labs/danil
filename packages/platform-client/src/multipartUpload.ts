/**
 * Subir un archivo grande por partes, directo a S3, y llevarlo a la máquina de
 * la tarea (contrato «Archivos de tareas sin límite», 2026-11-29). Sin red
 * aquí: las rutas, el `PUT` de cada parte y las órdenes del motor llegan por
 * `UploadPorts` y `FetchPorts` (R1), y así se prueban sin navegador.
 *
 * - 4 partes a la vez, 5 reintentos por parte con espera creciente.
 * - Una URL vencida (S3 responde 403) se pide otra vez sin gastar reintento.
 * - Se retoma por `(workspace, nombre, tamaño, lastModified)`: la subida queda
 *   en `store` y `status` dice qué partes ya tiene S3.
 * - Nunca lee el archivo entero: cada parte es un `slice()`.
 * - Cancelar (el `signal`) aborta la subida en el servidor y olvida la clave.
 */
import type { Upload, UploadedFile, UploadPartUrl, UploadState } from "./uploads.ts";

export type UploadSource = { name: string; size: number; type: string; lastModified: number; slice(start: number, end: number): Blob };

export type UploadPorts = {
  create(input: { name: string; size: number; content_type?: string }, signal?: AbortSignal): Promise<Upload>;
  parts(id: string, partNumbers: number[], signal?: AbortSignal): Promise<UploadPartUrl[]>;
  status(id: string, signal?: AbortSignal): Promise<UploadState | null>;
  complete(id: string, signal?: AbortSignal): Promise<UploadedFile>;
  abort(id: string): Promise<void>;
  /** `range` es `[inicio, fin)` del archivo: Desk lo sube desde su motor y no usa `blob`. */
  put(url: string, blob: Blob, onProgress: (loaded: number) => void, signal?: AbortSignal, range?: [number, number]): Promise<string>;
  /** Donde se recuerda la subida para retomarla (`localStorage` en el navegador). */
  store: { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void };
};

export type UploadOptions = {
  signal?: AbortSignal;
  onProgress?: (sent: number, total: number) => void;
  concurrency?: number;
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const URL_MARGIN_MS = 60_000;
const URL_BATCH = 100;

/** La clave con la que se retoma la subida de este archivo en este workspace. */
export const resumeKey = (workspace: string, f: Pick<UploadSource, "name" | "size" | "lastModified">) =>
  `danil.upload:${workspace}:${f.size}:${f.lastModified}:${f.name}`;

/** Lo que mide cada parte: todas `part_size` salvo la última. */
export function partRange(upload: Pick<Upload, "size" | "part_size">, partNumber: number): [number, number] {
  const start = (partNumber - 1) * upload.part_size;
  return [start, Math.min(upload.size, start + upload.part_size)];
}

const isExpired = (error: unknown) => (error as { expired?: unknown } | null)?.expired === true;
const isAbort = (error: unknown, signal?: AbortSignal) => !!signal?.aborted || (error as { name?: unknown } | null)?.name === "AbortError";

function defaultSleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

type Saved = { id: string };

function readSaved(raw: string | null): Saved | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Saved>;
    return typeof value.id === "string" && value.id ? { id: value.id } : null;
  } catch {
    return null;
  }
}

/** Sube `file` y devuelve la URL GET de `complete`. */
export async function uploadMultipart(file: UploadSource, workspace: string, ports: UploadPorts, options: UploadOptions = {}): Promise<UploadedFile> {
  const { signal } = options;
  const sleep = options.sleep ?? defaultSleep;
  const retries = options.retries ?? 5;
  const baseDelay = options.baseDelayMs ?? 500;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const key = resumeKey(workspace, file);

  let upload: Upload | null = null;
  const done = new Map<number, number>();
  const saved = readSaved(ports.store.get(key));
  if (saved) {
    const state = await ports.status(saved.id, signal).catch((e) => { if (isAbort(e, signal)) throw e; return null; });
    // La subida vence a las 24 h (el bucket aborta el multipart): pasada esa hora se empieza otra.
    const vigente = (at: string) => { const t = Date.parse(at); return !Number.isFinite(t) || t - Date.now() > URL_MARGIN_MS; };
    if (state && state.upload.size === file.size && state.upload.part_count >= 1 && vigente(state.upload.expires_at)) {
      upload = state.upload;
      for (const p of state.parts) if (p.size === partSize(state.upload, p.part_number)) done.set(p.part_number, p.size);
    } else ports.store.remove(key);
  }
  if (!upload) {
    upload = await ports.create({ name: file.name, size: file.size, ...(file.type ? { content_type: file.type } : {}) }, signal);
    ports.store.set(key, JSON.stringify({ id: upload.id } satisfies Saved));
  }
  const current = upload;

  const inflight = new Map<number, number>();
  const report = () => {
    let sent = 0;
    for (const n of done.values()) sent += n;
    for (const n of inflight.values()) sent += n;
    options.onProgress?.(Math.min(sent, file.size), file.size);
  };
  report();

  const urls = new Map<number, UploadPartUrl>();
  let pendingUrls: Promise<void> | null = null;
  const fresh = (u: UploadPartUrl | undefined) => {
    if (!u) return false;
    const at = Date.parse(u.expires_at);
    return !Number.isFinite(at) || at - Date.now() > URL_MARGIN_MS;
  };
  async function urlFor(partNumber: number, queue: number[]): Promise<string> {
    for (let round = 0; round < 3; round++) {
      const known = urls.get(partNumber);
      if (fresh(known)) return known!.url;
      if (!pendingUrls) {
        const wanted = [partNumber, ...queue.filter((n) => n !== partNumber && !fresh(urls.get(n)))].slice(0, URL_BATCH);
        pendingUrls = ports.parts(current.id, wanted, signal)
          .then((list) => { for (const u of list) urls.set(u.part_number, u); })
          .finally(() => { pendingUrls = null; });
      }
      await pendingUrls;
    }
    const known = urls.get(partNumber);
    if (known) return known.url;
    throw { detail: "upload_part_url_missing" };
  }

  async function sendPart(partNumber: number, queue: number[]) {
    const [start, end] = partRange(current, partNumber);
    let failures = 0;
    let renewals = 0;
    for (;;) {
      signal?.throwIfAborted();
      const url = await urlFor(partNumber, queue);
      try {
        inflight.set(partNumber, 0);
        await ports.put(url, file.slice(start, end), (loaded) => { inflight.set(partNumber, Math.min(loaded, end - start)); report(); }, signal, [start, end]);
        inflight.delete(partNumber);
        done.set(partNumber, end - start);
        report();
        return;
      } catch (error) {
        inflight.delete(partNumber);
        report();
        if (isAbort(error, signal)) throw error;
        // Reintentar no lo arregla (el archivo cambió, el rango no existe, la URL no es del bucket).
        if ((error as { permanent?: unknown } | null)?.permanent === true) throw error;
        if (isExpired(error)) {
          urls.delete(partNumber);
          // Vencida: otra URL sin gastar reintento, hasta dos veces seguidas.
          if (renewals++ < 2) continue;
        }
        failures++;
        if (failures > retries) throw error;
        await sleep(baseDelay * 2 ** (failures - 1), signal);
      }
    }
  }

  async function sendAll(numbers: number[]) {
    const queue = numbers.filter((n) => !done.has(n));
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) await sendPart(next, queue);
    });
    const results = await Promise.allSettled(workers);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }

  try {
    await sendAll(Array.from({ length: current.part_count }, (_, i) => i + 1));
    for (let round = 0; ; round++) {
      try {
        const uploaded = await ports.complete(current.id, signal);
        ports.store.remove(key);
        return uploaded;
      } catch (error) {
        if ((error as { detail?: unknown } | null)?.detail !== "upload_incomplete" || round >= 2) throw error;
        // S3 manda: se vuelve a leer qué partes tiene y se suben las que faltan.
        const state = await ports.status(current.id, signal);
        if (!state) throw error;
        done.clear();
        for (const p of state.parts) if (p.size === partSize(current, p.part_number)) done.set(p.part_number, p.size);
        await sendAll(Array.from({ length: current.part_count }, (_, i) => i + 1));
      }
    }
  } catch (error) {
    if (isAbort(error, signal)) {
      ports.store.remove(key);
      await ports.abort(current.id);
    }
    throw error;
  }
}

function partSize(upload: Pick<Upload, "size" | "part_size">, partNumber: number) {
  const [start, end] = partRange(upload, partNumber);
  return end - start;
}

/** Lo que devuelve `attachment_fetch_status` (`attachment_url_v1`). */
export type FetchStatus = {
  state: "running" | "done" | "failed" | "cancelled";
  received?: number;
  total?: number;
  path?: string;
  error?: { what?: unknown; detail?: unknown };
};

export type FetchPorts = {
  start(args: { url: string; nombre: string; size?: number; project?: string }): Promise<{ id: string }>;
  status(id: string): Promise<FetchStatus>;
  cancel(id: string): Promise<void>;
};

/** La máquina no pudo traer el archivo: `detail` es el del motor (`disk_quota_exceeded`, `url_not_allowed`…). */
export class FetchFailure extends Error {
  readonly what: unknown;
  readonly detail: string;
  constructor(what: unknown, detail: string) {
    super(detail);
    this.what = what;
    this.detail = detail;
  }
}

/**
 * Pide al motor de la tarea que descargue la URL en `<workspace>/attachments/`
 * y espera la ruta. Cancelar detiene la descarga allá.
 */
export async function fetchToMachine(
  file: { url: string; name: string; size: number },
  project: string | undefined,
  ports: FetchPorts,
  options: { signal?: AbortSignal; onProgress?: (received: number, total: number) => void; pollMs?: number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {},
): Promise<string> {
  const { signal } = options;
  const sleep = options.sleep ?? defaultSleep;
  signal?.throwIfAborted();
  const { id } = await ports.start({ url: file.url, nombre: file.name, size: file.size, ...(project ? { project } : {}) });
  try {
    for (let unknownStreak = 0; ;) {
      const s = await ports.status(id);
      if (s.state === "done" && typeof s.path === "string" && s.path) return s.path;
      if (s.state === "failed" || s.state === "cancelled" || s.state === "done") {
        const detail = typeof s.error?.detail === "string" ? s.error.detail : s.state === "cancelled" ? "fetch_cancelled" : "fetch_failed";
        // Un `unknown_fetch` justo al empezar puede ser un motor que reinició: se reintenta una vez.
        if (detail === "unknown_fetch" && unknownStreak++ < 1) { await sleep(options.pollMs ?? 700, signal); continue; }
        throw new FetchFailure(s.error?.what, detail);
      }
      options.onProgress?.(s.received ?? 0, s.total ?? file.size);
      await sleep(options.pollMs ?? 700, signal);
    }
  } catch (error) {
    if (isAbort(error, signal)) await ports.cancel(id).catch(() => undefined);
    throw error;
  }
}

