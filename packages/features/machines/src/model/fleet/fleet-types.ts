import type { MachineState, SystemId } from "../../../../../platform-client/src/machine.ts";
import { linkedAttention, linkedListing } from "../links.ts";
import type { Blocked, CallResult, DeferredFrame, EngineInfo, EventsPage, RelayAdmission } from "../relay-frames.ts";
import { type Deadlines } from "./deadlines.ts";
import { type StorageLike } from "./slices.ts";
import { type ListedWorkspace } from "./workspace-listing.ts";

export type Row = Record<string, unknown>;

/** `outdated`: su motor habla otro contrato, sabido por el plano de control. `linked`: `null` enseña todos sus workspaces. */
/** `os` solo si se sabe: la tarjeta de la tarea lo lee y, si falta, no inventa un sistema. */
/** `features`: lo que su motor anuncia (`status.service_features`); cada función se enciende por máquina. */
/** `version`: la `host_version` de su último `hello`, según el plano de control; se conserva apagada. */
/** `child`: una máquina hija (Linux en WSL): no está en el registro de la cuenta; si trae `host`, viaja por el relay de esa máquina anfitriona. */
/** `organization`: es el endpoint de la persona en el servidor de una organización y atiende esos workspaces (`organization` de su fila). */
/** `kind` y `organizationId`: lo que dice `GET /v1/machines` (`kind=organization` con su `organization_id`, o `personal`); opcionales. */
export type MachineInfo = {
  id: string;
  name: string;
  wakes: boolean;
  outdated?: boolean;
  linked?: ReadonlySet<string> | null;
  os?: SystemId;
  features?: readonly string[];
  version?: string;
  child?: boolean;
  /** Máquina anfitriona por cuyo relay viaja esta máquina hija (en la web, la PC Windows personal). */
  host?: string;
  organization?: { id: string; workspaces: readonly { id: string; name: string }[] } | null;
  kind?: string | null;
  /** Máquina hospedada de su organización (no la Mac o PC de una persona): sirve los workspaces de la organización. */
  hosted?: boolean;
  organizationId?: string | null;
  context?: string;
};

/** Un workspace que contestó una máquina en `list_workspaces`. */
export type Listed = ListedWorkspace;

/** Si `info` atiende `workspace` por una organización, según su fila. */
export const serves = (info: MachineInfo | undefined, workspace: string): boolean => !!info?.organization?.workspaces.some((w) => w.id === workspace);

/** El endpoint de una organización vive en su servidor, siempre encendido: nunca se enciende desde aquí. */
export const alwaysOn = (info: MachineInfo): boolean => !!info.organization;

/** La fila del plano de control dice `wakeable` para un endpoint (enciende su servidor); la flota no. */
export const normalized = (info: MachineInfo): MachineInfo => {
  const next = alwaysOn(info) && info.wakes ? { ...info, wakes: false } : { ...info };
  if (next.context === "") delete next.context;
  return next;
};

export type Power = "on" | "off" | "starting" | "outdated";

export type Envelope = { context?: string; machine: string; workspace: string | null; command: string; args?: Row };

export type WakeResult = boolean | "not_startable" | { ok: true; admission: RelayAdmission };

/** Lo que la flota usa de una sesión de relay (`RelaySession` de `queries/relay.ts`). */
export type Link = {
  state(): MachineState;
  call(id: string, command: string, workspace: string | null, folder: string | null, args: unknown, timeoutMs?: number): Promise<CallResult>;
  onState(listener: (state: MachineState) => void): () => void;
  onEvents(listener: (page: EventsPage) => void): () => void;
  subscribe(after: number | null): void;
  start(): void;
  close(): void;
  /** Cada `hello` del motor (`{"type":"engine"}`); una sesión de antes no lo tiene. */
  onEngine?(listener: (engine: EngineInfo) => void): () => void;
  /** Detenida sin reintentar sola (`license_required`) hasta `retry()`; una sesión de antes no lo tiene. */
  blocked?(): Blocked | null;
  onBlocked?(listener: (blocked: Blocked | null) => void): () => void;
  retry?(admission?: RelayAdmission, options?: { preserveBackoff?: boolean }): boolean | void;
  /** La sesión terminó definitivamente (revocada, reemplazada o cerrada): el pool la suelta. */
  onClose?(listener: () => void): () => void;
  /** Cada cambio de la cola de acciones aplazadas de la máquina; una sesión de antes no lo tiene. */
  onDeferred?(listener: (frame: DeferredFrame) => void): () => void;
  deferred?(): DeferredFrame;
  /** Cada vez que el socket abre (`true`) o se cae (`false`). */
  onLink?(listener: (open: boolean) => void): () => void;
  /** Si el canal WebSocket con el relay está abierto ahora mismo (incluye sesión espejo offline). */
  connected?(): boolean;
  /** Se cayó el socket y espera otro: una lectura con copia no lo espera. */
  reconnecting?(): boolean;
  /** Al volver a la ventana: reconecta ya, o prueba el socket abierto. */
  kick?(): void;
  /** La página entra al bfcache: suelta el socket; `kick()` lo reabre. */
  pause?(): void;
  /** Renueva la admisión de la sesión abierta (en el canal o por relevo) tras cambiar los workspaces accesibles. */
  refreshAdmission?(): Promise<boolean>;
};

type LivenessKeys = "onLink" | "connected" | "reconnecting" | "kick" | "pause" | "refreshAdmission";

/** Una sesión de relay como enlace de la flota, con su estado leído aparte: hasta que el relay lo diga vale el de la fila. */
export function relayLink(relay: Required<Omit<Link, LivenessKeys>> & Pick<Link, LivenessKeys>, state: Link["state"]): Link {
  return {
    onLink: (listener) => relay.onLink?.(listener) ?? (() => {}),
    connected: () => relay.connected?.() ?? false,
    reconnecting: () => relay.reconnecting?.() ?? false,
    kick: () => relay.kick?.(),
    pause: () => relay.pause?.(),
    refreshAdmission: () => relay.refreshAdmission?.() ?? Promise.resolve(false),
    state,
    call: (id, command, workspace, folder, args, timeout) => relay.call(id, command, workspace, folder, args, timeout),
    onState: (listener) => relay.onState(listener),
    onEvents: (listener) => relay.onEvents(listener),
    onEngine: (listener) => relay.onEngine(listener),
    blocked: () => relay.blocked(),
    onBlocked: (listener) => relay.onBlocked(listener),
    retry: (admission, options) => relay.retry(admission, options),
    onClose: (listener) => relay.onClose(listener),
    onDeferred: (listener) => relay.onDeferred(listener),
    deferred: () => relay.deferred(),
    subscribe: (after) => relay.subscribe(after),
    start: () => relay.start(),
    close: () => relay.close(),
  };
}

export type FleetEvent = { name: string; payload: unknown; seq?: number };

export type FleetConfig = {
  /** La máquina de la ventana (sus ids van sueltos), o `null` en la web. */
  self?: string | null;
  /** Nombre legible de la máquina de la ventana (evita mostrar el id `"local"`). */
  selfName?: () => string;
  connect(info: MachineInfo): Link;
  /** Si este cliente habla el contrato de un motor: `null` si no se sabe. */
  compatible?(contract: string | null): boolean | null;
  /** Enciende una VM por el plano de control; puede devolver el ticket recién emitido para evitar una segunda petición. */
  wake?(machine: string, context?: string, options?: { signal?: AbortSignal }): Promise<WakeResult>;
  storage?: StorageLike | null;
  deadlines?: Partial<Deadlines>;
  /** Una máquina cambió de estado, o se agregó, quitó o renombró. */
  onChange?(machine: string, context?: string): void;
  /** Cambió el estado de la última rebanada de una máquina (`sliceStatuses`): solo para repintarlo. */
  onSlice?(machine: string, context?: string): void;
  /** Eventos de otra máquina, ya con los ids del panel. `gap`: se perdieron algunos y hay que releer. */
  onEvents?(machine: string, events: FleetEvent[], gap: boolean, context?: Pick<EventsPage, "cursor" | "runtime" | "replay" | "replayId">, sessionContext?: string): void;
  /** Cambió la cola de acciones aplazadas de `machine` (se encoló o se aplicó una): la lista se relee. */
  onDeferred?(machine: string, frame: DeferredFrame, context?: string): void;
  /**
   * Llegaron eventos de `workspaces` que ninguna máquina tiene vinculados según
   * su fila (`MachineInfo.linked`). El relay ya los dejó pasar: se vincularon
   * después de listar las computadoras, y la lista se relee para verlos.
   */
  onUnlinked?(machine: string, workspaces: string[], context?: string): void;
  /** Cambió si una tarea abierta fija `machine` en `context` (`Fleet.pin`/`unpin`): el pool y los tickets lo reconsideran. */
  onPin?(machine: string, context?: string): void;
  /** `false`: los eventos llegan con los ids de su máquina (el teléfono nombra cada tarea con su máquina aparte). */
  panelIds?: boolean;
};

export const OFF: readonly MachineState[] = ["offline", "stopped", "suspended", "provisioning"];

export const OUTDATED: readonly MachineState[] = ["version_mismatch", "outdated"];

/** Fallos que se reintentan una vez: el relay perdió el conector, o una lectura no llegó a tiempo. */
export const RETRY_ACTION = new Set(["machine_lost"]);

export const RETRY_READ = new Set(["machine_lost", "machine_timeout", "io"]);

/**
 * `outdated`: el relay contestó `version_mismatch`. `engine`: lo que dijo el último
 * `hello` (`true` compatible), que manda sobre el contrato que listó el plano de control.
 * `fresh`: con la cola de aplazadas cambiada, o la máquina recién apagada (`null` si
 * nada de eso), las lecturas que ya se volvieron a pedir al relay; las demás no salen
 * de la última rebanada guardada. Al apagarse, la VM deja en el relay su copia, más
 * nueva que lo leído aquí mientras estaba encendida (la respuesta que terminó al final).
 */
/**
 * `live`: contestó en vivo (sin `cached`) después del último `state` de su sesión,
 * que entonces no decía `online`; lo más nuevo manda hasta el próximo `state`.
 * `hint`: lo que dijo otra fuente (la vista del motor) antes del primer `state`.
 */
/** `missed`: contestó lecturas de su rebanada con el socket caído; al reabrir se releen. */
export type Member = { info: MachineInfo; link: Link; stops: (() => void)[]; was: MachineState; outdated: boolean; engine: boolean | null; engineFeatures?: readonly string[]; fresh: Set<string> | null; live: boolean; hint: MachineState | null; missed?: boolean };

function sameLinks(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  return [...a].every((id) => b.has(id));
}

/** Si la fila de una máquina cambió algo que se enseña (nombre, encendido, vínculos, organización…). */
export function sameInfo(before: MachineInfo, info: MachineInfo): boolean {
  return before.name === info.name && before.wakes === info.wakes && before.os === info.os && !!before.outdated === !!info.outdated && sameLinks(before.linked ?? null, info.linked ?? null)
    && !!before.child === !!info.child && (before.host ?? null) === (info.host ?? null)
    && (before.features ?? []).join() === (info.features ?? []).join()
    && JSON.stringify(before.organization ?? null) === JSON.stringify(info.organization ?? null)
    && (before.kind ?? null) === (info.kind ?? null) && (before.organizationId ?? null) === (info.organizationId ?? null);
}

/** Los workspaces de organización que atienden `machines` según sus filas, con su nombre y quién los atiende. */
export function organizationWorkspaces(machines: readonly MachineInfo[]): { id: string; name: string; machines: string[] }[] {
  const found = new Map<string, { id: string; name: string; machines: string[] }>();
  for (const m of machines) {
    for (const w of m.organization?.workspaces ?? []) {
      const seen = found.get(w.id) ?? { id: w.id, name: w.name, machines: [] };
      seen.machines.push(m.id);
      found.set(w.id, seen);
    }
  }
  return [...found.values()];
}

/** Solo lo de los workspaces vinculados de `info` (su fila), en las lecturas que los listan. */
export function linkedOnly(info: MachineInfo, command: string, value: unknown): unknown {
  const linked = info.linked ?? null;
  if (!linked) return value;
  if (command === "list_workspaces" || command === "workspaces_startup") return linkedListing(value, linked);
  if (command === "list_workspace_attention") return linkedAttention(value, linked);
  return value;
}
