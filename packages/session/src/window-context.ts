import type { Machine } from "../../platform-client/src/machines.ts";
import { isDefinitiveWorkspace403, type MachinesAnswer } from "../../platform-client/src/machines-config.ts";
import type { GroupAccount } from "./group-account.ts";
import type { WebSessionCommands, WebSessionStatus } from "./web-session-contexts.ts";

type Answer = MachinesAnswer<Machine[]>;
/**
 * Lo que esta capa usa del cliente de máquinas de cada contexto y de la flota. Los implementan
 * `machinesQuery` y `Fleet` (feature de máquinas), y el shell los inyecta: session no importa features.
 */
type MachinesList = { list(signal?: AbortSignal, options?: { fresh?: boolean }): Promise<Answer> };
type ContextPruning = { pruneContexts(contexts: readonly string[]): void };
/** Las lecturas que el motor responde por workspace (tareas, proyectos, cuentas, modelos). */
const OF_THE_WORKSPACE = new Set(["list_live_sessions", "list_projects", "list_portfolios", "list_accounts", "account_status", "account_limits", "list_models", "list_providers", "list_surfaces", "list_agents"]);
export type ContextRow = { machine: Machine; group: GroupAccount };
/** Rechazos que no cambian solos: sin licencia, o un 403 de workspace u organización ajena. Nunca un 401. */
export const definitiveMachinesRefusal = (answer: Answer) =>
  answer.kind === "license" || (answer.kind === "error" && answer.status === 403 && isDefinitiveWorkspace403(answer.code));

/** Un fallo que pasa solo (red, `408`, `429`, `5xx`): la lista anterior sigue valiendo. */
export const transientMachinesFailure = (answer: Answer) =>
  answer.kind === "error" && (answer.status === null || answer.status === 408 || answer.status === 429 || answer.status >= 500);

/**
 * Todas las organizaciones del conjunto a la vez (plan web varias sesiones § 2.1): cada una con su
 * cliente de máquinas, su `X-Danil-Session` y su eco. La organización de la ventana es la del
 * workspace abierto (`active`). Solo se piden las máquinas de esa organización: las de otra se piden al
 * abrirla.
 */
export function windowContext<Client extends MachinesList>(options: { factory: (context: string) => Client; sessions: Pick<WebSessionCommands, "handle">; groups: () => readonly GroupAccount[]; fallback: () => string | null; active: () => string | null; fleet: () => ContextPruning; revision: () => unknown; onContextsSettled?: (contexts: readonly string[]) => void; onContextState?: (context: string, expired: boolean) => void;
  /** Lo que, al cambiar, invalida el rechazo guardado de un contexto (sus workspaces y el abierto): un workspace nuevo vuelve a pedir. */
  suppressionKey?: (context: string) => string }) {
  const clients = new Map<string, Client>();
  // Contextos con inventario ya leído en esta carga: el primero se une a la lectura de la caché (en curso o vigente);
  // los siguientes releen, porque el estado cambió.
  const inventoried = new Set<string>();
  /** El último rechazo definitivo de cada contexto: las vueltas periódicas no lo vuelven a pedir. */
  const suppressed = new Map<string, { answer: Answer; key: string }>();
  /** Lo último que contestó cada contexto: un fallo pasajero lo conserva y no cierra los sockets de sus máquinas. */
  const answered = new Map<string, ContextRow[]>();
  const keyOf = (context: string) => options.suppressionKey?.(context) ?? "";
  /** El rechazo guardado de `context`, si su clave no cambió; con otra clave se olvida. */
  function heldRefusal(context: string): Answer | null {
    const entry = suppressed.get(context);
    if (!entry) return null;
    if (entry.key === keyOf(context)) return entry.answer;
    suppressed.delete(context);
    return null;
  }
  const groups = options.groups;
  const info = (context: string) => groups().find((g) => g.context === context) ?? null;
  function client(context?: string | null): Client {
    if (!context) throw new Error("session_selection_required");
    let found = clients.get(context);
    if (!found) { found = options.factory(context); clients.set(context, found); }
    return found;
  }
  return {
    client, info, groups,
    /** Olvida los rechazos definitivos (de un contexto o de todos): la próxima vuelta los vuelve a pedir. */
    clearSuppressed(context?: string) { if (context) suppressed.delete(context); else suppressed.clear(); },
    /** `true` si todos los contextos del conjunto están en un rechazo definitivo ya asentado. */
    allSuppressed: () => { const ids = groups().map((g) => g.context); return ids.length > 0 && ids.every((id) => heldRefusal(id) !== null); },
    /**
     * Lo que el router sabe de un contexto. En la web no hay «esta computadora»: una organización
     * Free la sirven sus máquinas conectadas, como cualquier otra (no `localOnly`).
     */
    routing: (context: string) => { const group = info(context); return group ? { ...group, plan: group.plan === "free" ? null : group.plan } : null; },
    /**
     * En la web, una máquina inscrita en la organización del contexto la sirve, aunque sea la Mac de la
     * persona (`kind: personal`, conectada a esa organización): el router por contexto solo usa máquinas
     * `organization` de su organización, y sin esto la personal Free se queda sin máquina («local»).
     */
    fleetKind: (machine: Machine, group: GroupAccount) => (machine.organization_id === group.org ? "organization" as const : "personal" as const),
    /**
     * La hospedada de su organización. `machine-provisioning` dice `hosted | connected` y el contrato viejo
     * `organization | personal`: la Mac o PC de una persona (conectada, con dueño) nunca es la hospedada.
     */
    hosted: (machine: Machine) => !["personal", "connected"].includes(machine.kind ?? "") && !machine.person_id,
    /**
     * Dos computadoras distintas con el mismo nombre en dos organizaciones se distinguen por su
     * organización. La misma (`machine_id`, una conexión para todas sus organizaciones) es una sola:
     * sin sufijo (« · Cuenta de …»).
     */
    machineName: (machine: Machine, group: GroupAccount, rows: readonly ContextRow[]) => {
      const name = machine.name || machine.machine_id;
      return rows.some((row) => row.group.context !== group.context && row.machine.machine_id !== machine.machine_id && (row.machine.name || row.machine.machine_id) === name) ? `${name} · ${group.name}` : name;
    },
    current: () => { options.revision(); const active = options.active(); return active ? info(active) : null; },
    /** Cada orden va al contexto del workspace abierto; la atención del riel, a todos. */
    /**
     * Cada orden va al contexto del workspace abierto; la atención del riel, a todos. Por el relay, el motor
     * exige el workspace de cada lectura del workspace: si aún no hay uno abierto (el arranque), esas órdenes
     * esperan a que el riel abra uno, hasta 10 s, en vez de salir sin workspace.
     */
    engine<T extends { handle: (command: string, args?: Record<string, unknown>, options?: { headers?: HeadersInit }) => Promise<unknown>; activeWorkspace?: () => string | null }>(engine: T) {
      return { handle: async (command: string, args?: Record<string, unknown>, init?: { headers?: HeadersInit }) => {
        const headers = new Headers(init?.headers);
        if (OF_THE_WORKSPACE.has(command) && !headers.has("x-terminus-workspace")) {
          const deadline = Date.now() + 10_000;
          while (!engine.activeWorkspace?.() && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))));
          }
        }
        if (command !== "list_workspace_attention" && !headers.has("x-danil-context")) headers.set("x-danil-context", options.active() ?? options.fallback() ?? "");
        return engine.handle(command, args, { ...init, headers });
      } };
    },
    /**
     * Las máquinas de la organización que se está viendo, con su propio contexto; las de otra que ya se leyeron en
     * esta carga se conservan sin pedirlas otra vez (se releen al volver a verla) y las que nunca se vieron no se
     * piden, tampoco con `force` (ADR 2026-12-06: ninguna petición con el contexto de otra organización). Una que falla no borra las demás, y un fallo que pasa solo
     * (`transientMachinesFailure`) conserva las suyas de la última respuesta. Un contexto con un rechazo definitivo
     * (licencia o 403 de workspace) no se vuelve a pedir en cada vuelta: reusa esa respuesta hasta `force`,
     * `clearSuppressed` o que el contexto salga del conjunto. `answered`: los contextos que contestaron en esta vuelta.
     */
    async inventory(onGroupReady?: (group: GroupAccount, rows: ContextRow[]) => void, inventoryOptions?: { force?: boolean }): Promise<{ answer: Answer; rows: ContextRow[]; answered?: string[] } | null> {
      // Un inventario forzado relee el conjunto: un contexto nuevo o vencido entra en esta misma vuelta.
      const status = await options.sessions.handle("danil_session_status", inventoryOptions?.force ? { fresh: true } : undefined).catch(() => null) as WebSessionStatus | null;
      if (!status || status.state !== "connected") return null;
      const settled = groups();
      const ids = settled.map((g) => g.context);
      for (const id of [...clients.keys()]) if (!ids.includes(id)) clients.delete(id);
      for (const id of [...inventoried]) if (!ids.includes(id)) inventoried.delete(id);
      for (const id of [...suppressed.keys()]) if (!ids.includes(id)) suppressed.delete(id);
      for (const id of [...answered.keys()]) if (!ids.includes(id)) answered.delete(id);
      if (inventoryOptions?.force) suppressed.clear();
      options.fleet().pruneContexts(ids);
      options.onContextsSettled?.(ids);
      const activeContext = options.active() ?? options.fallback();
      // ADR 2026-12-06: solo la organización activa; sin una a la vista (sin contexto en el conjunto), todas.
      const viewed = settled.some((g) => g.context === activeContext) ? settled.filter((g) => g.context === activeContext) : settled;
      const answers = await Promise.all(viewed.map(async (group) => {
        // Sin avisar `onContextState`: un `false` borraría la marca de sesión vencida que otra vía puso en el grupo.
        const held = heldRefusal(group.context);
        if (held) return { group, answer: held };
        const fresh = !!inventoryOptions?.force || inventoried.has(group.context);
        inventoried.add(group.context);
        const answer = await client(group.context).list(undefined, { fresh }).catch(() => ({ kind: "unavailable", status: 0 }) as Answer);
        if (definitiveMachinesRefusal(answer)) suppressed.set(group.context, { answer, key: keyOf(group.context) });
        else suppressed.delete(group.context);
        // Un 401 de un contexto marca solo su grupo; uno que vuelve a contestar se desmarca.
        if (answer.kind === "ok" || answer.kind === "unauthorized") options.onContextState?.(group.context, answer.kind === "unauthorized");
        if (answer.kind === "ok") {
          const groupRows = answer.value.filter((row) => row.organization_id === group.org).map((machine) => ({ machine, group }));
          answered.set(group.context, groupRows);
          onGroupReady?.(group, groupRows);
        } else if (!transientMachinesFailure(answer)) answered.delete(group.context);
        return { group, answer };
      }));
      // Las máquinas de un contexto solo se van si contestó sin ellas, si falló por algo que no pasa solo o si salió del conjunto.
      const ok = answers.filter((a) => a.answer.kind === "ok" || answered.has(a.group.context));
      const kept = settled.filter((g) => answered.has(g.context) && !answers.some((a) => a.group.context === g.context));
      if (!ok.length && !kept.length && answers.length) return { answer: answers[0].answer, rows: [] };
      const rows = settled.filter((g) => ok.some((a) => a.group.context === g.context) || kept.includes(g)).flatMap((group) => answered.get(group.context) ?? []);
      // Los contextos cuya lista contestó en esta vuelta: solo su propia lista quita una máquina fijada por una tarea (`Fleet.pin`).
      const replied = answers.filter((a) => a.answer.kind === "ok").map((a) => a.group.context);
      return { answer: { kind: "ok", value: rows.map((r) => r.machine) } as Answer, rows, answered: replied };
    },
  };
}
