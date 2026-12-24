/** El Free router de plataforma de esta ventana: un anfitrión (Desk o web) y un cliente por motor; sin anfitrión, cerrado. */
import { isPlatformFreeModelPolicy, type FreeModelPolicy } from "../../../../session/src/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../../../session/src/free-model-policy-load.ts";
import { freeRouterCode } from "../../../../session/src/free-router-code.ts";
import { createFreeRouterPlatform, platformScope, type EdgeSend, type EngineCall, type FreeRouterPlatform, type FreeRouterScope } from "./free-router-platform.ts";
import type { WorkspaceList } from "../../../../platform-client/src/workspaces.ts";

export type FreeRouterHost = {
  edge: EdgeSend;
  /** La persona (`/me.id`) y el listado de `/v1/workspaces` de la sesión de plataforma; `null` sin sesión. */
  identity: (workspace?: string) => Promise<{ sub: string; list: unknown } | null>;
  /** Las órdenes del motor que sirve ese workspace del motor; `null`, el motor de la máquina activa. */
  engine: (policy: FreeModelPolicy | null) => EngineCall;
};

export type PlatformFreeRouterSync = "accepted" | "unconsented" | "not_offered" | "unavailable";

/** El código con que el motor nuevo contesta `set_provider_consent` en un workspace que no es personal. */
const PLATFORM_REQUIRED = "free_router.platform_required";

/** Cuántas veces y cada cuánto se relee la política tras instalar el pase, hasta que el motor dé el Router por activo. */
const OFFERED_READS = 5;
const OFFERED_WAIT_MS = 200;

let host: FreeRouterHost | null = null;
let hostGeneration = 0;
/** Salidas en curso en esta ventana: desde que la persona sale hasta que la sesión se cierra, nada la enlaza. */
let leaving = 0;
/** Hasta cuándo otra pestaña de esta sesión está saliendo. Si se cerró a medias, el plazo devuelve el Router. */
let leavingElsewhere = 0;
const LEAVING_ELSEWHERE_MS = 30_000;
let tabs: BroadcastChannel | null = null;
const routers = new Map<string, FreeRouterPlatform>();
const policies = new Map<string, FreeModelPolicy>();
const scopes = new Map<string, FreeRouterScope>();
const syncing = new Map<string, Promise<PlatformFreeRouterSync>>();
const hostListeners = new Set<() => void>();

export function onFreeRouterHostReady(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => { hostListeners.delete(listener); };
}

/** Las pestañas de este navegador comparten la sesión: mientras una sale, las demás no vuelven a enlazar. */
function listenTabs(): void {
  if (tabs || typeof BroadcastChannel === "undefined") return;
  tabs = new BroadcastChannel("danil.web.free-router");
  (tabs as unknown as { unref?: () => void }).unref?.();
  tabs.onmessage = (event: MessageEvent) => {
    leavingElsewhere = event.data === "leaving" ? Date.now() + LEAVING_ELSEWHERE_MS : 0;
    if (leavingElsewhere) forgetLinks();
  };
}

/** Lo que está en curso o programado queda sin efecto; un enlace nuevo empieza de cero. */
function forgetLinks(): void {
  hostGeneration++;
  syncing.clear();
  for (const router of routers.values()) router.close();
}

const closing = () => leaving > 0 || Date.now() < leavingElsewhere;

export function setFreeRouterHost(next: FreeRouterHost | null): void {
  host = next;
  forgetLinks();
  leavingElsewhere = 0;
  if (next) listenTabs();
  else {
    tabs?.close();
    tabs = null;
  }
  routers.clear();
  policies.clear();
  scopes.clear();
  if (next) {
    for (const listener of [...hostListeners]) listener();
  }
}

const keyOf = (policy: FreeModelPolicy) => `${policy.workspace_id}\n${policy.destination_machine ?? ""}`;
const closed = (code = "free_router_unavailable") => ({ code });
const matchesPolicy = (
  remote: { version: number; providers: string[] },
  local: Pick<FreeModelPolicy, "version" | "providers">,
) => remote.version === local.version && remote.providers.length === local.providers.length && remote.providers.every((p) => local.providers.includes(p));

function routerFor(policy: FreeModelPolicy, h: FreeRouterHost): FreeRouterPlatform {
  let router = routers.get(keyOf(policy));
  if (!router) routers.set(keyOf(policy), (router = createFreeRouterPlatform({ edge: h.edge, engine: h.engine(policy) })));
  policies.set(keyOf(policy), policy);
  return router;
}

/** El account de la sesión para este workspace del motor; prefiere coincidencia por `engine_workspace_id`. */
async function scopeOf(policy: FreeModelPolicy, h: FreeRouterHost): Promise<FreeRouterScope> {
  const who = await h.identity(policy.workspace_id).catch(() => null);
  const list = who?.list as WorkspaceList | null | undefined;
  const items = Array.isArray(list?.items) ? list.items : [];
  const matched = items.find((row) => row?.engine_workspace_id === policy.workspace_id)?.id;
  const account = typeof matched === "string" ? matched : list?.active_workspace_id;
  const scope = who && typeof account === "string" ? platformScope(who.list, account, who.sub, policy.workspace_id) : null;
  if (!scope) throw closed();
  return scope;
}

/**
 * Sincroniza el estado del Router de plataforma: si la persona ya consintió para este workspace en cualquier
 * dispositivo, enlaza este motor e instala el pase ES256 sin volver a preguntar. Deduplicado por destino.
 */
export function syncPlatformFreeRouter(policy: FreeModelPolicy): Promise<PlatformFreeRouterSync> {
  const h = host;
  if (!h || closing() || !isPlatformPolicy(policy)) return Promise.resolve("unavailable");
  const key = keyOf(policy);
  const pending = syncing.get(key);
  if (pending) return pending;
  const gen = hostGeneration;
  const run = (async (): Promise<PlatformFreeRouterSync> => {
    let scope: FreeRouterScope;
    try {
      scope = await scopeOf(policy, h);
    } catch {
      return "unavailable";
    }
    if (gen !== hostGeneration) return "unavailable";
    const router = routerFor(policy, h);
    const state = await router.read(scope.account);
    if (gen !== hostGeneration) return "unavailable";
    if (state.kind !== "ready") return "unavailable";
    if (!state.offered) return "not_offered";
    if (!state.consent.accepted || !matchesPolicy(state.policy, policy)) return "unconsented";
    try {
      await router.ensure(scope);
      if (gen !== hostGeneration) return "unavailable";
      scopes.set(key, scope);
      return "accepted";
    } catch {
      return "unavailable";
    }
  })().finally(() => {
    if (syncing.get(key) === run) syncing.delete(key);
  });
  syncing.set(key, run);
  return run;
}

/** Hidrata en segundo plano el pase de plataforma del workspace activo (o destino dado) si la persona ya consintió. */
export async function hydratePlatformFreeRouter(
  captured?: Pick<FreeModelPolicy, "workspace_id" | "destination_machine">,
): Promise<PlatformFreeRouterSync> {
  if (!host) return "unavailable";
  const policy = await loadFreeModelPolicy(captured, true).catch(() => null);
  if (!policy || !isPlatformPolicy(policy)) return "unavailable";
  const result = await syncPlatformFreeRouter(policy);
  if (result === "accepted" && !policy.accepted) {
    // El motor ofrece la superficie con lo último que supo, y eso lo refresca una lectura de la política, por detrás.
    for (let read = 0; read < OFFERED_READS; read++) {
      if ((await loadFreeModelPolicy(policy, true).catch(() => null))?.accepted) break;
      await new Promise((resolve) => setTimeout(resolve, OFFERED_WAIT_MS));
    }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("harness:consentimiento"));
  }
  return result;
}

/** Activar en un workspace de plataforma: el sí en `workspaces` sobre el texto que vio la persona, el vínculo y el pase. */
export async function activatePlatform(policy: FreeModelPolicy): Promise<void> {
  const h = host;
  if (!h || closing()) throw closed();
  const gen = hostGeneration;
  const scope = await scopeOf(policy, h);
  if (gen !== hostGeneration) throw closed();
  const router = routerFor(policy, h);
  const state = await router.read(scope.account);
  if (state.kind !== "ready") throw closed(state.kind === "unavailable" ? state.code : undefined);
  if (!state.offered) throw closed("not_offered");
  // Se acepta solo la política que la persona leyó: otra versión o proveedores es otro texto.
  if (!matchesPolicy(state.policy, policy)) throw closed("policy_changed");
  if (!state.consent.accepted) await router.accept(scope.account, { revision: state.consent.revision, ...state.policy });
  if (gen !== hostGeneration) throw closed();
  await router.link(scope);
  await router.grant(scope);
  scopes.set(keyOf(policy), scope);
}

/** Retirar en un workspace de plataforma: DELETE del consentimiento y luego `clear`, dentro del cliente. */
export async function withdrawPlatform(policy: FreeModelPolicy): Promise<void> {
  const h = host;
  if (!h) throw closed();
  const scope = scopes.get(keyOf(policy)) ?? (await scopeOf(policy, h));
  await routerFor(policy, h).withdraw(scope);
  scopes.delete(keyOf(policy));
}

/**
 * Cierra la sesión con `logout`; antes, cada motor conocido suelta a esta persona (también tras reiniciar la ventana) y se
 * borran sus bindings. Hasta que `logout` termina nada la vuelve a enlazar, y si falla, sigue dentro y el Router vuelve.
 */
export async function signOutPlatform<T>(logout: () => Promise<T>): Promise<T> {
  leaving++;
  tabs?.postMessage("leaving");
  try {
    await releasePerson().catch(() => {});
    return await logout();
  } catch (error) {
    tabs?.postMessage("stayed");
    throw error;
  } finally {
    leaving--;
  }
}

async function releasePerson(): Promise<void> {
  const h = host;
  if (!h) return;
  // Un pase a medio pedir no vuelve a unir a quien está saliendo.
  hostGeneration++;
  syncing.clear();
  const linked = [...routers.values()].flatMap((router) => router.people());
  const who = await h.identity().catch(() => null);
  const subs = new Set([...scopes.values()].map((s) => s.sub).concat(linked, who ? [who.sub] : []));
  if (!routers.has("")) routers.set("", createFreeRouterPlatform({ edge: h.edge, engine: h.engine(null) }));
  await Promise.all([...routers.entries()].map(async ([key, router]) => {
    const engine = key ? h.engine(policies.get(key)!) : h.engine(null);
    const listed = (await engine("list_workspaces", {}).catch(() => null)) as { workspaces?: { id?: unknown }[] } | null;
    const workspaces = (listed?.workspaces ?? []).map((w) => w.id).filter((id): id is string => typeof id === "string");
    await Promise.all([...subs].map((sub) => router.signOut(sub, workspaces).catch(() => {})));
  }));
  scopes.clear();
}

/** El motor marca la política de un workspace que no es personal (campo aditivo); sin la marca, camino personal. */
export const isPlatformPolicy = (policy: FreeModelPolicy): boolean => isPlatformFreeModelPolicy(policy);

/** Si un rechazo del motor pide el camino de plataforma. */
export const needsPlatform = (e: unknown): boolean => freeRouterCode(e) === PLATFORM_REQUIRED;
