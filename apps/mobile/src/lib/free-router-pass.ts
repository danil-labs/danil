/**
 * El pase del Router IA gratis en `/m/`: el mismo cliente de la web y Desk (`free-router-session.ts`), con las máquinas
 * del teléfono. Un motor recién encendido no lo tiene, así que el teléfono lo pide y lo renueva; nada de esto enciende
 * una máquina. Sin React: se prueba en Node.
 */
import type { AppCommand } from "@danil/protocol";
import type { EdgeSend } from "../../../../packages/features/settings/src/queries/free-router-platform.ts";
import { hydratePlatformFreeRouter, setFreeRouterHost, signOutPlatform } from "../../../../packages/features/settings/src/queries/free-router-session.ts";
import { sendTurn } from "../../../../packages/features/chat/src/queries/subtask-send.ts";
import type { FreeModelPolicy } from "../../../../packages/session/src/free-model-policy.ts";
import { createPassLedger, type PassStatus } from "../../../../packages/session/src/free-router-wait.ts";
import type { EdgeWorkspace } from "./edge-workspaces.ts";
import type { OpenedSession } from "@danil/protocol";
import { HostError, type Host } from "./hosts.ts";

export type FreeRouterPhone = {
  edge: EdgeSend;
  person: string;
  hosts: () => readonly Host[];
  /** Los workspaces de la organización con que habla el teléfono; `null` mientras se leen. */
  registry: () => readonly EdgeWorkspace[] | null;
  policy: (host: Host, workspace: string) => Promise<(Pick<FreeModelPolicy, "workspace_id" | "version" | "providers" | "accepted" | "authority">) | null>;
};

let phone: FreeRouterPhone | null = null;

/** Las filas del registro, como las lee el cliente del pase; todas son de la organización del teléfono. */
function listFor(rows: readonly EdgeWorkspace[], workspace?: string) {
  const items = rows.flatMap((row) => (row.account_id && row.organization_id ? [{ id: row.account_id, org: row.organization_id, engine_workspace_id: row.id }] : []));
  return { items, active_workspace_id: items.find((row) => row.engine_workspace_id === workspace)?.id ?? null };
}

export function installFreeRouter(next: FreeRouterPhone | null): void {
  phone = next;
  ledger.clear();
  asking.clear();
  asked.clear();
  if (!next) return setFreeRouterHost(null);
  const on = (id?: string) => next.hosts().find((host) => host.id === id);
  setFreeRouterHost({
    edge: next.edge,
    identity: async (workspace) => ({ sub: next.person, list: listFor(next.registry() ?? [], workspace) }),
    engine: (policy) => async (command, args) => {
      // Al salir, el teléfono solo suelta las máquinas que enlazó: sin destino no toca ninguna otra (la Mac de la persona).
      const host = on(policy?.destination_machine);
      if (!host) throw new HostError("machine_off");
      return (await host.call(command as AppCommand, typeof args.workspace === "string" ? args.workspace : (policy?.workspace_id ?? null), args)).value;
    },
    policy: async (target) => {
      const host = target && on(target.destination_machine);
      const read = host ? await next.policy(host, target.workspace_id) : null;
      return read && host ? { acceptance_ref: "", enabled: true, lines: [], terms: [], ...read, destination_machine: host.id } : null;
    },
  });
}

/** Pide (o renueva) el pase para ese workspace en esa máquina. Uno de otra organización no tiene pase aquí. */
export async function requestPass(host: Host, workspace: string, owned?: () => void): Promise<PassStatus> {
  const rows = phone?.registry();
  if (!phone || (rows && !rows.some((row) => row.id === workspace))) return "not_offered";
  const key = `${host.id}\n${workspace}`;
  if (!asked.has(key)) { asking.add(key); changed(); }
  const status = await hydratePlatformFreeRouter({ workspace_id: workspace, destination_machine: host.id }, () => { ledger.owned(key); owned?.(); });
  ledger.settle(key, status);
  asked.add(key);
  if (asking.delete(key)) changed();
  return status;
}

const watchers = new Set<() => void>();
function changed(): void { for (const watcher of [...watchers]) watcher(); }

const ledger = createPassLedger(changed);
/** Dónde se pregunta por primera vez, y dónde ya se supo. */
const asking = new Set<string>();
const asked = new Set<string>();
/** Dónde tiene Router la persona, o se está preguntando: ahí no se le dice que falte un proveedor. */
export const hasRouter = (host: string | undefined, workspace: string | null) => ledger.has(`${host}\n${workspace}`) || asking.has(`${host}\n${workspace}`);
/** Si allí solo falta el pase: se puede mandar, y el envío lo espera. */
export const awaitsPass = (host: string | undefined, workspace: string | null) => ledger.awaits(`${host}\n${workspace}`);
/** Si el pase ya está puesto y el motor tuvo tiempo de ofrecer el Router. */
export const passGranted = (host: string | undefined, workspace: string | null) => ledger.granted(`${host}\n${workspace}`);
/** Esa máquina se apagó: su motor nuevo empieza sin pase. */
export const passLost = (host: string, workspace: string) => ledger.off(`${host}\n${workspace}`);

const preparing = new Map<string, number>();

/** Un envío de esa tarea (sin `session`, de una nueva) espera el pase: su pantalla dice que se está preparando. */
export function setPreparing(host: string, session: string | null, waiting: boolean): void {
  const key = `${host}\n${session ?? ""}`;
  preparing.set(key, Math.max(0, (preparing.get(key) ?? 0) + (waiting ? 1 : -1)));
  changed();
}
export const isPreparing = (host: string | undefined, session: string | null = null) => !!host && (preparing.get(`${host}\n${session ?? ""}`) ?? 0) > 0;
export function watchRouter(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}

/** Cierra la sesión del teléfono; antes, sus máquinas sueltan a la persona. Sin confirmación del borde, sigue dentro. */
export const closeSession = (session: { signOut(): Promise<boolean> } | null) => signOutPlatform(async () => {
  if (!session || !(await session.signOut())) throw new Error("sign_out_unconfirmed");
});

/** El pase no llegó a tiempo: el mensaje sigue en el cuadro para reintentarlo. */
export const passLateError = () => new HostError("free_router_late", "surfaces.free_late");
const isLate = (error: unknown) => (error as { what?: { clave?: unknown } } | null)?.what?.clave === "surfaces.free_late";

/** El último turno que se veía al mandar a una subtarea. */
export type SubtaskAnchor = { afterTurn: string | null };

/**
 * Manda el turno; si el motor lo rechaza por falta de pase, espera el pase y lo manda otra vez, como la web. En una
 * subtarea, antes de repetir comprueba que no haya quedado guardado.
 */
export async function sendWithPass(host: Host, workspace: string, model: string | null, args: Record<string, unknown> & { session?: string | null }, subtask?: SubtaskAnchor): Promise<{ value: string }> {
  const read = async () => {
    const answer = await host.call<OpenedSession | null>("load_session", workspace, { project: args.project, id: args.session, history_request: { version: 1, before: null, revision: null } });
    // Una copia de la máquina apagada no dice qué guardó el motor.
    return answer.cachedAt === null ? answer.value : null;
  };
  try {
    return await sendTurn(model, (owned) => requestPass(host, workspace, owned), () => host.call<string>("send_message", workspace, args), (waiting) => setPreparing(host.id, args.session ?? null, waiting),
      subtask && { ...subtask, text: String(args.prompt ?? ""), read, wake: host.power() === "on" ? undefined : async () => { await host.wake(); return host.power() === "on"; } });
  } catch (error) {
    throw isLate(error) ? passLateError() : error;
  }
}
