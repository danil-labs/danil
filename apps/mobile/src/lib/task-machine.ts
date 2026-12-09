/**
 * La máquina de una tarea se resuelve por la tarea, no por la organización activa (danil-workspace
 * `docs/plans/2026-12-05-front-estado-y-arranque/diseno-maquina-de-la-tarea.md`, compuerta SEC-3).
 *
 * El teléfono lista solo las máquinas de su contexto (la organización activa). Una tarea
 * (`/m/task/<máquina>/<workspace>/…`) cuyo workspace no está en el directorio `/v1/workspaces` de la activa se
 * resuelve bajo demanda:
 *
 * 1. el catálogo de la persona (`GET /v1/identity/sessions/catalog`, una vez por carga) dice la organización de ese
 *    workspace y el contexto (`X-Danil-Session`) de esa organización; el directorio `/v1/workspaces` no trae el id del
 *    motor de los workspaces de otra organización;
 * 2. si esa organización aún no tiene contexto, se admite solo a ella (`POST /v1/identity/contexts`) y se relee el
 *    catálogo; SSO, MFA, suspensión y `authz_ver` los aplica identity: un rechazo es `null`;
 * 3. **una** lectura de `GET /v1/machines` con ese contexto; la máquina tiene que estar ahí y ser de esa organización.
 *
 * Falla cerrado: sin la organización en el catálogo, sin contexto, con 401/403/404 o sin la máquina, `null`. Nunca
 * cambia `default_context` (nada de `identity/organizations/select`). Sin React Native: se prueba en Node.
 */
import type { Answer, Computer } from "../../../../packages/platform-client/src/api.ts";

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** La organización dueña de un workspace en el catálogo, con su contexto (`null`: hay que admitirla) y su sesión. */
export type CatalogOwner = { org: string; context: string | null; session: string | null };

/** El catálogo de la persona: cada workspace del motor (`engine_workspace_id`) con la organización que lo tiene. */
export function workspaceOwners(body: unknown): Map<string, CatalogOwner> {
  const owners = new Map<string, CatalogOwner>();
  for (const item of Array.isArray(record(body)?.items) ? (record(body)!.items as unknown[]) : []) {
    const session = text(record(item)?.session_id);
    for (const entry of Array.isArray(record(item)?.contexts) ? (record(item)!.contexts as unknown[]) : []) {
      const context = record(entry);
      const org = text(context?.org);
      if (!org) continue;
      const id = context?.admission_required === true ? null : text(context?.context_id);
      for (const row of Array.isArray(context?.workspaces) ? (context.workspaces as unknown[]) : []) {
        const engine = text(record(row)?.engine_workspace_id);
        if (engine && !owners.has(engine)) owners.set(engine, { org, context: id, session });
      }
    }
  }
  return owners;
}

export type TaskMachine = { computer: Computer; context: string; org: string };

export type TaskMachineSources = {
  /** El catálogo leído (una vez por carga); `fresh` lo relee tras admitir una organización. */
  owners: (fresh?: boolean) => Promise<Map<string, CatalogOwner> | null>;
  /** `POST /v1/identity/contexts` de esa organización; rechaza (o `false`) si identity no la admite (SSO, MFA, suspendida). */
  admit?: (org: string, session: string | null) => Promise<boolean>;
  /** `GET /v1/machines` con `context` (`X-Danil-Session`), con eco de `org`. */
  machinesIn: (context: string, org: string) => Promise<Answer<Computer[]>>;
};

/** La máquina de la tarea con el contexto de su organización, o `null` (falla cerrado). */
export async function resolveTaskMachine(sources: TaskMachineSources, machine: string, workspace: string): Promise<TaskMachine | null> {
  let owner = (await sources.owners().catch(() => null))?.get(workspace) ?? null;
  // Un workspace o una membresía de después de leer el catálogo: una sola relectura antes de fallar cerrado.
  owner ??= (await sources.owners(true).catch(() => null))?.get(workspace) ?? null;
  if (!owner) return null;
  if (!owner.context) {
    if (!sources.admit || !(await sources.admit(owner.org, owner.session).catch(() => false))) return null;
    const again = (await sources.owners(true).catch(() => null))?.get(workspace) ?? null;
    if (!again?.context || again.org !== owner.org) return null;
    owner = again;
  }
  const context = owner.context!;
  const answer = await sources.machinesIn(context, owner.org).catch((): null => null);
  if (answer?.kind !== "ok") return null;
  const computer = answer.value.find((c) => c.computer_id === machine);
  return computer ? { computer, context, org: owner.org } : null;
}
