import { createSignal } from "solid-js";
import { escribirPref, leerPref } from "../../../../session/src/prefs.ts";
import { prosaDe } from "../../../../ui/src/lib/failure.ts";
import { errorCode } from "../../../../ui/src/lib/errorCode.ts";
import { ambiguous, errorKey, taskBusy, unreachable } from "../model/offline-copy.ts";
import { deliveredIn, keptIn } from "../model/delivered.ts";
import { nextFor, nextSeq, type OutboxEntry, parseEntries, recover } from "../model/outbox.ts";
import type { Session } from "../model/transcript-types.ts";
import { isSavedInSubtask, isSubtaskNotice, subtaskNotice, subtaskRejection } from "./subtask-send.ts";

type Invoke = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;

/** Dónde sobrevive la salida a cerrar la ventana. En la web es de la persona (`PER_PERSON`). */
export type OutboxStorage = { read(): unknown; write(entries: OutboxEntry[]): void };
const KEY = "chat.outbox";
const prefsOutboxStorage: OutboxStorage = { read: () => leerPref<unknown>(KEY, []), write: (entries) => escribirPref(KEY, entries) };

export type NewOutboxEntry = Pick<OutboxEntry, "id" | "context" | "workspace" | "machine" | "project" | "task" | "text" | "args" | "afterTurn" | "subtask"> & {
  /** El primer intento pudo llegar: antes de repetirlo se lee la tarea. */
  uncertain?: boolean;
};

const BACKOFF = [5_000, 15_000, 30_000, 60_000];

export type Outbox = ReturnType<typeof createOutbox>;

/**
 * La salida de mensajes: lo que no pudo salir porque la máquina de su tarea no
 * contestaba. Se guarda antes de cada paso (`queued` → `sending` → fuera), y al
 * volver la máquina sale en orden con la misma clave.
 */
export function createOutbox(deps: {
  invoke: Invoke;
  storage?: OutboxStorage;
  now?: () => number;
  /** Ya entregado: la tarea se relee para enseñarlo. */
  onDelivered?: (entry: OutboxEntry) => void;
}) {
  const storage = deps.storage ?? prefsOutboxStorage;
  const now = deps.now ?? Date.now;
  const [entries, setEntries] = createSignal<OutboxEntry[]>(recover(parseEntries(storage.read()), now()));
  const busy = new Set<string>();
  const retryAt = new Map<string, number>();
  const failures = new Map<string, number>();
  /** Tareas ocupadas, hasta cuándo: esperan ellas, no las demás de su máquina. */
  const taskRetryAt = new Map<string, number>();

  const write = (next: OutboxEntry[]) => {
    setEntries(next);
    storage.write(next);
  };
  /** Lo que otra ventana cambió (otra pestaña con la misma persona) cuenta antes de cada paso. */
  const sync = () => {
    const stored = parseEntries(storage.read());
    setEntries(stored);
    return stored;
  };
  const update = (id: string, patch: Partial<OutboxEntry>) => {
    write(sync().map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };
  const remove = (id: string) => write(sync().filter((entry) => entry.id !== id));

  function enqueue(entry: NewOutboxEntry): OutboxEntry {
    const { uncertain, ...fields } = entry;
    const current = sync();
    const existing = current.find((row) => row.id === entry.id);
    if (existing) return existing;
    const row: OutboxEntry = { ...fields, seq: nextSeq(current), createdAt: now(), state: uncertain ? "unconfirmed" : "queued", attempts: 1, sendingAt: null, error: null };
    write([...current, row]);
    return row;
  }

  /** Quitar lo que todavía no salió. Lo que va en camino ya no se puede detener. */
  function cancel(id: string): boolean {
    const entry = sync().find((row) => row.id === id);
    if (!entry || entry.state === "sending") return false;
    remove(id);
    return true;
  }

  function retry(id: string) {
    const entry = sync().find((row) => row.id === id);
    if (entry?.state !== "failed" || entry.noRetry) return;
    update(id, { state: "queued", error: null });
    retryAt.delete(entry.machine);
    void pump(entry.machine);
  }

  const headersOf = (entry: OutboxEntry) => {
    const headers: Record<string, string> = { "x-danil-workspace": entry.workspace };
    if (entry.machine !== "local") headers["x-danil-machine"] = entry.machine;
    if (entry.context) headers["x-danil-context"] = entry.context;
    return { headers };
  };

  const pause = (key: string, until = retryAt) => {
    const count = (failures.get(key) ?? 0) + 1;
    failures.set(key, count);
    until.set(key, now() + BACKOFF[Math.min(count, BACKOFF.length) - 1]);
  };
  const next = (machine: string) => nextFor(sync().filter((entry) => (taskRetryAt.get(entry.task) ?? 0) <= now()), machine, now());
  const delivered = (entry: OutboxEntry) => {
    remove(entry.id);
    failures.delete(entry.task);
    taskRetryAt.delete(entry.task);
    deps.onDelivered?.(entry);
  };

  const fail = (entry: OutboxEntry, error: unknown) => {
    update(entry.id, { state: "failed", sendingAt: null, error: prosaDe(error) || errorCode(error), ...(isSubtaskNotice(error) ? { noRetry: true } : {}) });
    // Quedó en la conversación: se relee para que se vea.
    if (isSavedInSubtask(error)) deps.onDelivered?.(entry);
  };

  /** Un paso: `true` si se puede seguir con el siguiente de esa máquina. */
  async function deliver(entry: OutboxEntry): Promise<boolean> {
    const options = headersOf(entry);
    const read = () => deps.invoke<Session>("load_session", { project: entry.project, id: entry.task, history_request: { version: 1, before: null } }, options);
    if (entry.state !== "queued") {
      try {
        const session = await read();
        if (entry.subtask && session?.offline) {
          pause(entry.machine);
          return false;
        }
        const kept = entry.subtask ? (session?.turns ? keptIn(entry, session.turns) : "unknown") : deliveredIn(entry, session?.turns ?? []) ? "yes" : "no";
        if (kept === "unknown") {
          fail(entry, subtaskNotice("unknown"));
          return true;
        }
        if (kept === "yes") {
          delivered(entry);
          return true;
        }
      } catch (error) {
        if (unreachable(error)) {
          pause(entry.machine);
          return false;
        }
        if (entry.subtask) {
          fail(entry, subtaskNotice("unknown"));
          return true;
        }
      }
    }
    update(entry.id, { state: "sending", sendingAt: now(), attempts: entry.attempts + 1 });
    try {
      await deps.invoke<string>("send_message", entry.args, options);
      delivered(entry);
      return true;
    } catch (rejection) {
      const error = entry.subtask ? await subtaskRejection(rejection, { text: entry.text, afterTurn: entry.afterTurn, read }) : rejection;
      // La misma clave con otros argumentos: esa clave ya entró, no se repite.
      if (errorKey(error) === "chat.error.client_message_id_reused") {
        delivered(entry);
        return true;
      }
      // `in_progress`: el intento anterior sigue esperando su turno en el motor.
      if (taskBusy(error) || errorKey(error) === "history.error.busy" || errorKey(error) === "chat.error.client_message_in_progress") {
        update(entry.id, { state: "queued", sendingAt: null });
        pause(entry.task, taskRetryAt);
        return true;
      }
      if (unreachable(error)) {
        update(entry.id, { state: ambiguous(error) ? "unconfirmed" : "queued", sendingAt: null });
        pause(entry.machine);
        return false;
      }
      fail(entry, error);
      return true;
    }
  }

  /** Manda lo de `machine` en orden hasta que algo no sale. Una sola corrida por máquina. */
  async function pump(machine: string, force = false): Promise<void> {
    if (busy.has(machine) || (!force && (retryAt.get(machine) ?? 0) > now())) return;
    busy.add(machine);
    try {
      for (let entry = next(machine); entry; entry = next(machine)) {
        if (!(await deliver(entry))) return;
      }
      failures.delete(machine);
      retryAt.delete(machine);
    } finally {
      busy.delete(machine);
    }
  }

  const machines = () => [...new Set(entries().map((entry) => entry.machine))];
  return {
    entries,
    of: (task: string) => entries().filter((entry) => entry.task === task),
    has: (task: string) => entries().some((entry) => entry.task === task),
    machines,
    enqueue,
    cancel,
    retry,
    pump,
    /** La máquina contestó una lectura: lo suyo sale ya, sin esperar el respiro. */
    reachable: (machine: string) => {
      if (!entries().some((entry) => entry.machine === machine)) return;
      retryAt.delete(machine);
      void pump(machine);
    },
  };
}
