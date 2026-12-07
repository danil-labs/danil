import { errorCode } from "../../../../ui/src/lib/errorCode.ts";
import type { Session } from "./transcript-types.ts";

/**
 * La copia reciente de una conversación en este cliente: lo que ya se pintó,
 * para enseñarlo de solo lectura mientras su máquina no contesta. El motor de
 * esa máquina sigue siendo la fuente de verdad; la copia nunca se le manda.
 */
export const COPY_LIMITS = { threadsPerScope: 12, totalBytes: 5_000_000, turnsPerThread: 80, bytesPerThread: 1_000_000 };
export type CopyLimits = typeof COPY_LIMITS;

/** `person` separa las cuentas de un mismo navegador; `context`, las organizaciones. */
export type CopyScope = { person: string; context: string | null; workspace: string; task: string };
export type CopyMeta = CopyScope & { key: string; machine: string; project: string; savedAt: number; usedAt: number; bytes: number };
export type StoredCopy = CopyMeta & { session: string };

export const copyKey = (scope: CopyScope, machine: string) =>
  JSON.stringify([scope.person, scope.context ?? "", scope.workspace, machine, scope.task]);
const scopeKey = (scope: Pick<CopyScope, "person" | "context" | "workspace">) =>
  JSON.stringify([scope.person, scope.context ?? "", scope.workspace]);
const sameTask = (a: CopyScope, b: CopyScope) => scopeKey(a) === scopeKey(b) && a.task === b.task;

/** Solo la conversación y con qué corre: sin material, rutas de archivos ni estado del motor. */
function encode(session: Session, turns: Session["turns"]) {
  return JSON.stringify({
    id: session.id, provider: session.provider, model: session.model ?? null, effort: session.effort ?? null,
    permission_mode: session.permission_mode ?? null, effective_permission_mode: session.effective_permission_mode ?? null,
    agent: session.agent ?? null, chat_de_agente: session.chat_de_agente ?? false, agent_thread: session.agent_thread ?? false,
    subagent: session.subagent ?? null, parent: session.parent ?? null, turns,
  });
}

/** El texto que se guarda, con los turnos más recientes que caben; `null` si ni uno cabe. */
export function copyText(session: Session, limits: CopyLimits = COPY_LIMITS): string | null {
  if (!Array.isArray(session.turns) || session.turns.length === 0) return null;
  let turns = session.turns.slice(-limits.turnsPerThread);
  let text = encode(session, turns);
  while (text.length > limits.bytesPerThread && turns.length > 1) {
    turns = turns.slice(Math.max(1, Math.floor(turns.length / 4)));
    text = encode(session, turns);
  }
  return text.length > limits.bytesPerThread ? null : text;
}

/**
 * La copia como respuesta de `load_session`: una sola página sin anteriores, y
 * con `offline` cuando se enseña porque la máquina no contestó.
 */
export function sessionOfCopy(copy: StoredCopy, offline: boolean): Session | null {
  try {
    const session = JSON.parse(copy.session) as Session;
    if (!Array.isArray(session?.turns)) return null;
    const n = session.turns.length;
    return { ...session, history: { total: n, start: 0, end: n, limit: n, has_more: false }, offline: offline ? { machine: copy.machine } : null };
  } catch {
    return null;
  }
}

/** La copia de esa tarea; con la máquina conocida, solo la suya (la tarea pudo mudarse). */
export function findCopy<T extends CopyMeta>(copies: Iterable<T>, scope: CopyScope, machine: string | null): T | null {
  let found: T | null = null;
  for (const copy of copies) {
    if (!sameTask(copy, scope) || (machine !== null && copy.machine !== machine)) continue;
    if (!found || copy.savedAt > found.savedAt) found = copy;
  }
  return found;
}

/** Las copias que sobran, de la menos usada a la más: por workspace y contexto, y en total. */
export function overflow(copies: Iterable<CopyMeta>, limits: CopyLimits = COPY_LIMITS): string[] {
  const perScope = new Map<string, number>();
  const drop: string[] = [];
  let total = 0;
  for (const copy of [...copies].sort((a, b) => b.usedAt - a.usedAt)) {
    const key = scopeKey(copy);
    const count = (perScope.get(key) ?? 0) + 1;
    perScope.set(key, count);
    if (count > limits.threadsPerScope || total + copy.bytes > limits.totalBytes) drop.push(copy.key);
    else total += copy.bytes;
  }
  return drop;
}

/** Las otras copias de la misma tarea (de otra máquina): una tarea tiene una sola copia. */
export const replacedBy = (copies: Iterable<CopyMeta>, copy: CopyMeta) =>
  [...copies].filter((other) => other.key !== copy.key && sameTask(other, copy)).map((other) => other.key);

const UNREACHABLE = new Set(["machine_off", "machine_timeout", "machine_lost", "machine_starting", "app_unavailable"]);
const UNREACHABLE_KEYS = new Set(["shell.service.unreachable", "shell.service.machine_off", "shell.service.machine_starting"]);
/** Antes de mandar nada: la flota lo rechaza sin que la máquina lo haya visto. */
const REFUSED = new Set(["machine_off", "machine_starting", "shell.service.machine_off", "shell.service.machine_starting"]);

const keyOf = (error: unknown): string | null => {
  const what = error && typeof error === "object" ? (error as { what?: unknown }).what : error;
  const key = what && typeof what === "object" ? (what as { clave?: unknown }).clave : what;
  return typeof key === "string" ? key : null;
};

/** La máquina dueña no contesta: apagada, desconectada o sin respuesta a tiempo. */
export const unreachable = (error: unknown) => UNREACHABLE.has(errorCode(error) ?? "") || UNREACHABLE_KEYS.has(keyOf(error) ?? "");
/** Sin contestar y sin saber si llegó: lo que no es un rechazo previo puede haberse entregado. */
export const ambiguous = (error: unknown) => unreachable(error) && !REFUSED.has(errorCode(error) ?? "") && !REFUSED.has(keyOf(error) ?? "");
export const errorKey = keyOf;
