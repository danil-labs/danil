/** El Free router de plataforma de esta ventana: un anfitrión (Desk o web) y un cliente por motor; sin anfitrión, cerrado. */
import { isPlatformFreeModelPolicy, type FreeModelPolicy } from "../../../../session/src/free-model-policy.ts";
import { freeRouterCode } from "../../../../session/src/free-router-code.ts";
import type { PassStatus } from "../../../../session/src/free-router-wait.ts";
import { createFreeRouterPlatform, isTransientRefusal, platformScope, type EdgeSend, type EngineCall, type FreeRouterPlatform, type FreeRouterScope } from "./free-router-platform.ts";
import type { WorkspaceList } from "../../../../platform-client/src/workspaces.ts";

export type FreeRouterHost = {
  edge: EdgeSend;
  /** La persona (`/me.id`) y el listado de `/v1/workspaces` de la sesión de plataforma; `null` sin sesión. */
  identity: (workspace?: string) => Promise<{ sub: string; list: unknown } | null>;
  /** Las órdenes del motor que sirve ese workspace del motor; `null`, el motor de la máquina activa. */
  engine: (policy: FreeModelPolicy | null) => EngineCall;
  /** La política de ese destino, o del activo sin él, leída en vivo de su motor; `null` si no la dice. */
  policy: (captured?: PolicyTarget) => Promise<FreeModelPolicy | null>;
};
type PolicyTarget = Pick<FreeModelPolicy, "workspace_id" | "destination_machine">;

export type PlatformFreeRouterSync = PassStatus;

/** El código con que el motor nuevo contesta `set_provider_consent` en un workspace que no es personal. */
const PLATFORM_REQUIRED = "free_router.platform_required";

/** Cuántas veces y cada cuánto se relee la política tras instalar el pase, hasta que el motor dé el Router por activo. */
const OFFERED_READS = 5;
const OFFERED_WAIT_MS = 200;

let host: FreeRouterHost | null = null;
let hostGeneration = 0;
/** Quién sale: sin `sub`, toda la sesión; con `org`, solo esa organización de la persona. */
export type Leaver = { sub?: string; org?: string };
type TabNote = Leaver & { kind: "leaving" | "stayed" | "opened" };
/** Salidas en curso en esta ventana: desde que la persona sale hasta que su sesión se cierra, nada la enlaza. */
const leaving = new Set<Leaver>();
/** Quién sale en otra pestaña y hasta cuándo se le cree. Si se cerró a medias, el plazo devuelve el Router. */
const leavingElsewhere = new Map<string, { who: Leaver; until: number }>();
const LEAVING_ELSEWHERE_MS = 30_000;
/** Cada cuánto se repite el aviso: un cierre de sesión lento puede durar más que ese plazo. */
const LEAVING_BEAT_MS = 5_000;
/** Cuánto retrasa el cierre de sesión una máquina que no contesta; la baja sigue por detrás. */
const RELEASE_WAIT_MS = 10_000;
/** Las salidas que supo esta ventana, en orden: lo que ya estaba a medio pedir mira si la suya llegó después. */
const departures: Leaver[] = [];
let tabs: BroadcastChannel | null = null;
const routers = new Map<string, FreeRouterPlatform>();
const policies = new Map<string, FreeModelPolicy>();
const scopes = new Map<string, FreeRouterScope>();
const syncing = new Map<string, { run: Promise<PlatformFreeRouterSync>; stale: () => boolean; owned: Promise<unknown> }>();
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
    const { kind, sub, org } = event.data as TabNote;
    const who = { sub, org };
    // Una pestaña recién abierta pregunta si alguien está saliendo.
    if (kind === "opened") for (const own of leaving) tellTabs("leaving", own);
    else if (kind === "stayed") leavingElsewhere.delete(leaverKey(who));
    else {
      leavingElsewhere.set(leaverKey(who), { who, until: Date.now() + LEAVING_ELSEWHERE_MS });
      departures.push(who);
      for (const router of routers.values()) router.leave(sub, org);
    }
  };
  tellTabs("opened", {});
}

const leaverKey = (who: Leaver) => `${who.sub ?? ""}\n${who.org ?? ""}`;
const tellTabs = (kind: TabNote["kind"], who: Leaver) => tabs?.postMessage({ kind, ...who } satisfies TabNote);


/** Lo que está en curso o programado queda sin efecto; un enlace nuevo empieza de cero. */
function forgetLinks(): void {
  hostGeneration++;
  syncing.clear();
  for (const router of routers.values()) router.close();
}

/** Si está saliendo esa persona; sin ámbito, si se cierra la sesión entera. */
function closing(scope?: FreeRouterScope): boolean {
  const now = Date.now();
  const out = [...leaving, ...[...leavingElsewhere.values()].flatMap((l) => (now < l.until ? [l.who] : []))];
  return out.some((who) => covers(who, scope));
}
const covers = (who: Leaver, scope?: FreeRouterScope) => !who.sub || (who.sub === scope?.sub && (!who.org || who.org === scope.org));
/** Desde aquí: si el anfitrión cambió, o si esa persona salió (aunque ya haya terminado de salir). */
function watchLeaving(): (scope?: FreeRouterScope) => boolean {
  const generation = hostGeneration;
  const since = departures.length;
  return (scope) => generation !== hostGeneration || closing(scope) || departures.slice(since).some((who) => covers(who, scope));
}

export function setFreeRouterHost(next: FreeRouterHost | null): void {
  host = next;
  forgetLinks();
  leavingElsewhere.clear();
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

const keyOf = (policy: PolicyTarget) => `${policy.workspace_id}\n${policy.destination_machine ?? ""}`;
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
export function syncPlatformFreeRouter(policy: FreeModelPolicy, owned: () => void = () => {}): Promise<PlatformFreeRouterSync> {
  const h = host;
  if (!h || closing() || !isPlatformPolicy(policy)) return Promise.resolve("unavailable");
  const key = keyOf(policy);
  const pending = syncing.get(key);
  // Lo que pidió quien ya salió no le sirve a quien entra después en esta ventana.
  if (pending && !pending.stale()) {
    void pending.owned.then(owned);
    return pending.run;
  }
  const left = watchLeaving();
  let consented = () => {};
  const own = new Promise<void>((resolve) => { consented = resolve; });
  void own.then(owned);
  let known: FreeRouterScope | undefined;
  const run = (async (): Promise<PlatformFreeRouterSync> => {
    let scope: FreeRouterScope;
    try {
      scope = known = await scopeOf(policy, h);
    } catch {
      return "unavailable";
    }
    if (left(scope)) return "unavailable";
    const router = routerFor(policy, h);
    const state = await router.read(scope.account);
    if (left(scope)) return "unavailable";
    if (state.kind !== "ready") return "unavailable";
    if (!state.offered) return "not_offered";
    if (!state.consent.accepted || !matchesPolicy(state.policy, policy)) return "unconsented";
    consented();
    try {
      await router.ensure(scope);
      if (left(scope)) return "unavailable";
      scopes.set(key, scope);
      return "accepted";
    } catch (error) {
      return left(scope) ? "unavailable" : isTransientRefusal(error) ? "pending" : "refused";
    }
  })().finally(() => {
    if (syncing.get(key)?.run === run) syncing.delete(key);
  });
  syncing.set(key, { run, stale: () => left(known), owned: own });
  return run;
}

/** Hidrata en segundo plano el pase de plataforma del workspace activo (o destino dado) si la persona ya consintió. */
export async function hydratePlatformFreeRouter(
  captured?: PolicyTarget,
  owned?: () => void,
): Promise<PlatformFreeRouterSync> {
  const h = host;
  if (!h || closing()) return "unavailable";
  // Esta ventana ya tuvo el pase de ese destino: no hace falta volver a leerlo para saber que la persona tiene el Router.
  if (captured && scopes.has(keyOf(captured))) owned?.();
  const policy = await h.policy(captured).catch(() => null);
  if (!policy) return "unavailable";
  // Un workspace personal decide en su motor: no hay pase que pedir.
  if (!isPlatformPolicy(policy)) return "not_offered";
  const result = await syncPlatformFreeRouter(policy, owned);
  if (result === "accepted" && !policy.accepted) {
    // El motor ofrece la superficie con lo último que supo, y eso lo refresca una lectura de la política, por detrás.
    for (let read = 0; read < OFFERED_READS; read++) {
      if ((await h.policy(policy).catch(() => null))?.accepted) break;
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
  const left = watchLeaving();
  const scope = await scopeOf(policy, h);
  if (left(scope)) throw closed();
  const router = routerFor(policy, h);
  const state = await router.read(scope.account);
  if (state.kind !== "ready") throw closed(state.kind === "unavailable" ? state.code : undefined);
  if (!state.offered) throw closed("not_offered");
  // Se acepta solo la política que la persona leyó: otra versión o proveedores es otro texto.
  if (!matchesPolicy(state.policy, policy)) throw closed("policy_changed");
  if (!state.consent.accepted) await router.accept(scope.account, { revision: state.consent.revision, ...state.policy });
  if (left(scope)) throw closed();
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
 * Cierra con `logout` la sesión de `who` (toda, o la de una de las cuentas); antes, cada motor conocido suelta a esa persona
 * (también tras reiniciar la ventana) y se borran sus bindings. Hasta que `logout` termina nada la vuelve a enlazar, y si
 * falla, sigue dentro y el Router vuelve. Las demás cuentas conservan el suyo.
 */
export async function signOutPlatform<T>(logout: () => Promise<T>, who: Leaver = {}): Promise<T> {
  const mine = { ...who };
  leaving.add(mine);
  // Un pase a medio pedir no vuelve a unir a quien está saliendo.
  departures.push(mine);
  tellTabs("leaving", mine);
  const beat = setInterval(() => tellTabs("leaving", mine), LEAVING_BEAT_MS);
  (beat as unknown as { unref?: () => void }).unref?.();
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, RELEASE_WAIT_MS); });
    await Promise.race([releasePerson(mine).catch(() => {}), limit]);
    clearTimeout(timer);
    return await logout();
  } catch (error) {
    tellTabs("stayed", mine);
    throw error;
  } finally {
    clearInterval(beat);
    leaving.delete(mine);
  }
}

async function releasePerson({ sub, org }: Leaver): Promise<void> {
  const h = host;
  if (!h) return;
  if (!routers.has("")) routers.set("", createFreeRouterPlatform({ edge: h.edge, engine: h.engine(null) }));
  // Se olvidan ya, antes de preguntar nada: una máquina que no contesta no deja renovando a quien sale.
  const known = [...routers.entries()].map(([key, router]) => ({ router, engine: h.engine(policies.get(key) ?? null), gone: router.leave(sub, org) }));
  const linked = [...scopes.values(), ...known.flatMap(({ gone }) => gone.map((e) => e.scope))];
  for (const [key, scope] of [...scopes]) if ((!sub || scope.sub === sub) && (!org || scope.org === org)) scopes.delete(key);
  const who = sub ? { sub } : await h.identity().catch(() => null);
  const subs = new Set(sub ? [sub] : linked.map((s) => s.sub).concat(who ? [who.sub] : []));
  /** Volvió a entrar mientras una máquina tardaba en contestar: su enlace nuevo se queda. */
  const back = (person: string) => [...routers.values()].some((router) => router.links().some((s) => s.sub === person && (!org || s.org === org)));
  await Promise.all(known.map(async ({ router, engine, gone }) => {
    // Si solo sale de una organización, basta lo que esta ventana enlazó en ella.
    const listed = org ? null : ((await engine("list_workspaces", {}).catch(() => null)) as { workspaces?: { id?: unknown }[] } | null);
    const workspaces = (listed?.workspaces ?? []).map((w) => w.id).filter((id): id is string => typeof id === "string");
    await Promise.all([...subs].filter((person) => !back(person)).map((person) =>
      router.release(gone.filter((e) => e.scope.sub === person), person, workspaces, org).catch(() => {})));
  }));
}

/** El motor marca la política de un workspace que no es personal (campo aditivo); sin la marca, camino personal. */
export const isPlatformPolicy = (policy: FreeModelPolicy): boolean => isPlatformFreeModelPolicy(policy);

/** Si un rechazo del motor pide el camino de plataforma. */
export const needsPlatform = (e: unknown): boolean => freeRouterCode(e) === PLATFORM_REQUIRED;
