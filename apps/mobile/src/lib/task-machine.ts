/**
 * La máquina de una tarea se resuelve por la tarea, no por la organización activa (danil-workspace
 * `docs/plans/2026-12-05-front-estado-y-arranque/diseno-maquina-de-la-tarea.md`).
 *
 * El teléfono lista solo las máquinas de su contexto (la organización activa o el `default_context`). Una tarea
 * (`/m/task/<máquina>/<workspace>/…`) en una máquina de otra organización de la persona se resuelve bajo demanda,
 * solo si su máquina no está en la flota:
 *
 * 1. la organización del workspace de la tarea sale del catálogo de la persona (`GET /v1/identity/sessions/catalog`,
 *    sin contexto: el directorio `/v1/workspaces` no trae el id del motor de los workspaces de otra organización);
 * 2. el contexto de esa organización sale del conjunto de sesiones (`identity/sessions`), solo si la persona sigue
 *    en ella;
 * 3. **una** lectura de `GET /v1/machines` con ese contexto; la máquina tiene que estar ahí.
 *
 * Falla cerrado: sin membresía, sin la máquina en su propio contexto, o con 403/404, `null`. Nunca cambia
 * `default_context` (nada de `identity/organizations/select`). Sin React Native: se prueba en Node.
 */
import type { Answer, Computer } from "@terminus/computers";
import type { EdgeSessionSet } from "./edge-sessions.ts";

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null;

/** El catálogo de la persona: cada workspace del motor (`engine_workspace_id`) con la organización que lo tiene. */
export function workspaceOwners(body: unknown): Map<string, string> {
  const owners = new Map<string, string>();
  for (const item of Array.isArray(record(body)?.items) ? (record(body)!.items as unknown[]) : []) {
    for (const entry of Array.isArray(record(item)?.contexts) ? (record(item)!.contexts as unknown[]) : []) {
      const context = record(entry);
      const org = typeof context?.org === "string" ? context.org : "";
      if (!org) continue;
      for (const row of Array.isArray(context?.workspaces) ? (context.workspaces as unknown[]) : []) {
        const engine = record(row)?.engine_workspace_id;
        if (typeof engine === "string" && engine && !owners.has(engine)) owners.set(engine, org);
      }
    }
  }
  return owners;
}

/** El contexto de `org` en el conjunto, sin caer a otro: si la persona ya no está en esa organización, `null`. */
export function contextOfOrg(set: EdgeSessionSet, org: string): string | null {
  return set.contexts.find((context) => context.org === org)?.id ?? null;
}

export type TaskMachine = { computer: Computer; context: string; org: string };

export type TaskMachineSources = {
  sessions: () => Promise<EdgeSessionSet | null>;
  owners: () => Promise<Map<string, string> | null>;
  /** `GET /v1/machines` con `context` (`X-Danil-Session`), con eco de `org`. */
  machinesIn: (context: string, org: string) => Promise<Answer<Computer[]>>;
};

/** La máquina de la tarea con el contexto de su organización, o `null` (falla cerrado). */
export async function resolveTaskMachine(sources: TaskMachineSources, machine: string, workspace: string): Promise<TaskMachine | null> {
  const [set, owners] = await Promise.all([sources.sessions(), sources.owners()]);
  const org = owners?.get(workspace) ?? null;
  if (!set || !org) return null;
  const context = contextOfOrg(set, org);
  if (!context) return null;
  const answer = await sources.machinesIn(context, org).catch((): null => null);
  if (answer?.kind !== "ok") return null;
  const computer = answer.value.find((c) => c.computer_id === machine);
  return computer ? { computer, context, org } : null;
}
