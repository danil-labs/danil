import { sessionCopiesSealed } from "../../../../packages/ui/src/lib/session-copies.ts";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { deleteTask, finishTask, archiveTask, type Task } from "./engine";
import { HostError, type Host } from "./hosts";
import { lang, t } from "./i18n";
import { formatStatusPhrase, statusOf } from "@danil/design";
import { readCompatAsyncStorage, writeCompatAsyncStorage } from "../../../../packages/ui/src/lib/legacyCompat.ts";

/**
 * Cola de acciones de tarea: archivar, finalizar y borrar.
 *
 * La app no espera al relay para dejar de mirar la tarea. Cada acción entra a
 * una fila por máquina (una petición en vuelo a la vez, como el relay) y la
 * pantalla sigue navegable. La fila vive en disco para sobrevivir a que la app
 * se cierre a media petición: al abrir, `hydrate()` la recupera y sigue.
 *
 * Las tres acciones siguen siendo distintas: finalizar cierra el trabajo y
 * conserva la conversación; archivar la retira y también la conserva; borrar se
 * lleva la familia y no deja nada.
 */

export type TaskAction = "archive" | "finish" | "delete";

export type QueueEntry = {
  /** `host:context:workspace:folder:task:action`, para no encolar dos veces lo mismo. */
  key: string;
  host: string;
  /** El contexto (organización) de la máquina: la misma máquina en otra organización es otro enlace (SEC-3). */
  context?: string;
  workspace: string;
  folder: string;
  id: string;
  title: string;
  action: TaskAction;
  attempts: number;
};

export type QueueState = {
  pending: number;
  /** Última acción que la máquina rechazó, ya traducida. */
  error: string | null;
};

const STORAGE_KEY = "danil.taskQueue";
const compatAsyncStore = {
  get: (key: string) => AsyncStorage.getItem(key),
  set: async (key: string, value: string) => { if (!sessionCopiesSealed()) await AsyncStorage.setItem(key, value); },
  remove: (key: string) => AsyncStorage.removeItem(key),
};
/** Una acción que la máquina rechaza por regla no se reintenta. */
const MAX_ATTEMPTS = 2;

let entries: QueueEntry[] = [];
let running = false;
let hydrated = false;
let error: string | null = null;
const listeners = new Set<(state: QueueState) => void>();

/** Por máquina y contexto: una acción nunca sale por el enlace de otra organización. */
const hosts = new Map<string, Host>();
const hostKey = (host: string, context?: string) => `${host}\0${context ?? ""}`;
/** La máquina de cada acción pendiente queda fijada (`Host.hold`) hasta que se hace: una relectura con otro contexto no la quita. */
const holds = new Map<string, () => void>();
function release(key: string) {
  holds.get(key)?.();
  holds.delete(key);
}

function state(): QueueState {
  return { pending: entries.length, error };
}

function notify() {
  for (const listener of listeners) listener(state());
}

async function save() {
  try {
    await writeCompatAsyncStorage(compatAsyncStore, STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Sin disco la fila sigue en memoria: se pierde al cerrar, no bloquea.
  }
}

/** Recupera la fila guardada. Se llama una vez al abrir la app. */
export async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = await readCompatAsyncStorage(compatAsyncStore, STORAGE_KEY);
    if (raw) entries = (JSON.parse(raw) as QueueEntry[]).filter((e) => e && e.key);
  } catch {
    entries = [];
  }
  notify();
  void kick();
}

export function subscribe(listener: (state: QueueState) => void) {
  listeners.add(listener);
  listener(state());
  return () => listeners.delete(listener);
}

export function clearError() {
  if (error === null) return;
  error = null;
  notify();
}

export function pendingFor(id: string): TaskAction | null {
  return entries.find((e) => e.id === id)?.action ?? null;
}

/**
 * Encola una acción y vuelve de inmediato.
 *
 * `host` se usa para saber a qué máquina va; el ejecutor lo resuelve la cola
 * cuando le toca el turno, porque la máquina puede estar despertando.
 */
export function enqueue(host: Host, task: Pick<Task, "workspace" | "folder" | "id"> & { title?: string }, action: TaskAction) {
  const key = `${host.id}:${host.context ?? ""}:${task.workspace}:${task.folder}:${task.id}:${action}`;
  if (entries.some((e) => e.id === task.id)) return;
  hosts.set(hostKey(host.id, host.context), host);
  const hold = host.hold?.();
  if (hold) holds.set(key, hold);
  entries.push({
    key,
    host: host.id,
    ...(host.context ? { context: host.context } : {}),
    workspace: task.workspace,
    folder: task.folder,
    id: task.id,
    title: task.title ?? "",
    action,
    attempts: 0,
  });
  notify();
  void save();
  void kick();
}

function message(failure: unknown) {
  if (failure instanceof HostError && failure.code === "task_status_unavailable") return t("task.header.status_unavailable");
  if (failure instanceof HostError && failure.code === "machine_asleep") return t("task.actions.online");
  const activeLang: "es" | "en" = lang === "en" ? "en" : "es";
  const status = statusOf(failure, { lang: activeLang, otherOrg: false });
  if (status.code !== "unknown") return formatStatusPhrase(status, activeLang);
  return t("task.error", { detail: failure instanceof Error ? failure.message : String(failure) });
}

async function run(entry: QueueEntry): Promise<"done" | "retry"> {
  // Sin el `Host` de su máquina y su contexto (p. ej. tras reabrir la app), la acción no sale por otro enlace.
  const host = hosts.get(hostKey(entry.host, entry.context));
  if (!host) return "done";
  try {
    if (entry.action === "archive") {
      const result = await archiveTask(host, entry.workspace, entry.folder, entry.id);
      return "blocked" in result ? "done" : "done";
    }
    if (entry.action === "finish") {
      const result = await finishTask(host, entry.workspace, entry.folder, entry.id);
      if ("blocked" in result) return "done";
      return "done";
    }
    await deleteTask(host, entry.workspace, entry.folder, entry.id);
    return "done";
  } catch (failure) {
    const retry = entry.attempts + 1 < MAX_ATTEMPTS && !(failure instanceof HostError);
    error = message(failure);
    notify();
    return retry ? "retry" : "done";
  }
}

/** Vacía la fila de a una petición. Una sola ejecución a la vez. */
async function kick() {
  if (running || !hydrated) return;
  running = true;
  try {
    while (entries.length > 0) {
      const entry = entries[0];
      const outcome = await run(entry);
      if (outcome === "retry") {
        entry.attempts += 1;
        await save();
        continue;
      }
      entries = entries.filter((e) => e.key !== entry.key);
      release(entry.key);
      notify();
      await save();
    }
  } finally {
    running = false;
  }
  if (entries.length > 0) void kick();
}
