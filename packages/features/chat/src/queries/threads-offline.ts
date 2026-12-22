import { createEffect, createSignal, getOwner, untrack } from "solid-js";
import { capabilities } from "../../../../host/src/platform.ts";
import { type CopyScope, sessionOfCopy, unreachable } from "../model/offline-copy.ts";
import type { OutboxEntry } from "../model/outbox.ts";
import type { Session } from "../model/transcript-types.ts";
import { createOfflineCopies, indexedDbBackend, memoryBackend, type OfflineCopies } from "./offline-copies.ts";
import { createOutbox, type NewOutboxEntry, type Outbox } from "./outbox.ts";
import type { createThreadsCore } from "./threads-store-core.ts";

type Core = ReturnType<typeof createThreadsCore>;
type CoreDeps = Parameters<typeof createThreadsCore>[0];

/** Lo que la conversación abierta enseña de su copia: de qué máquina, de cuándo y si es porque no contesta. */
export type OfflineView = { machine: string; savedAt: number; project: string; offline: boolean; painted: boolean };

export type OfflineOptions = {
  /** Si la máquina está encendida según la lista de la cuenta; `undefined` si no se sabe. */
  machineOn?: (machine: string) => boolean | undefined;
  copies?: OfflineCopies;
  outbox?: Outbox;
  person?: () => string;
  /** Cada cuánto se reintenta lo pendiente; `null` sin reloj (pruebas). */
  tick?: number | null;
};

const TICK = 15_000;
const machineHeader = (options: { headers?: Record<string, string> } | undefined) => options?.headers?.["x-danil-machine"] ?? null;

/**
 * La copia reciente y la salida, compartidas por las vistas de cada contexto.
 * Cada vista envuelve su núcleo: guarda lo que se leyó en vivo, pinta la copia
 * mientras llega la lectura y la enseña de solo lectura si la máquina no contesta.
 */
export function createOfflineThreads(deps: Pick<CoreDeps, "scope" | "route" | "invoke"> & OfflineOptions) {
  const copies = deps.copies ?? createOfflineCopies({ backend: indexedDbBackend() ?? memoryBackend() });
  const views = new Set<{ delivered: (entry: OutboxEntry) => void; revisit: (machine?: string) => void }>();
  const outbox = deps.outbox ?? createOutbox({ invoke: deps.invoke, onDelivered: (entry) => { for (const view of views) view.delivered(entry); } });
  const person = deps.person ?? (() => capabilities().webAccounts?.current.user_id ?? "");
  const machineOf = (id: string) => machineHeader(deps.route(id));
  void copies.ready();

  const tick = (force = false) => {
    for (const machine of outbox.machines()) if (deps.machineOn?.(machine) !== false) void outbox.pump(machine, force);
    for (const view of views) view.revisit();
  };
  const timer = deps.tick === null ? null : setInterval(() => tick(), deps.tick ?? TICK);
  (timer as { unref?: () => void } | null)?.unref?.();
  const online = () => tick(true);
  const page = typeof window === "undefined" ? null : window;
  page?.addEventListener("online", online);
  if (deps.machineOn && getOwner()) {
    const lastOn = new Map<string, boolean | undefined>();
    createEffect(() => {
      const current = outbox.machines();
      const woke: string[] = [];
      for (const machine of current) {
        const on = deps.machineOn?.(machine);
        if (on === true && lastOn.has(machine) && lastOn.get(machine) !== true) woke.push(machine);
        lastOn.set(machine, on);
      }
      for (const machine of [...lastOn.keys()]) if (!current.includes(machine)) lastOn.delete(machine);
      untrack(() => { for (const machine of woke) void outbox.pump(machine, true); });
    });
  }

  function view(core: Core, context: string | null, accepts: (session: Session) => boolean, tag: (session: Session) => void) {
    const [shown, setShown] = createSignal<Readonly<Record<string, OfflineView>>>({});
    const cached = new WeakMap<Session, Omit<OfflineView, "painted">>();
    const tokens = new Map<string, number>();
    const projects = new Map<string, string>();
    const revisiting = new Set<string>();
    const bump = (id: string) => tokens.set(id, (tokens.get(id) ?? 0) + 1);
    const mark = (id: string, value: OfflineView | null) => setShown((all) => {
      if (value === null) {
        if (!(id in all)) return all;
        const { [id]: _, ...rest } = all;
        return rest;
      }
      return { ...all, [id]: value };
    });
    const scopeOf = (id: string): CopyScope | null => {
      const workspace = deps.scope.workspace();
      return workspace && id ? { person: person(), context, workspace, task: id } : null;
    };

    function accept(id: string, session: Session, clear: boolean, generation: number, latest = false): boolean {
      if (!accepts(session)) return false;
      const copy = cached.get(session);
      const current = untrack(shown)[id];
      if (copy) {
        // Lo que ya se pintó en vivo se queda: la copia solo dice que la máquina no contesta.
        if (untrack(core.rows)[id] && !current?.painted) {
          if (copy.offline) mark(id, { ...copy, painted: false });
          return false;
        }
        const ok = core.acceptSession(id, session, clear, generation, true);
        if (ok) mark(id, { ...copy, painted: true });
        return ok;
      }
      const ok = core.acceptSession(id, session, clear, generation, latest || !!current?.painted);
      if (ok) {
        mark(id, null);
        const scope = scopeOf(id);
        if (scope && generation === deps.scope.generation()) void copies.save(scope, machineOf(id) ?? "local", projects.get(id) ?? "", session);
      }
      return ok;
    }

    /** Mientras llega la lectura, la copia se pinta: si la lectura gana, no se pinta nada. */
    async function early(id: string, project: string, scope: CopyScope, machine: string | null, generation: number) {
      const token = tokens.get(id);
      const copy = await copies.load(scope, machine).catch(() => null);
      if (!copy || tokens.get(id) !== token || untrack(core.rows)[id] || generation !== deps.scope.generation()) return;
      const session = sessionOfCopy(copy, false);
      if (!session) return;
      cached.set(session, { machine: copy.machine, savedAt: copy.savedAt, project, offline: false });
      tag(session);
      accept(id, session, false, generation);
    }

    async function read(project: string, id: string, before: number | null = null): Promise<Session> {
      const scope = before === null ? scopeOf(id) : null;
      const machine = machineOf(id);
      projects.set(id, project);
      bump(id);
      if (scope && !untrack(core.rows)[id]) void early(id, project, scope, machine, deps.scope.generation());
      try {
        const result = await core.read(project, id, before);
        tag(result);
        bump(id);
        const current = untrack(shown)[id];
        if (current?.offline) mark(id, { ...current, offline: false });
        outbox.reachable(machine ?? "local");
        return result;
      } catch (error) {
        bump(id);
        if (!scope || !unreachable(error)) throw error;
        const copy = await copies.load(scope, machine).catch(() => null);
        const session = copy ? sessionOfCopy(copy, true) : null;
        if (!copy || !session) throw error;
        cached.set(session, { machine: copy.machine, savedAt: copy.savedAt, project, offline: true });
        tag(session);
        return session;
      }
    }

    /** Las copias enseñadas porque su máquina no contestaba se vuelven a leer; la lectura en vivo las reemplaza. */
    function revisit(machine?: string) {
      for (const [id, value] of Object.entries(untrack(shown))) {
        if (!value.offline || revisiting.has(id) || (machine && value.machine !== machine) || deps.machineOn?.(value.machine) === false) continue;
        const generation = deps.scope.generation();
        revisiting.add(id);
        void read(value.project, id)
          .then((session) => { if (!cached.has(session)) accept(id, session, false, generation); })
          .catch(() => {})
          .finally(() => revisiting.delete(id));
      }
    }

    function delivered(entry: OutboxEntry) {
      if (entry.context !== context || entry.workspace !== deps.scope.workspace()) return;
      revisit(entry.machine);
      if (!untrack(core.rows)[entry.task] || untrack(shown)[entry.task]) return;
      const generation = deps.scope.generation();
      void read(entry.project, entry.task).then((session) => { if (!cached.has(session)) accept(entry.task, session, false, generation); }).catch(() => {});
    }

    const handle = { delivered, revisit };
    views.add(handle);
    if (deps.machineOn && getOwner()) {
      createEffect(() => {
        const back = Object.values(shown()).filter((value) => value.offline && deps.machineOn?.(value.machine) === true).map((value) => value.machine);
        untrack(() => { for (const machine of new Set(back)) revisit(machine); });
      });
    }

    return {
      read,
      acceptSession: accept,
      /** Las conversaciones que hoy enseñan su copia, por id. */
      offlineCopies: shown,
      outboxEntries: outbox.entries,
      outboxOf: outbox.of,
      outboxHas: outbox.has,
      outboxCancel: outbox.cancel,
      outboxRetry: outbox.retry,
      /** Si ese texto ya espera en la salida de la tarea, no se escribe otra vez; si había fallado, sale de nuevo. */
      outboxRepeat: (task: string | null, text: string) => {
        const waiting = task ? outbox.of(task).find((entry) => entry.text === text) : undefined;
        if (waiting) outbox.retry(waiting.id);
        return Boolean(waiting);
      },
      outboxEnqueue: (entry: Omit<NewOutboxEntry, "context" | "workspace">) => {
        const workspace = deps.scope.workspace();
        if (!workspace) return null;
        const had = outbox.has(entry.task);
        const row = outbox.enqueue({ ...entry, context, workspace });
        // Lo escrito tras otros pendientes con la máquina ya de vuelta sale en su turno, sin esperar el reloj.
        if (had && deps.machineOn?.(entry.machine) === true) void outbox.pump(entry.machine);
        return row;
      },
      dispose: () => {
        views.delete(handle);
        core.dispose();
      },
    };
  }

  return {
    view,
    dispose: () => {
      if (timer !== null) clearInterval(timer);
      page?.removeEventListener("online", online);
    },
  };
}
