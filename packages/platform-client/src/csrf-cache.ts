/**
 * Caché del `X-CSRF-Token` del borde `/v1`: solo en memoria (jamás `localStorage` ni
 * `sessionStorage`), por origen normalizado, con TTL conservador y singleflight: varias
 * escrituras en paralelo piden `GET /v1/identity/csrf` una sola vez.
 *
 * Un `401` limpia el origen; un `403 csrf_failed` invalida el token, pide uno fresco una sola
 * vez y reintenta la misma petición (misma `Idempotency-Key`, porque `send` reusa sus cabeceras)
 * siempre que el cuerpo se pueda reenviar. Nunca se reintenta otro `403` ni un `ReadableStream`.
 */

export const CSRF_TTL_MS = 300_000;

type Entry = { token?: string; expiresAt: number; inflight?: Promise<string> };
const entries = new Map<string, Entry>();

export function csrfOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return origin.trim().replace(/\/+$/, "").toLowerCase();
  }
}

/** Olvida el token de un origen (o de todos): logout, `401` y aislamiento entre pruebas. */
export function clearCsrfCache(origin?: string): void {
  if (origin === undefined) entries.clear();
  else entries.delete(csrfOrigin(origin));
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export type CsrfOptions = {
  /** Pide un token fresco a `identity/csrf`; lanza si falla o es inválido. */
  load: () => Promise<string>;
  signal?: AbortSignal;
  /** Reloj inyectable para pruebas. */
  now?: () => number;
};

/** El token vigente del origen; una sola petición en vuelo aunque lo pidan varios. */
export function csrfToken(origin: string, options: CsrfOptions): Promise<string> {
  const key = csrfOrigin(origin);
  const now = (options.now ?? Date.now)();
  const hit = entries.get(key);
  if (hit?.token && hit.expiresAt > now) return abortable(Promise.resolve(hit.token), options.signal);
  if (hit?.inflight) return abortable(hit.inflight, options.signal);
  const entry: Entry = { expiresAt: 0 };
  entry.inflight = options
    .load()
    .then((token) => {
      // Si el origen se limpió mientras tanto, el token no se guarda.
      if (entries.get(key) === entry) {
        entry.token = token;
        entry.expiresAt = (options.now ?? Date.now)() + CSRF_TTL_MS;
      }
      return token;
    })
    .finally(() => {
      entry.inflight = undefined;
      if (!entry.token && entries.get(key) === entry) entries.delete(key);
    });
  entries.set(key, entry);
  return abortable(entry.inflight, options.signal);
}

export type CsrfOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown };
export type CsrfFailure = { status: number; code: string | null } | null;

export type CsrfRequest<T> = CsrfOptions & {
  origin: string;
  /** Hace la petición con el token (o `null` si `optional` y no se pudo pedir). */
  send: (token: string | null) => Promise<T>;
  /** Estado y `code` de un fallo del borde, si el resultado lo es. */
  classify: (outcome: CsrfOutcome<T>) => CsrfFailure | Promise<CsrfFailure>;
  /** `false` si el cuerpo ya se consumió o es un `ReadableStream`. */
  retryable: boolean;
  /** Si pedir el token falla, enviar sin él en vez de lanzar. */
  optional?: boolean;
};

export async function csrfRequest<T>(req: CsrfRequest<T>): Promise<T> {
  const token = async (): Promise<string | null> => {
    try {
      return await csrfToken(req.origin, req);
    } catch (error) {
      if (req.optional && !req.signal?.aborted) return null;
      throw error;
    }
  };
  const run = async (t: string | null): Promise<CsrfOutcome<T>> => {
    try {
      return { ok: true, value: await req.send(t) };
    } catch (error) {
      return { ok: false, error };
    }
  };
  const settle = (outcome: CsrfOutcome<T>): T => {
    if (outcome.ok) return outcome.value;
    throw outcome.error;
  };
  const first = await token();
  let outcome = await run(first);
  const failure = await req.classify(outcome);
  if (failure?.status === 401) clearCsrfCache(req.origin);
  else if (failure?.status === 403 && failure.code === "csrf_failed" && req.retryable && first !== null) {
    clearCsrfCache(req.origin);
    req.signal?.throwIfAborted();
    const fresh = await token();
    outcome = await run(fresh);
    if ((await req.classify(outcome))?.status === 401) clearCsrfCache(req.origin);
  }
  return settle(outcome);
}

/** ¿El cuerpo se puede mandar dos veces? Un `ReadableStream` ya se consumió. */
export function isReplayableBody(body: unknown): boolean {
  return !(typeof ReadableStream !== "undefined" && body instanceof ReadableStream);
}
