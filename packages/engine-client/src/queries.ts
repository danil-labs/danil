/**
 * Caché compartida de lecturas RPC1 del motor sobre `@tanstack/solid-query` v5.
 *
 * - Llave = `["engine", machineId, domain, ...alcance]`, siempre acotada por máquina
 *   (`DEFAULT_ENGINE_MACHINE` cuando no se indica máquina explícita) para impedir
 *   fugas entre máquinas o workspaces.
 * - Deduplica lecturas en vuelo, respeta `staleTime` salvo `fresh: true`, devuelve
 *   copias aisladas vía `structuredClone` y nunca cachea errores (`retry: false`).
 * - Sin red: quien llama pasa `queryFn` con su transporte (`callEngine`, `callShellEngine`,
 *   `invokeNative`, etc.).
 */
import { createDanilQueryClient, FRESH_MS, type QueryClient, type QueryKey } from "../../platform-client/src/queries.ts";

export { createDanilQueryClient, type QueryClient, type QueryKey };

export const ENGINE_QUERY_ROOT = "engine" as const;
export const DEFAULT_ENGINE_MACHINE = "local" as const;

export type EngineDomain = "agents" | "projects" | "liveTurns";

/** Tiempo conservador de vigencia por dominio antes de repetir una lectura RPC1. */
export const ENGINE_STALE_MS = {
  /** `list_agents` por máquina y proyecto: compartido entre dock, menciones, perfil y vista de proyecto. */
  agents: 30_000,
  /** `list_projects` por máquina y workspace: invalidado por mutaciones y eventos del motor. */
  projects: 30_000,
  /** `list_live_turns` por máquina: ventana breve para deduplicar ráfagas entre bandeja, cierre y resync. */
  liveTurns: 1_500,
} as const satisfies Record<EngineDomain, number>;

const machineScope = (machineId?: string | null): string =>
  machineId && machineId.length > 0 ? machineId : DEFAULT_ENGINE_MACHINE;

export const engineQueryKeys = {
  /** Prefijo raíz de todas las lecturas RPC1 del motor. */
  all: () => [ENGINE_QUERY_ROOT] as const,
  /** Todas las lecturas RPC1 de una máquina (útil al desconectar/reconectar esa máquina). */
  machine: (machineId?: string | null) => [ENGINE_QUERY_ROOT, machineScope(machineId)] as const,
  /** Todas las lecturas de un dominio en una máquina concreta. */
  domain: (domain: EngineDomain, machineId?: string | null) =>
    [ENGINE_QUERY_ROOT, machineScope(machineId), domain] as const,
  /** `list_agents` acotado por máquina, workspace y proyecto (`""` = agentes del workspace). */
  agents: (machineId: string | null | undefined, projectId: string, workspaceId?: string | null) =>
    [ENGINE_QUERY_ROOT, machineScope(machineId), "agents", workspaceId ?? "", projectId] as const,
  /** `list_projects` acotado por máquina y workspace. */
  projects: (machineId: string | null | undefined, workspaceId: string | null) =>
    [ENGINE_QUERY_ROOT, machineScope(machineId), "projects", workspaceId ?? ""] as const,
  /** `list_live_turns` acotado por máquina. */
  liveTurns: (machineId?: string | null) =>
    [ENGINE_QUERY_ROOT, machineScope(machineId), "liveTurns"] as const,
};

function cloneIsolated<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : value;
}

export interface FetchEngineQueryOptions<T> {
  queryKey: QueryKey;
  queryFn: () => Promise<T>;
  staleTime: number;
  fresh?: boolean;
}

/**
 * Lee `queryKey` por la caché compartida: deduplica llamadas en vuelo, reutiliza el valor
 * dentro de `staleTime` salvo `fresh: true`, nunca guarda errores y devuelve copia aislada.
 */
export async function fetchEngineQuery<T>(
  client: QueryClient,
  options: FetchEngineQueryOptions<T>,
): Promise<T> {
  const value = await client.fetchQuery({
    queryKey: options.queryKey,
    staleTime: options.fresh ? Math.min(FRESH_MS, options.staleTime) : options.staleTime,
    retry: false,
    queryFn: options.queryFn,
  });
  return cloneIsolated(value);
}

export interface InvalidateEngineScope {
  /** Si se omite (`undefined`), invalida el dominio en todas las máquinas. */
  machineId?: string | null;
  workspaceId?: string | null;
  projectId?: string;
}

/** Invalida un dominio RPC1 (en una máquina/alcance o en todas las máquinas) sin forzar refetch automático. */
export function invalidateEngineDomain(
  client: QueryClient,
  domain: EngineDomain,
  scope?: InvalidateEngineScope,
): void {
  const hasMachine = scope !== undefined && "machineId" in scope;
  const hasWorkspace = scope !== undefined && "workspaceId" in scope;
  const hasProject = scope !== undefined && scope.projectId !== undefined;

  if (hasMachine) {
    if (domain === "agents" && scope.projectId !== undefined && hasWorkspace) {
      void client.invalidateQueries({
        queryKey: engineQueryKeys.agents(scope.machineId, scope.projectId, scope.workspaceId),
        refetchType: "none",
      });
      return;
    }
    if (domain === "projects" && hasWorkspace) {
      void client.invalidateQueries({
        queryKey: engineQueryKeys.projects(scope.machineId, scope.workspaceId ?? null),
        refetchType: "none",
      });
      return;
    }
    if (domain === "agents" && (hasProject || hasWorkspace)) {
      const m = machineScope(scope.machineId);
      void client.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey;
          if (key[0] !== ENGINE_QUERY_ROOT || key[1] !== m || key[2] !== "agents") return false;
          if (hasWorkspace && key[3] !== (scope.workspaceId ?? "")) return false;
          if (hasProject && key[4] !== scope.projectId) return false;
          return true;
        },
        refetchType: "none",
      });
      return;
    }
    void client.invalidateQueries({
      queryKey: engineQueryKeys.domain(domain, scope.machineId),
      refetchType: "none",
    });
    return;
  }

  void client.invalidateQueries({
    predicate: (query) => {
      const key = query.queryKey;
      if (key[0] !== ENGINE_QUERY_ROOT || key[2] !== domain) return false;
      if (hasWorkspace && key[3] !== (scope?.workspaceId ?? "")) return false;
      if (domain === "agents" && hasProject && key[4] !== scope?.projectId) return false;
      return true;
    },
    refetchType: "none",
  });
}

/** Limpia las entradas cacheadas del motor para una máquina concreta o por completo (sin tocar queries de plataforma). */
export function clearEngineQueries(client: QueryClient, machineId?: string | null): void {
  const queryKey = machineId === undefined ? engineQueryKeys.all() : engineQueryKeys.machine(machineId);
  client.removeQueries({ queryKey });
}

let sharedEngineQueryClient: QueryClient | null = null;

/** Conecta el `QueryClient` único de la app (`packages/shell/src/app/query-client.ts`). */
export function setEngineQueryClient(client: QueryClient | null): void {
  sharedEngineQueryClient = client;
}

/** Devuelve el `QueryClient` compartido del shell (o crea uno aislado en pruebas unitarias). */
export function getEngineQueryClient(): QueryClient {
  sharedEngineQueryClient ??= createDanilQueryClient();
  return sharedEngineQueryClient;
}
