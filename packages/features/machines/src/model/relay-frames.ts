import type { MachineState } from "../../../../platform-client/src/machine.ts";
import { type RecoveryBoundary } from "./event-recovery.ts";

export type RelayAdmission = { url: string; ticket: string; protocol?: string; session_expires_at?: string | null };

export type RelayConfig = {
  /** Origen del relay: `relay.example`, `https://relay.example` o `wss://relay.example`. */
  endpoint: string;
  computerId: string;
  /** El relay revocó la sesión (4003): el cliente vuelve a iniciar sesión. */
  onUnauthorized?: () => void;
  /** Antes de cada reconexión: un upgrade fallido no trae cuerpo, así que el cliente pregunta a la API por qué. False para. */
  beforeReconnect?: () => Promise<boolean>;
  /**
   * Los contratos de motor que este cliente habla (`?contracts=`): con otro, el
   * relay no reenvía ni contesta del espejo (`version_mismatch`).
   */
  contracts?: readonly string[];
  /**
   * El relay acepta renovar dentro del canal (`machines.session.renew` anunciada): con ticket, antes de
   * `session_expires_at` manda `{type:"auth", ticket}` por el mismo socket. Sin respuesta o con error,
   * se reabre con un ticket nuevo, como sin la capacidad.
   */
  renewInChannel?: () => boolean;
  /**
   * Por qué no abrió un upgrade fallido (sin cuerpo en el navegador):
   * `license_required` para la sesión hasta `retry()`; `null` reintenta como siempre.
   */
  probe?: () => Promise<Blocked | null>;
  /** Generador [0, 1) para jitter determinista en pruebas; por defecto `Math.random`. */
  random?: () => number;
  /** Tiempo mínimo abierto (ms) antes de reiniciar el backoff de reconexión; por defecto `STABLE_SESSION_MS`. */
  stableSessionMs?: number;
  /** Si la superficie está oculta (p. ej. pestaña en segundo plano): sube la espera al techo del backoff. */
  isHidden?: () => boolean;
} & (
  | { getToken: () => string | Promise<string>; getAdmission?: never }
  | { getAdmission: () => Promise<RelayAdmission>; getToken?: never }
);

/** Lo que detiene la sesión sin reintentar sola: la persona no tiene Danil de pago (computers#22). */
/**
 * `license_required`: sin licencia (hasta «Reintentar»). `machine_stopped`: la VM está apagada (409 del ticket); solo una
 * acción de la persona la enciende y llama a `retry()`. `machine_unreachable`: la máquina está desconectada (409 del
 * ticket); la flota reintenta cuando `/v1/machines` la vuelve a ver `online`, o con «Reintentar».
 */
export type Blocked = "license_required" | "machine_stopped" | "machine_unreachable";

/** Lo que el relay sabe del motor por su último `hello` (`{"type":"engine"}`). */
export type EngineInfo = { contract: string | null; host_version: string | null; service_features?: readonly string[] };

export type RelayFailure = { code?: string; message_key?: string; detail?: unknown; what?: unknown };

/** Una lectura que el relay contestó desde su copia con la computadora apagada. */
export type Cached = { updated_at: string | number };

/** `deferred`: la máquina estaba apagada y el relay guardó la acción para aplicarla al conectarse. */
export type CallResult = { value: unknown; cached: Cached | null; deferred?: { queued_at: string } | null };

/** Una acción aplazada en la cola del relay (`{"type":"deferred"}`). */
export type DeferredAction = { id: string; command: string; workspace: string | null; folder: string | null; args: unknown; queued_at: string };

/**
 * La cola de la máquina para esta persona, al abrir la sesión y cada vez que
 * cambia; `done`, las que acaban de salir (`applied`, `discarded`, `expired`).
 */
export type DeferredFrame = { actions: DeferredAction[]; done: { id: string; outcome: string }[] };

/** Una intención durable encolada en el relay (`{"type":"outbound"}`). */
export type OutboundIntent = {
  id: string;
  client_message_id: string;
  command: string;
  workspace: string | null;
  status: "queued" | "dispatched";
  queued_at: string;
};

export type OutboundFrame = {
  items: OutboundIntent[];
  done: { id: string; client_message_id: string; outcome: "delivered" | "failed"; error?: RelayFailure }[];
};

export type EventsPage = {
  cursor: number | null;
  gap?: boolean;
  replay?: boolean;
  /** Local subscription identity; never sent to the relay. */
  replayId?: string;
  runtime?: string;
  recovery?: RecoveryBoundary | { id: string; failed: true };
  /** `workspace`: el del evento, para que el relay lo filtre por los vínculos de cada cuenta; `null` si no es de uno. */
  events?: { name: string; payload: unknown; workspace?: string | null; seq?: number }[];
};

export type SocketLike = {
  readyState: number;
  protocol?: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};

export type SocketFactory = (url: string, protocols?: string[]) => SocketLike;

export const SUBPROTOCOL = "danil.computers.v1";

export const MACHINE_SESSION_PROTOCOL = "danil.machine-session.v1";

export const OPEN = 1;

export const BACKOFF = [500, 1000, 2000, 5000, 10000, 20000, 30000, 60000];

/** Tiempo mínimo con el socket abierto antes de reiniciar el backoff (evita reseteos por flapping). */
export const STABLE_SESSION_MS = 10_000;

const TRANSIENT_TICKET_CONFLICT_CODES = ["operation_in_progress", "ticket_already_issued"] as const;

export const TRANSIENT_CONFLICT_MAX_RETRIES = 5;

export const MAX_RETRY_AFTER_MS = 120_000;

/** Un ping cada 10 s; sin ningún frame en `MISSED_PINGS` vueltas, el socket está muerto (20–30 s, no 60–80 s). */
export const PING_EVERY = 10_000;

export const MISSED_PINGS = 2;

/** Al volver a la ventana, el socket abierto debe contestar un ping en este plazo. */
export const PROBE_DEADLINE = 5_000;

/** Un handshake que no abre en este plazo se cierra: retiene los demás al mismo host (RFC 6455 § 4.1). */
export const CONNECT_DEADLINE = 10_000;

/** Una lectura o una acción con la máquina encendida. */
export const CALL_TIMEOUT = 180_000;

export const REPLACED = 4001;

export const REVOKED = 4003;

/** Cuánto antes de `session_expires_at` se cambia de ticket. */
export const ADMISSION_RENEW_BEFORE = 10_000;

/** Cuánto se espera la respuesta `auth` del relay a una renovación en el canal antes de reabrir. */
export const ADMISSION_RENEW_WAIT = 4_000;

export const TICKET_CONTEXT_REVOKED = 4008;

/** Cuánto antes de vencer se manda el token nuevo (`auth`), y cada cuánto se reintenta si aún no hay otro. */
export const RENEW_BEFORE = 45_000;

export const RENEW_RETRY = 10_000;

const CONTRACT = /^[A-Za-z0-9._-]{1,64}$/;

export function sessionUrl(endpoint: string, computerId: string, contracts: readonly string[] = []): string {
  const base = /^[a-z]+:\/\//i.test(endpoint) ? endpoint : `wss://${endpoint}`;
  const url = new URL(base.replace(/^http/i, "ws"));
  // Hasta 16 y con la forma que acepta el relay: una lista mal formada la ignoraría entera.
  const known = [...new Set(contracts.map((c) => c.trim()).filter((c) => CONTRACT.test(c)))].slice(0, 16);
  const query = known.length ? `?contracts=${known.map(encodeURIComponent).join(",")}` : "";
  // `origin` de whatwg-url no da `ws:`/`wss:` en todos los entornos: se arma a mano.
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}/v1/computers/${encodeURIComponent(computerId)}/session${query}`;
}

/** El `exp` de un JWT en ms de época, o `null` si no se lee (el relay solo lo usa para cerrar con 4005). */
export function tokenExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return typeof json?.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

export const timeOf = (v: unknown): number | null => {
  const at = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/** Un UUID v4 para el `id` de un `call`: reintentar con el mismo no repite la acción. */
export function requestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (typeof c?.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type Pending = {
  history: boolean;
  message: string;
  /** El socket por el que salió; `null` si aún espera a que abra uno. */
  on: SocketLike | null;
  /** Época de admisión con la que salió; si ya avanzó al llegar `workspace_forbidden`, se reenvía sin otro ticket. */
  sentEpoch?: number;
  /** Evita bucles: una llamada rechazada con `workspace_forbidden` renueva y reintenta como mucho una vez. */
  retriedWorkspaceForbidden?: boolean;
  /** Esperando renovación de admisión antes de reenviar; `onopen` no la duplica. */
  awaitingRefresh?: boolean;
  resolve: (result: CallResult) => void;
  reject: (error: RelayFailure) => void;
  timer: ReturnType<typeof setTimeout>;
};

export const defaultFactory: SocketFactory = (url, protocols) => {
  const Socket = (globalThis as unknown as { WebSocket?: new (url: string, protocols?: string[]) => SocketLike }).WebSocket;
  if (!Socket) throw new Error("WebSocket is not available: pass a SocketFactory");
  return new Socket(url, protocols);
};

/** `cached.updated_at` en ms de época, o null si no se entiende. */
export function cachedAt(cached: Cached | null): number | null {
  if (!cached) return null;
  const at = typeof cached.updated_at === "number" ? cached.updated_at : Date.parse(cached.updated_at);
  if (!Number.isFinite(at)) return null;
  return at < 1e12 ? at * 1000 : at;
}

export type TicketAdmissionReply =
  | { kind: "unauthorized"; retryAfter?: string }
  | { kind: "license"; retryAfter?: string }
  | { kind: "missing"; retryAfter?: string }
  | { kind: "unavailable"; status: number; retryAfter?: string }
  | { kind: "no_account"; retryAfter?: string }
  | { kind: "error"; status: number | null; code?: string; retryAfter?: string };

export type AdmissionFailure =
  | { kind: "blocked"; code: Blocked; detail?: string }
  | { kind: "retry"; code: string; retryAfterMs?: number; maxRetries?: number };

/** Convierte un `Retry-After` (segundos enteros o fecha HTTP) a milisegundos. */
export function parseRetryAfterMs(value: string | null | undefined, now: () => number = Date.now): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? Math.max(0, at - now()) : undefined;
}

/** Backoff con equal jitter (`[step/2, step]`) y piso acotado por `retryAfterMs`. */
export function reconnectDelayMs(attempt: number, retryAfterMs?: number | null, random: () => number = Math.random): number {
  const step = BACKOFF[Math.min(Math.max(0, attempt), BACKOFF.length - 1)];
  const r = Math.min(1, Math.max(0, random()));
  const base = Math.round(step / 2 + r * (step / 2));
  if (typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    const floor = Math.min(MAX_RETRY_AFTER_MS, Math.ceil(retryAfterMs));
    const spread = Math.min(1_000, Math.round(floor * 0.2));
    return Math.max(base, floor + Math.round(r * spread));
  }
  return base;
}

/** Qué hace la sesión sin ticket: detenerse (con el estado que deja) o reintentar; `bounded`, la racha de reintentos acotados. */
export type AdmissionStep = { blocked: Blocked | null; state?: MachineState; retryAfterMs?: number; bounded: number };

export function admissionStep(error: unknown, bounded: number): AdmissionStep {
  const err = error as { kind?: unknown; code?: unknown; retryAfterMs?: unknown; maxRetries?: unknown } | null;
  const code = err?.code;
  if (err?.kind !== "retry") {
    // VM apagada: no se reintenta en bucle. Queda detenida hasta que una acción la encienda y llame a `retry()`.
    if (code === "machine_stopped") return { blocked: "machine_stopped", state: "stopped", bounded: 0 };
    // Sin licencia, o la máquina desconectada: tampoco se pide otro ticket en bucle (cada 10 s). La flota
    // reabre la sesión con «Reintentar» o cuando `/v1/machines` vuelve a ver la máquina `online`.
    if (code === "license_required") return { blocked: "license_required", bounded: 0 };
    if (code === "machine_unreachable" || code === "not_remotely_startable" || err?.kind === "blocked") return { blocked: "machine_unreachable", state: "offline", bounded: 0 };
  }
  const retryAfterMs = typeof err?.retryAfterMs === "number" && Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0 ? err.retryAfterMs : undefined;
  const maxRetries = typeof err?.maxRetries === "number" && Number.isFinite(err.maxRetries) && err.maxRetries >= 0 ? err.maxRetries : undefined;
  if (maxRetries === undefined) return { blocked: null, retryAfterMs, bounded: 0 };
  if (bounded + 1 > maxRetries) return { blocked: "machine_unreachable", state: "offline", bounded: 0 };
  return { blocked: null, retryAfterMs, bounded: bounded + 1 };
}

/** Clasifica fallos de `POST /v1/machines/:id/tickets` en bloqueo o reintento acotado. */
export function classifyTicketAdmissionFailure(reply: TicketAdmissionReply, now: () => number = Date.now): AdmissionFailure {
  const retryAfterMs = parseRetryAfterMs(reply.retryAfter, now);
  const retry = (code: string, maxRetries?: number): AdmissionFailure => ({
    kind: "retry",
    code,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(maxRetries !== undefined ? { maxRetries } : {}),
  });
  switch (reply.kind) {
    case "license":
      return { kind: "blocked", code: "license_required" };
    case "missing":
      return { kind: "blocked", code: "machine_unreachable", detail: "machine_not_found" };
    case "no_account":
      return { kind: "blocked", code: "machine_unreachable", detail: "no_account" };
    case "unauthorized":
      return retry("unauthorized");
    case "unavailable":
      return retry("machines_unavailable");
    case "error": {
      const { status, code } = reply;
      // El borde dio un ticket para un relay que no es el nuestro: pedir otro trae la misma URL (P1-8).
      if (code === "invalid_admission_url") return { kind: "blocked", code: "machine_unreachable", detail: code };
      if (status === 409) {
        if (code === "machine_stopped") return { kind: "blocked", code: "machine_stopped" };
        if (code === "machine_unreachable") return { kind: "blocked", code: "machine_unreachable" };
        if (code && (TRANSIENT_TICKET_CONFLICT_CODES as readonly string[]).includes(code)) {
          return retry(code, TRANSIENT_CONFLICT_MAX_RETRIES);
        }
        return { kind: "blocked", code: "machine_unreachable", detail: code ?? "conflict" };
      }
      if (status === 403) {
        if (code === "license_required") return { kind: "blocked", code: "license_required" };
        if (code === "csrf_failed") return retry("csrf_failed");
        return { kind: "blocked", code: "machine_unreachable", detail: code ?? "forbidden" };
      }
      if (status === 401) return retry("unauthorized");
      if (status === 429 || (status !== null && status >= 500) || status === null || status === 408) {
        const transientCode = code === "machine_unreachable" || code === "machine_stopped" ? undefined : code;
        return retry(transientCode ?? (status === 429 ? "rate_limited" : "machines_unavailable"));
      }
      return { kind: "blocked", code: "machine_unreachable", detail: code ?? `http_${status}` };
    }
    default: {
      const _exhaustive: never = reply;
      return _exhaustive;
    }
  }
}
