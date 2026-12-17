/**
 * Único dueño de lo que el menú de Conexiones y Configuración › Conectores leen
 * de la red: proveedores OAuth (`providers`), canales y APIs HTTP de mensajería
 * (`messaging`) y las dos listas MCP del motor (`known`, `servers`).
 *
 * Por qué existe: el menú y el catálogo pedían lo mismo por separado, al montar
 * y en cada cambio de contexto, aunque nadie los estuviera mirando. Aquí:
 *
 * - **Nada se pide solo.** Leer la caché (`peek`) nunca toca la red; solo
 *   `ensure` pide, y lo llama quien de verdad pinta la lista (el panel abierto o
 *   el catálogo montado).
 * - **Una clave primitiva por alcance**, `${contextId}|${workspaceId}`. En la
 *   web, sin contexto resuelto no hay clave: ni se pide ni se escribe bajo `"|"`.
 *   En Desk `"|"` es válido: es el motor de esta máquina.
 * - **Una promesa en vuelo por clave y parte** (single-flight) y un TTL de 30 s
 *   con *stale-while-revalidate*: lo viejo se sigue pintando mientras llega lo nuevo.
 * - **Cambiar de clave cancela lo anterior**: `messaging` aborta con
 *   `AbortSignal`; `providers` y MCP no aceptan señal hoy y su resultado se
 *   descarta por secuencia.
 * - **`danil:channels-changed` solo marca `messaging` como `stale`**: el próximo
 *   `ensure` (abrir el panel) lo vuelve a pedir; con todo cerrado no sale nada.
 */
import { createSignal } from "solid-js";
import type { CredentialProvider, ProviderAnswer } from "../../../../platform-client/src/credential-providers.ts";
import {
  listCustomHttpConnectors,
  listMessagingChannels,
  type ConnectedHttpConnector,
  type ConnectedMessagingChannel,
} from "../../../../platform-client/src/messaging-connectors.ts";
import { capabilities } from "../../../../host/src/platform";
import { readProviders } from "./provider-connections";
import { listKnownMcp, listMcpServers } from "./engine-mcp";
import { type Conocido, type Puesto, sinSecretos } from "../screens/ToolsModel";

export const CONNECTIONS_TTL_MS = 30_000;
export const CHANNELS_CHANGED_EVENT = "danil:channels-changed";

export type MessagingConnectorsSnapshot = {
  channels: ConnectedMessagingChannel[];
  httpConnectors: ConnectedHttpConnector[];
};

export type ConnectionsScope = { contextId: string | null; workspaceId: string | null };
export const NO_SCOPE: ConnectionsScope = { contextId: null, workspaceId: null };
/** Igualdad por valor: un objeto nuevo con el mismo alcance no vuelve a disparar nada. */
export const sameScope = (a: ConnectionsScope, b: ConnectionsScope) => a.contextId === b.contextId && a.workspaceId === b.workspaceId;

export type ConnectionsValues = {
  providers: ProviderAnswer<CredentialProvider[]>;
  messaging: MessagingConnectorsSnapshot;
  known: Conocido[];
  servers: Puesto[];
};
export type ConnectionsPart = keyof ConnectionsValues;
export const CONNECTIONS_PARTS: readonly ConnectionsPart[] = ["providers", "messaging", "known", "servers"];

/**
 * - `idle`: nunca se leyó.
 * - `loading`: primera lectura en vuelo, sin valor todavía.
 * - `ready`: valor fresco (dentro del TTL).
 * - `stale`: hay valor, pero venció o alguien lo invalidó; puede estar revalidando.
 * - `error`: la última lectura falló; `value` conserva lo último bueno, si hubo.
 */
export type ConnectionsStatus = "idle" | "loading" | "ready" | "stale" | "error";

export type ConnectionsEntry<T> = {
  status: ConnectionsStatus;
  value: T | null;
  error: unknown;
  /** Hay una lectura en vuelo (también durante `stale`). */
  pending: boolean;
};

/** La lectura falló y no hay nada bueno guardado: no se sabe, que no es «vacío» ni invita a conectar. */
export const unknownAfterError = (entry: ConnectionsEntry<unknown>) => entry.status === "error" && entry.value === null;

export type ConnectionsDeps = {
  readProviders: () => Promise<ProviderAnswer<CredentialProvider[]>>;
  readMessaging: (options: { context: string | null; workspaceId: string | null; signal: AbortSignal }) => Promise<MessagingConnectorsSnapshot>;
  listKnownMcp: () => Promise<Conocido[]>;
  listMcpServers: () => Promise<Puesto[]>;
  /** En Desk el alcance vacío es el motor local; en la web exige contexto. */
  nativeWindow: () => boolean;
  now: () => number;
};

type Slot = {
  status: ConnectionsStatus;
  value: unknown;
  error: unknown;
  fetchedAt: number;
  /** Identidad de la lectura vigente: una respuesta con otra se descarta. */
  seq: number;
  inflight: Promise<void> | null;
  controller: AbortController | null;
  /** Cuántos consumidores con señal esperan la lectura vigente. */
  waiters: number;
  /** Alguien la pidió sin señal: no se cancela por abandono. */
  pinned: boolean;
};

const EMPTY_SNAPSHOT: MessagingConnectorsSnapshot = { channels: [], httpConnectors: [] };

/** La clave del alcance, o `null` si en la web todavía no hay contexto resuelto. */
export function connectionsScopeKey(scope: ConnectionsScope | null | undefined, nativeWindow: boolean): string | null {
  const contextId = scope?.contextId ?? null;
  if (!nativeWindow && !contextId) return null;
  return `${contextId ?? ""}|${scope?.workspaceId ?? ""}`;
}

export function createConnectionsStore(deps: ConnectionsDeps) {
  const slots = new Map<string, Slot>();
  /** Cambia en cada escritura: lo que pinta la caché lo lee para enterarse. */
  const [version, bump] = createSignal(0, { equals: false });
  /** Cambia solo al invalidar: quien está mirando vuelve a llamar `ensure`. */
  const [invalidations, bumpInvalidations] = createSignal(0, { equals: false });
  let seq = 0;

  const slotId = (key: string, part: ConnectionsPart) => `${key}#${part}`;
  const keyOf = (scope: ConnectionsScope | null | undefined) => connectionsScopeKey(scope, deps.nativeWindow());

  function slot(key: string, part: ConnectionsPart): Slot {
    const id = slotId(key, part);
    let s = slots.get(id);
    if (!s) {
      s = { status: "idle", value: null, error: null, fetchedAt: 0, seq: 0, inflight: null, controller: null, waiters: 0, pinned: false };
      slots.set(id, s);
    }
    return s;
  }

  function read(part: ConnectionsPart, key: string, signal: AbortSignal): Promise<unknown> {
    const bar = key.indexOf("|");
    const contextId = key.slice(0, bar) || null;
    const workspaceId = key.slice(bar + 1) || null;
    switch (part) {
      case "providers":
        return deps.readProviders();
      case "messaging":
        return deps.readMessaging({ context: contextId, workspaceId, signal });
      case "known":
        return deps.listKnownMcp();
      case "servers":
        return deps.listMcpServers().then(sinSecretos);
    }
  }

  /**
   * Suelta la lectura en vuelo: `messaging` la aborta de verdad; `providers` y
   * MCP siguen corriendo, pero su respuesta ya no se escribe (otra `seq`).
   */
  function cancel(s: Slot) {
    if (!s.inflight) return;
    s.controller?.abort();
    s.controller = null;
    s.inflight = null;
    s.waiters = 0;
    s.pinned = false;
    s.seq = ++seq;
    s.status = s.value === null ? "idle" : "stale";
  }

  function fetchPart(key: string, part: ConnectionsPart): Slot {
    const s = slot(key, part);
    const mine = ++seq;
    const controller = new AbortController();
    s.seq = mine;
    s.controller = controller;
    s.waiters = 0;
    s.pinned = false;
    s.status = s.value === null ? "loading" : "stale";
    s.error = null;
    s.inflight = read(part, key, controller.signal)
      .then(
        (value) => {
          if (s.seq !== mine) return;
          s.value = value;
          s.status = "ready";
          s.fetchedAt = deps.now();
        },
        (error: unknown) => {
          if (s.seq !== mine) return;
          s.error = error;
          s.status = "error";
          s.fetchedAt = deps.now();
        },
      )
      .finally(() => {
        if (s.seq !== mine) return;
        s.inflight = null;
        s.controller = null;
        s.waiters = 0;
        s.pinned = false;
        bump(0);
      });
    bump(0);
    return s;
  }

  /** Espera hasta que no quede lectura vigente en vuelo (una invalidación puede relevar a otra). */
  async function settle(s: Slot) {
    while (s.inflight) await s.inflight;
  }

  /** Un consumidor con señal deja de esperar: si era el último, la lectura se cancela. */
  function hold(s: Slot, signal: AbortSignal | undefined) {
    if (!signal) {
      s.pinned = true;
      return;
    }
    const mine = s.seq;
    s.waiters++;
    signal.addEventListener(
      "abort",
      () => {
        if (s.seq !== mine || !s.inflight) return;
        s.waiters--;
        if (s.waiters <= 0 && !s.pinned) {
          cancel(s);
          bump(0);
        }
      },
      { once: true },
    );
  }

  /**
   * Pide lo que falte o haya vencido para este alcance y devuelve cuando todo
   * lo pedido llegó. Lo fresco no se repite y lo que ya va en camino se comparte.
   * Sin clave (web sin contexto) no hace nada. Con `signal`, abortarla suelta
   * la espera; la lectura se cancela cuando ya nadie la espera.
   */
  function ensure(
    scope: ConnectionsScope | null | undefined,
    parts: readonly ConnectionsPart[] = CONNECTIONS_PARTS,
    signal?: AbortSignal,
  ): Promise<void> {
    const key = keyOf(scope);
    if (key === null || signal?.aborted) return Promise.resolve();
    const waits: Promise<void>[] = [];
    for (const part of parts) {
      let s = slot(key, part);
      if (!s.inflight) {
        const fresh = s.status === "ready" && deps.now() - s.fetchedAt < CONNECTIONS_TTL_MS;
        if (fresh) continue;
        s = fetchPart(key, part);
      }
      hold(s, signal);
      waits.push(settle(s));
    }
    return Promise.all(waits).then(() => undefined);
  }

  /** Lo que hay en memoria para este alcance, sin tocar la red. Reactivo. */
  function peek<P extends ConnectionsPart>(scope: ConnectionsScope | null | undefined, part: P): ConnectionsEntry<ConnectionsValues[P]> {
    version();
    const key = keyOf(scope);
    const s = key === null ? undefined : slots.get(slotId(key, part));
    if (!s) return { status: "idle", value: null, error: null, pending: false };
    const expired = s.status === "ready" && deps.now() - s.fetchedAt >= CONNECTIONS_TTL_MS;
    return {
      status: expired ? "stale" : s.status,
      value: s.value as ConnectionsValues[P] | null,
      error: s.error,
      pending: s.inflight !== null,
    };
  }

  /**
   * Marca como vencido, sin pedir nada, lo de todos los alcances (o solo las
   * partes indicadas). Lo que estaba en vuelo se suelta: pudo salir antes del
   * cambio. Quien esté mirando (`invalidations`) vuelve a llamar `ensure`.
   */
  function invalidate(parts: readonly ConnectionsPart[] = CONNECTIONS_PARTS) {
    for (const [id, s] of slots) {
      const part = id.slice(id.lastIndexOf("#") + 1) as ConnectionsPart;
      if (!parts.includes(part)) continue;
      cancel(s);
      if (s.status === "ready") s.status = "stale";
      s.fetchedAt = 0;
    }
    bump(0);
    bumpInvalidations(0);
  }

  /** Para pruebas: olvida todo y cancela lo que esté en vuelo. */
  function reset() {
    for (const s of slots.values()) cancel(s);
    slots.clear();
    bump(0);
  }

  return { ensure, peek, invalidate, invalidations, reset, keyOf };
}

export type ConnectionsStore = ReturnType<typeof createConnectionsStore>;

export async function readMessagingConnectorsSnapshot(options: {
  context: string | null;
  workspaceId: string | null;
  signal?: AbortSignal;
}): Promise<MessagingConnectorsSnapshot> {
  const [channels, httpConnectors] = await Promise.all([listMessagingChannels(options), listCustomHttpConnectors(options)]);
  return { channels, httpConnectors: [...httpConnectors].sort((a, b) => a.name.localeCompare(b.name)) };
}

export const emptyMessagingSnapshot = (): MessagingConnectorsSnapshot => EMPTY_SNAPSHOT;

let shared: ConnectionsStore | null = null;
let listening = false;

/** El store de la ventana. El listener de `danil:channels-changed` se registra una sola vez. */
export function connectionsStore(): ConnectionsStore {
  if (!shared) {
    shared = createConnectionsStore({
      readProviders,
      readMessaging: readMessagingConnectorsSnapshot,
      listKnownMcp: () => listKnownMcp<Conocido[]>(),
      listMcpServers: () => listMcpServers<Puesto[]>(),
      nativeWindow: () => capabilities().nativeWindow,
      now: () => Date.now(),
    });
  }
  if (!listening && typeof window !== "undefined") {
    listening = true;
    const store = shared;
    window.addEventListener(CHANNELS_CHANGED_EVENT, () => store.invalidate(["messaging"]));
  }
  return shared;
}
