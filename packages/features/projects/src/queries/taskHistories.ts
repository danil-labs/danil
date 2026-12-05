import { machineOf } from "../../../../host/src/machine";
import { createMemo, createResource, createSignal } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { createWorkspaceSwitch } from "../../../../ui/src/lib/workspace-switch.ts";
import { pooled, TASK_HISTORY_AT_ONCE } from "../model/pool";

type Row = { id: string; updated_at: unknown };
const shared = new Map<string, Promise<unknown>>();
/** Las claves cuya lectura falló, y las que se olvidaron para volver a pedirlas. */
const failed = new Set<string>();
const forgotten = new Set<string>();
const [generation, setGeneration] = createSignal(0);
const [retry, setRetry] = createSignal(0);

/**
 * Una mudanza de workspace tira todo lo leído. Un rebote del mismo workspace (alta, nombre, máquina que
 * enciende) conserva lo bueno y solo vuelve a pedir lo que falló: la máquina pudo estar apagada.
 */
export function onWorkspaceEvent(moved: boolean) {
  if (moved) {
    shared.clear();
    failed.clear();
    forgotten.clear();
    setGeneration(value => value + 1);
    return;
  }
  if (!failed.size) return;
  for (const key of failed) { shared.delete(key); forgotten.add(key); }
  failed.clear();
  setRetry(value => value + 1);
}

if (typeof window !== "undefined") {
  const moved = createWorkspaceSwitch();
  window.addEventListener("harness:workspace", () => onWorkspaceEvent(moved()));
}

/**
 * El `task_history` de cada tarea de la lista, pedido una vez por tarea y `updated_at`.
 * Ese campo solo se mueve al guardar un turno, que es cuando el árbol pudo cambiar. La lista
 * llega nueva con cada delta del streaming y no cuenta: cuenta la clave. Un fallo también queda
 * apuntado, igual que lo que está en vuelo; sin eso una tarea sin árbol se pedía en cada delta.
 */
export function createTaskHistories<T>(project: () => string, sessions: () => readonly Row[]) {
  const keys = createMemo(
    () => sessions().map((s) => JSON.stringify([generation(), project(), s.id, String(s.updated_at)])),
    [],
    { equals: (a, b) => a.length === b.length && a.every((key, i) => key === b[i]) },
  );
  // Una copia nueva solo cuando cambian las claves o hay fallos que volver a pedir.
  const source = createMemo(() => (retry(), [...keys()]));
  let known = new Map<string, Promise<T | undefined>>();
  return createResource(source, async (current) => {
    const missing = current.filter((key) => !shared.has(key) && (!known.has(key) || forgotten.has(key)));
    const asking = new Set(missing);
    const asked = pooled(missing, TASK_HISTORY_AT_ONCE, (key) => {
      const [, p, id] = JSON.parse(key) as [number, string, string, string];
      return callEngine<T>("task_history", { project: p, id }, machineOf(id));
    });
    const next = new Map<string, Promise<T | undefined>>();
    for (const key of current) {
      // Lo compartido primero: otra lista pudo volver a pedir ya un fallo olvidado.
      const value = !asking.has(key) ? (shared.get(key) ?? known.get(key)) as Promise<T | undefined>
        : asked.then((results) => {
          const result = results[missing.indexOf(key)];
          if (result.status === "fulfilled") return result.value;
          failed.add(key);
          return undefined;
        });
      if (asking.has(key)) forgotten.delete(key);
      if (shared.size >= 1024 && !shared.has(key)) shared.delete(shared.keys().next().value!);
      shared.set(key, value);
      next.set(key, value);
    }
    known = next;
    const values = await Promise.all(current.map((key) => next.get(key)));
    return new Map(current.flatMap((key, i) => {
      const value = values[i];
      return value === undefined ? [] : [[(JSON.parse(key) as [number, string, string, string])[2], value] as const];
    }));
  });
}
