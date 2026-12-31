/**
 * El plano de control del teléfono en la web: todo por el borde `/v1` con la cookie de la
 * página, como la web y Desk. La persona y salir (`identity`), las organizaciones
 * (`identity/organizations`), el contexto de la cookie (`identity/sessions`), el catálogo
 * (`/v1/workspaces`) y la máquina de la organización (`/v1/machines`: lista, encendido con su
 * operación y el ticket de un solo uso del canal de datos). Las llamadas de una organización
 * llevan `X-Danil-Session` y solo valen si el borde devuelve el mismo contexto. Nada de
 * Supabase, del plano de control de `computers` ni de la mensajería.
 *
 * Tolerante (regla 10): un 404 o un 501 de la lista es «aún no» y quien llama reintenta solo;
 * un 401 avisa la sesión vencida. Sin React Native: se prueba en Node.
 */
import { freeRouterWebEdge } from "../../../../packages/features/settings/src/queries/free-router-web-edge.ts";
import { classifyTicketAdmissionFailure } from "../../../../packages/features/machines/src/model/relay-frames.ts";
import { availableDanilCredits } from "../../../../packages/platform-client/src/treasury.ts";
import { canBuyCredits, type CreditsAccess, danilCreditsState } from "../../../../packages/ui/src/lib/tasks/credits-access.ts";
import type { Answer, Computer } from "../../../../packages/platform-client/src/api.ts";
import { webCredentialSource } from "../../../../packages/platform-client/src/credentials.ts";
import { type EdgeDeployment, EdgeError, type EdgeTransport, edgeIdentity, edgeTransport } from "../../../../packages/platform-client/src/edge.ts";
import type { GithubSource } from "../../../../packages/platform-client/src/github.ts";
import type { OrganizationSource } from "../../../../packages/platform-client/src/organizations.ts";
import type { Admission as MachineAdmission } from "../../../../packages/platform-client/src/machines-config.ts";
import {
  DEFAULT_RELAY_ORIGINS,
  machineToComputer,
  machinesClient,
  wokeOf,
} from "../../../../packages/platform-client/src/machines.ts";
import type { WorkspaceAgentsSend } from "../../../../packages/platform-client/src/workspace-agents.ts";
import { type EdgeContext, type EdgeSessionSet, NO_SESSIONS, readSessionSet, sessionSetOf } from "./edge-sessions.ts";
import { type CatalogOwner, resolveTaskMachine, type TaskMachine, workspaceOwners } from "./task-machine.ts";
import { ofOrganization } from "../../../../packages/features/machines/src/queries/task-machine.ts";
import { uploadWorkspaceOf, type UploadSend } from "../../../../packages/platform-client/src/uploads.ts";
import {
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  parseWorkspaceProject,
  parseWorkspaceProjectsSnapshot,
  workspaceProjectCreatePayload,
  workspaceProjectPath,
  workspaceProjectTaskPath,
  workspaceProjectUpdatePayload,
  workspaceProjectsPath,
} from "./workspaceProjects.ts";
import { catalogPage, type EdgeWorkspace, workspaceRead, type WorkspaceRead } from "./edge-workspaces.ts";

export type EdgeOptions = {
  fetch?: typeof fetch;
  /** Orígenes exactos del relay que pueden recibir el ticket; sin lista, los de Desk y la web. */
  relayOrigins?: readonly string[];
  /** Un 401 de cualquier llamada: la sesión del borde venció. */
  onUnauthorized?: () => void;
  /** El contexto de la organización activa. Sin él, la llamada usa el contexto por omisión del borde. */
  context?: () => string | null;
  /** La organización de ese contexto. Si está, el eco tiene que traer la misma. */
  organization?: () => string | null;
  /** El borde contestó `organization_selection_required`: hay que elegir organización. */
  onSelectionRequired?: () => void;
  /** El contexto con el que entró la persona si el de omisión está cerrado (`edgeSession.context`); si no, `null`. */
  entered?: () => EdgeContext | null;
};

export type { EdgeWorkspace };

/** El saldo de la organización activa y lo que treasury dice de Danil Credits para esta persona. */
const CREDITS_FRESH_MS = 30_000;

export type CreditsReading = CreditsAccess & { org: string; amount: number };

/**
 * El borde que fijó la compilación (`EXPO_PUBLIC_DANIL_EDGE_ORIGIN`, desde `DANIL_WEB_API_ORIGIN`),
 * o null si la compilacion no configura el borde.
 */
export function edgeDeployment(env: Record<string, string | undefined>): EdgeDeployment | null {
  const raw = env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN?.trim();
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.href !== `${url.origin}/` || url.username || url.password) throw new Error("invalid_edge_origin");
  const timeoutMs = Number(env.EXPO_PUBLIC_DANIL_EDGE_TIMEOUT_MS ?? 15_000);
  return { origin: url.origin, timeoutMs: Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 60_000 ? timeoutMs : 15_000 };
}

/** Los orígenes del relay de la compilación (`EXPO_PUBLIC_DANIL_RELAY_ORIGINS`, separados por coma). */
export function relayOriginsOf(raw: string | undefined): readonly string[] {
  const list = (raw ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_RELAY_ORIGINS;
}

export function edgeControlPlane(deployment: EdgeDeployment, options: EdgeOptions = {}) {
  const raw = edgeTransport(deployment, options.fetch);
  const seen = async (work: () => Promise<Response>) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof EdgeError && error.status === 401) options.onUnauthorized?.();
      throw error;
    }
  };
  const transport: EdgeTransport = {
    call: (path, init) => seen(() => raw.call(path, init)),
    mutation: (path, init) => seen(() => raw.mutation(path, init)),
  };
  const scoped = scopedTransport(transport, () => options.context?.() ?? null, () => options.organization?.() ?? null);
  const machines = machinesClient({ endpoint: `${deployment.origin}/v1`, transport: scoped, relayOrigins: options.relayOrigins ?? DEFAULT_RELAY_ORIGINS });
  /**
   * Las máquinas de una tarea de otra organización: un cliente con el contexto fijo de esa organización (y su eco), nunca
   * el de la cookie. Sin contexto, o el mismo de las demás llamadas, es el de siempre.
   */
  const orgOfContext = new Map<string, string>();
  const contextByOrg = new Map<string, string>();
  const seats = new Map<string, EdgeContext>();
  let creditsHeld: { key: string; at: number; reading: CreditsReading } | null = null;
  const readCredits = async (active: string | null, org: string): Promise<CreditsReading | null> => {
    try {
      const body: unknown = await (await scoped.call("credits/balance")).json();
      const amount = availableDanilCredits(body, org);
      const seat = active ? seats.get(active) : undefined;
      return amount === null ? null : { org, amount, state: danilCreditsState(body), personal: seat?.personal ?? null, canBuy: canBuyCredits(seat?.role) };
    } catch {
      return null;
    }
  };
  const clients = new Map<string, ReturnType<typeof machinesClient>>();
  const machinesIn = (context?: string) => {
    // Con contexto explícito, siempre un cliente con ese contexto fijo: un cambio de organización a media llamada no
    // manda el ticket de una máquina fijada con el contexto de otra.
    if (!context) return machines;
    let client = clients.get(context);
    if (!client) {
      // Sin el aviso de 401 de la cuenta: un 401/403 con el contexto de otra organización es de esa membresía (la flota
      // suelta esa máquina), no cierra la sesión de la persona.
      client = machinesClient({ endpoint: `${deployment.origin}/v1`, transport: scopedTransport(raw, () => context, () => orgOfContext.get(context) ?? null), relayOrigins: options.relayOrigins ?? DEFAULT_RELAY_ORIGINS });
      clients.set(context, client);
    }
    return client;
  };
  /** Quien quiere saber los contextos de cada conjunto recién leído (la flota suelta las fijaciones que ya no están). */
  const sessionListeners = new Set<(contexts: string[]) => void>();
  let owners: Promise<Map<string, CatalogOwner> | null> | null = null;
  const relayOrigin = (options.relayOrigins ?? DEFAULT_RELAY_ORIGINS)[0];

  // Con el contexto por omisión cerrado, sin encabezado también estas contestan 401.
  const entered = scopedTransport(transport, () => options.entered?.()?.id ?? null, () => options.entered?.()?.org ?? null);
  const organizations: OrganizationSource = {
    capabilities: async () => (await transport.call("capabilities")).json(),
    list: async () => (await entered.call("identity/organizations")).json(),
    select: async (id, key) =>
      (
        await entered.mutation("identity/organizations/select", {
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify({ organization_id: id }),
        })
      ).json(),
  };

  return {
    // Identity decide la sesión: sus 401 no pasan por el aviso, que lo vuelve a preguntar a ella.
    identity: {
      ...edgeIdentity(raw, deployment.origin),
      /** La persona del contexto dado; sin él, la del contexto por omisión, que identity renueva sola si venció. */
      me: (context?: EdgeContext | null, signal?: AbortSignal) =>
        edgeIdentity(context ? scopedTransport(raw, () => context.id, () => context.org) : raw, deployment.origin).me(signal),
    },
    organizations,
    /** Adonde abre el canal de datos; la URL exacta la trae cada ticket. */
    relayOrigin,
    /** Quién y qué sigue en la cookie: sin personas si la sesión terminó (401 o conjunto vacío) y `null` si no se sabe. */
    async signedIn(signal?: AbortSignal): Promise<EdgeSessionSet | null> {
      try {
        return readSessionSet(await (await raw.call("identity/sessions", signal ? { signal } : undefined)).json());
      } catch (error) {
        return error instanceof EdgeError && error.status === 401 ? NO_SESSIONS : null;
      }
    },
    /** El conjunto de la cookie, sin contexto: de aquí sale la organización de las demás llamadas. */
    async sessions(): Promise<EdgeSessionSet | null> {
      try {
        const set = sessionSetOf(await (await transport.call("identity/sessions")).json());
        contextByOrg.clear();
        seats.clear();
        for (const context of set.contexts) {
          orgOfContext.set(context.id, context.org);
          seats.set(context.id, context);
          if (!contextByOrg.has(context.org)) contextByOrg.set(context.org, context.id);
        }
        for (const listener of [...sessionListeners]) listener(set.contexts.map((context) => context.id));
        return set;
      } catch {
        return null;
      }
    },
    /** Fuente de `/v1/credentials/github*` acotada al contexto de `orgId` (o al contexto activo). */
    githubSource(orgId?: string | null): GithubSource {
      const targetOrg = orgId?.trim() || null;
      const targetTransport: EdgeTransport =
        targetOrg && targetOrg !== options.organization?.()
          ? {
              call: async (path, init) => {
                const ctx = contextByOrg.get(targetOrg);
                if (!ctx) throw new EdgeError(403, null, "organization_context_unavailable");
                return scopedTransport(transport, () => ctx, () => targetOrg).call(path, init);
              },
              mutation: async (path, init) => {
                const ctx = contextByOrg.get(targetOrg);
                if (!ctx) throw new EdgeError(403, null, "organization_context_unavailable");
                return scopedTransport(transport, () => ctx, () => targetOrg).mutation(path, init);
              },
            }
          : scoped;
      return webCredentialSource(deployment.origin, targetTransport);
    },
    /**
     * La máquina de la organización como `Computer`. Una personal no se enciende desde la nube.
     * El borde decide el resto (`not_remotely_startable`).
     */
    async computers(): Promise<Answer<Computer[]>> {
      const answer = await machines.list();
      if (answer.kind === "error" && answer.code === "organization_selection_required") options.onSelectionRequired?.();
      if (answer.kind === "ok") return { kind: "ok", value: answer.value.map((m) => machineToComputer(m)) };
      if (answer.kind === "unavailable") return { kind: "error", status: answer.status };
      return answer;
    },
    /** Los workspaces de la organización. `null`: el catálogo no contestó y se conserva la lista de antes. */
    async workspaces(): Promise<Answer<EdgeWorkspace[]> | null> {
      try {
        const read = await readCatalog(scoped.call.bind(scoped));
        if (read.kind === "unavailable") return null;
        if (read.kind === "organization") {
          options.onSelectionRequired?.();
          return { kind: "error", status: 403, code: "organization_selection_required" };
        }
        if (read.kind === "workspace") return { kind: "error", status: 403, code: "no_workspace_access" };
        return { kind: "ok", value: read.value };
      } catch (error) {
        if (error instanceof EdgeError && error.status === 401) return { kind: "unauthorized" };
        return null;
      }
    },
    async wake(id: string): Promise<boolean | "not_startable"> {
      return wokeOf(await machines.wake(id));
    },
    /**
     * `GET /v1/credits/balance` de la organización activa. `null` si no contesta, si la tarea es de otra organización
     * (`context`) o si la respuesta no es de esta: sin saber no se avisa. Vale 30 s, como en la web; `fresh` la pide otra vez.
     */
    async creditsAccess(context?: string | null, fresh = false): Promise<CreditsReading | null> {
      const active = options.context?.() ?? null;
      const org = options.organization?.() ?? null;
      if (!org || (context && context !== active)) return null;
      const key = `${active ?? ""}\n${org}`;
      if (!fresh && creditsHeld?.key === key && Date.now() - creditsHeld.at < CREDITS_FRESH_MS) return creditsHeld.reading;
      const reading = await readCredits(active, org);
      creditsHeld = reading && { key, at: Date.now(), reading };
      return reading;
    },
    /** El pase del Router IA gratis: el cliente de la web sobre la sesión y el contexto del teléfono. */
    freeRouter: freeRouterWebEdge(scoped),
    /** El túnel de un puerto de la máquina (`port_tunnel_v1`): registrar, ticket de un solo uso y cerrar. */
    tunnels: {
      openTunnel: (id: string, tunnel: { tunnel_id: string; port: number }) => machines.openTunnel(id, tunnel),
      closeTunnel: (id: string, tunnelId: string) => machines.closeTunnel(id, tunnelId),
      tunnelTicket: (id: string, tunnelId: string) => machines.tunnelTicket(id, tunnelId),
    },
    /** Avisa los contextos de cada conjunto de sesiones leído (no pide nada por sí mismo). */
    onSessionContexts(listener: (contexts: string[]) => void): () => void {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    /**
     * La máquina de una tarea de otra organización de la persona (`task-machine.ts`): el catálogo de la persona (una
     * vez por carga) con el contexto de esa organización (alta perezosa si falta) y una lectura de `/v1/machines` con
     * él. Nunca cambia `default_context`.
     */
    async taskMachine(machine: string, workspace: string): Promise<TaskMachine | null> {
      const read = () => transport.call("identity/sessions/catalog").then(async (response) => workspaceOwners(await response.json()));
      return resolveTaskMachine({
        owners: (fresh) => {
          if (fresh || !owners) owners = read().catch(() => { owners = null; return null; });
          return owners;
        },
        // Solo esa organización, sin tocar las demás ni `default_context`; un rechazo (SSO, MFA, suspendida) falla cerrado.
        admit: async (org, session) => {
          await raw.mutation("identity/contexts", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({ organization: org, ...(session ? { session_id: session } : {}) }),
          });
          return true;
        },
        machinesIn: async (context, org) => {
          orgOfContext.set(context, org);
          const answer = await machinesIn(context).list();
          // Solo las máquinas de esa organización: una fila de otra nunca se fija con este contexto.
          if (answer.kind === "ok") return { kind: "ok", value: answer.value.filter((m) => ofOrganization(m, org)).map((m) => machineToComputer(m)) };
          if (answer.kind === "unavailable") return { kind: "error", status: answer.status };
          return answer;
        },
      }, machine, workspace);
    },
    async wakeWithAdmission(id: string, context?: string): Promise<boolean | "not_startable" | { ok: true; admission: MachineAdmission }> {
      const answer = await machinesIn(context).wake(id);
      return answer.kind === "ok" ? { ok: true, admission: answer.value } : wokeOf(answer);
    },
    async admit(id: string, context?: string): Promise<MachineAdmission> {
      const answer = await machinesIn(context).admission(id, { allowOffline: true });
      if (answer.kind === "ok") return answer.value;
      const failure = classifyTicketAdmissionFailure(answer);
      const error = new Error(failure.code) as Error & {
        code: string;
        kind: "blocked" | "retry";
        detail?: string;
        status?: number | null;
        retryAfterMs?: number;
        maxRetries?: number;
      };
      error.code = failure.code;
      error.kind = failure.kind;
      if (failure.kind === "blocked" && failure.detail !== undefined) error.detail = failure.detail;
      if (answer.kind === "error" || answer.kind === "unavailable") error.status = answer.status;
      // Un 401 del ticket con el contexto de otra organización es membresía perdida: la flota la suelta (falla cerrado).
      if (answer.kind === "unauthorized") error.status = 401;
      if (failure.kind === "retry" && failure.retryAfterMs !== undefined) error.retryAfterMs = failure.retryAfterMs;
      if (failure.kind === "retry" && failure.maxRetries !== undefined) error.maxRetries = failure.maxRetries;
      throw error;
    },
    /** Lista de Proyectos del workspace (`/v1/workspaces/:id/projects`); `null` si devuelve 404/501 o falla. */
    async workspaceProjects(accountWorkspaceId: string): Promise<WorkspaceProject[] | null> {
      const path = workspaceProjectsPath(accountWorkspaceId);
      if (!path) return null;
      try {
        const response = await scoped.call(path);
        return parseWorkspaceProjectsSnapshot(await response.json())?.projects ?? null;
      } catch {
        return null;
      }
    },
    /** Crea un Proyecto en el borde (`/v1/workspaces/:id/projects`); `null` si aún no existe (404/501) o falla. */
    async createWorkspaceProject(
      accountWorkspaceId: string,
      input: CreateWorkspaceProjectInput,
    ): Promise<WorkspaceProject | null> {
      const path = workspaceProjectsPath(accountWorkspaceId);
      if (!path) return null;
      try {
        const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        const response = await scoped.mutation(path, {
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify(workspaceProjectCreatePayload(input)),
        });
        return parseWorkspaceProject(await response.json());
      } catch {
        return null;
      }
    },
    /** Actualiza un Proyecto en el borde (`PATCH /v1/workspaces/:id/projects/:projectId`); `null` si falla. */
    async updateWorkspaceProject(
      accountWorkspaceId: string,
      projectId: string,
      patch: UpdateWorkspaceProjectInput,
    ): Promise<WorkspaceProject | null> {
      const path = workspaceProjectPath(accountWorkspaceId, projectId);
      if (!path) return null;
      try {
        const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        const response = await scoped.mutation(path, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify(workspaceProjectUpdatePayload(patch)),
        });
        return parseWorkspaceProject(await response.json());
      } catch {
        return null;
      }
    },
    /** Vincula una tarea a un Proyecto en el borde (`PUT /v1/workspaces/:id/projects/tasks/:taskRef`). */
    async assignWorkspaceProjectTask(
      accountWorkspaceId: string,
      taskRef: string,
      projectId: string | null,
    ): Promise<boolean> {
      const path = workspaceProjectTaskPath(accountWorkspaceId, taskRef);
      if (!path) return false;
      try {
        const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        await scoped.mutation(path, {
          method: "PUT",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify({ project_id: projectId }),
        });
        return true;
      } catch {
        return false;
      }
    },
    /** Archiva un Proyecto en el borde (`DELETE /v1/workspaces/:id/projects/:projectId`); `false` si falla. */
    async archiveWorkspaceProject(accountWorkspaceId: string, projectId: string): Promise<boolean> {
      const path = workspaceProjectPath(accountWorkspaceId, projectId);
      if (!path) return false;
      try {
        const key = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        await scoped.mutation(path, {
          method: "DELETE",
          headers: { "Idempotency-Key": key },
        });
        return true;
      } catch {
        return false;
      }
    },
    /**
     * Las rutas de subida de archivos de tareas (`/v1/workspaces/{id}/uploads…`) con el contexto
     * del teléfono y `X-Danil-Workspace` igual al id de la ruta. Contesta el status tal cual,
     * como `danil_edge_fetch`: el cliente (`uploads.ts`) decide qué reintenta.
     */
    uploadSend: (async (method, path, body, key) => {
      const workspace = uploadWorkspaceOf(path);
      if (!workspace) throw { detail: "invalid_request" };
      const headers: Record<string, string> = { "X-Danil-Workspace": workspace };
      try {
        const response = method === "GET"
          ? await scoped.call(path.slice(4), { headers })
          : await scoped.mutation(path.slice(4), {
              method,
              headers: { ...headers, "Content-Type": "application/json", "Idempotency-Key": key ?? globalThis.crypto.randomUUID() },
              body: JSON.stringify(body ?? {}),
            });
        const json = response.status === 204 ? undefined : await response.json().catch(() => null);
        return { status: response.status, body: json };
      } catch (error) {
        if (!(error instanceof EdgeError)) throw { detail: "unavailable" };
        const wait = Number(error.retryAfter);
        return { status: error.status, body: error.code ? { code: error.code } : null, ...(Number.isFinite(wait) && wait >= 0 && error.retryAfter ? { retry_after_ms: wait * 1000 } : {}) };
      }
    }) as UploadSend,
    /**
     * El árbol `.agents/` de un workspace (`platform/workspace-agents-v1`) con el contexto activo:
     * contesta el status y el `code` del borde en vez de lanzar, para que quien llama decida.
     */
    agents: (async (_context, method, path, body, key) => {
      if (!path.startsWith("/v1/workspaces/")) return { status: 400, body: { code: "invalid_request" } };
      try {
        const response = method === "GET"
          ? await scoped.call(path.slice(4))
          : await scoped.mutation(path.slice(4), {
              // La clave del intento: cada reintento de la misma instalación repite la suya.
              headers: { "Content-Type": "application/json", "Idempotency-Key": key ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}` },
              body: JSON.stringify(body ?? {}),
            });
        return { status: response.status, body: await response.json().catch(() => null) };
      } catch (error) {
        if (error instanceof EdgeError) return { status: error.status, body: error.code ? { code: error.code } : null };
        throw { detail: "unavailable" };
      }
    }) satisfies WorkspaceAgentsSend,
    /** Logo compartido del workspace servido por el borde (`/v1/workspaces/:id/logo`); `null` si falla. */
    async workspaceLogo(logoUrl: string): Promise<Blob | null> {
      if (!logoUrl.startsWith("/v1/workspaces/")) return null;
      const path = logoUrl.slice(4);
      try {
        const versioned = /[?&]v=[1-9][0-9]*/.test(logoUrl);
        const response = await scoped.call(path, {
          headers: { Accept: "image/*" },
          cache: versioned ? "default" : "no-cache",
        });
        return await response.blob();
      } catch {
        return null;
      }
    },
  };
}

export type EdgeControlPlane = ReturnType<typeof edgeControlPlane>;

/** Pone el contexto y rechaza una respuesta cuyo eco no es ese contexto y su organización. */
function scopedTransport(raw: EdgeTransport, context: () => string | null, organization: () => string | null): EdgeTransport {
  const prepared = (init: RequestInit | undefined) => {
    const ctx = context();
    if (!ctx) return { ctx, init };
    const headers = new Headers(init?.headers);
    headers.set("X-Danil-Session", ctx);
    return { ctx, init: { ...init, headers } };
  };
  const echoed = async (response: Response, ctx: string | null) => {
    if (!ctx) return response;
    const applied = response.headers.get("X-Danil-Session-Applied");
    const org = response.headers.get("X-Danil-Session-Applied-Org");
    const expect = organization();
    if (applied !== ctx || !org || (expect !== null && org !== expect)) {
      await response.body?.cancel();
      throw new EdgeError(503, null, "session_echo_mismatch");
    }
    return response;
  };
  return {
    call: async (path, init) => {
      const next = prepared(init);
      return echoed(await raw.call(path, next.init), next.ctx);
    },
    mutation: async (path, init) => {
      const next = prepared(init);
      return echoed(await raw.mutation(path, next.init), next.ctx);
    },
  };
}

/** Todas las páginas del catálogo. Un cursor repetido o una página ilegible no se usan. */
async function readCatalog(call: EdgeTransport["call"]): Promise<WorkspaceRead> {
  const pages: { rows: EdgeWorkspace[]; next: string | null; empty: string | null }[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    let response: Response;
    try {
      response = await call(cursor ? `workspaces?cursor=${encodeURIComponent(cursor)}` : "workspaces");
    } catch (error) {
      if (error instanceof EdgeError && error.status === 403 && error.code === "organization_selection_required") return { kind: "organization" };
      if (error instanceof EdgeError && error.status === 401) throw error;
      return { kind: "unavailable" };
    }
    const body = await response.json().catch(() => null);
    let page: ReturnType<typeof catalogPage>;
    try {
      page = catalogPage(body);
    } catch {
      return { kind: "unavailable" };
    }
    pages.push(page);
    cursor = page.next;
    if (cursor && seen.has(cursor)) return { kind: "unavailable" };
    if (cursor) seen.add(cursor);
  } while (cursor);
  return workspaceRead(pages);
}
