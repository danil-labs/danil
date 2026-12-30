/**
 * La sesión del teléfono en la web, por el borde. Un rechazo de `identity/me` solo habla del contexto por omisión:
 * decide el conjunto de la cookie. Con otra organización vigente se entra con ella; sin ninguna, «sin sesión».
 * Cualquier otro fallo es «identity no contesta», se reintenta solo y nunca abre otro login.
 * Salir solo cuenta cuando el borde lo confirma (o contesta 401). Sin React: se prueba en Node.
 */
import { EdgeError, type EdgePerson } from "../../../../packages/platform-client/src/edge.ts";
import { type ChosenOrg, contextFor, type EdgeContext, type EdgeSessionSet } from "./edge-sessions.ts";

export type EdgeSessionState =
  | { kind: "loading" }
  | { kind: "signed_in"; person: EdgePerson }
  /** `people`: quién sigue en la cookie; vacío, la sesión terminó. Se sabe antes de publicarlo: el login se abre enseguida. */
  | { kind: "signed_out"; people: string[] }
  /** Identity no contestó y no hay persona confirmada: se reintenta con espera creciente. */
  | { kind: "unavailable" };

type Identity = {
  /** Sin contexto, el de omisión: identity lo renueva solo si venció. */
  me(context?: EdgeContext | null, signal?: AbortSignal): Promise<EdgePerson>;
  logout(): Promise<void>;
  /** El conjunto de la cookie; sin personas, la sesión terminó; `null`, no se sabe. */
  signedIn(signal?: AbortSignal): Promise<EdgeSessionSet | null>;
};
/** Lo que se espera antes de la segunda pregunta si cerrar borraría algo: un tropiezo del borde no saca a nadie. */
const CONFIRM_MS = 2_000;
/** Espera breve entre intentos silenciosos al abrir la PWA/pestaña (red recién reactivada en móvil). */
const BOOT_RETRY_MS = 600;
type Options = {
  schedule?: (run: () => void, ms: number) => () => void;
  first?: number;
  max?: number;
  /** Intentos consecutivos antes de mostrar `unavailable` al arrancar (p. ej. PWA móvil al despertar). */
  initialAttempts?: number;
  /** Espera entre intentos iniciales antes de mostrar `unavailable`. */
  initialRetryMs?: number;
  copies?: () => boolean;
  /** La última organización elegida en esta pestaña. */
  remembered?: () => ChosenOrg | null;
};

const FIRST_MS = 2_000;
const MAX_MS = 60_000;
const unauthorized = (error: unknown) => error instanceof EdgeError && error.status === 401;
const forbidden = (error: unknown) => error instanceof EdgeError && error.status === 403;
/** La persona ya no está en la organización de ese contexto. Otro 403 puede ser una cuenta que aún se prepara. */
const removed = (error: unknown) => forbidden(error) && (error as EdgeError).code === "organization_access_denied";
/** Ese contexto no sirve: cerrado, vencido o de una organización de la que salió. */
const refused = (error: unknown) => unauthorized(error) || removed(error);
/** Venció y identity no pudo renovarlo: esa organización pide otro login (SSO). Se entra ahí, no en otra en silencio. */
const expired = (error: unknown) => unauthorized(error) && (error as EdgeError).code === "session_expired";
const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function edgeSession(identity: Identity, options: Options = {}) {
  const schedule = options.schedule ?? defaultSchedule;
  const first = options.first ?? FIRST_MS;
  const initialAttempts = Math.max(1, options.initialAttempts ?? 1);
  const initialRetryMs = options.initialRetryMs ?? BOOT_RETRY_MS;
  let state: EdgeSessionState = { kind: "loading" };
  let wait = first;
  let bootFailures = 0;
  let cancel: (() => void) | null = null;
  let inFlight: AbortController | null = null;
  let loadId = 0;
  let stopped = false;
  const listeners = new Set<() => void>();
  let asking: Promise<boolean> | null = null;
  // Cada cierre confirmado abre una época nueva: lo que identity contestó antes ya no cuenta.
  let epoch = 0;
  /** El contexto con el que se entró si el de omisión no sirve; si sirve, `null`. */
  let entered: EdgeContext | null = null;
  const set = (next: EdgeSessionState) => {
    if (next.kind === state.kind && next.kind !== "signed_in") return;
    state = next;
    for (const listener of listeners) listener();
  };
  const signedIn = (person: EdgePerson) => {
    const before = state;
    // La misma persona conserva su objeto: no se repintan las pantallas por una relectura.
    if (before.kind !== "signed_in" || before.person.id !== person.id) set({ kind: "signed_in", person });
  };

  /** El conjunto de la cookie; sin personas (terminó) solo si lo dicen dos lecturas, y `null` si no se sabe. */
  async function live(signal?: AbortSignal): Promise<EdgeSessionSet | null> {
    const set = await identity.signedIn(signal);
    if (!set || set.people.length || stopped || signal?.aborted) return set;
    if (options.copies?.()) await new Promise<void>((resolve) => void schedule(resolve, CONFIRM_MS));
    if (stopped || signal?.aborted) return null;
    return identity.signedIn(signal);
  }
  const people = async (): Promise<string[] | null> => (await live())?.people ?? null;

  /**
   * Entra con el primer contexto del conjunto que identity acepte, en el orden de la web. `null` si ninguno sirve.
   * El de omisión va sin encabezado: así identity lo renueva si solo venció. `only`: solo ese.
   * Otro 403 no frena la búsqueda, pero sin ninguno que sirva se lanza: puede ser pasajero y no es «sin sesión».
   */
  async function enter(set: EdgeSessionSet, only: boolean, signal?: AbortSignal): Promise<{ person: EdgePerson; context: EdgeContext | null } | null> {
    const tries: (EdgeContext | null)[] = only || set.defaultContext || !set.contexts.length ? [null] : [];
    let left = only ? [] : set.contexts.filter((context) => context.id !== set.defaultContext);
    while (left.length) {
      const next = contextFor({ ...set, defaultContext: null, contexts: left }, null, options.remembered?.());
      tries.push(left.find((context) => context.id === next)!);
      left = left.filter((context) => context.id !== next);
    }
    let doubt: unknown = null;
    for (const context of tries) {
      if (stopped || signal?.aborted) return null;
      try {
        return { person: await identity.me(context, signal), context };
      } catch (error) {
        if (refused(error)) continue;
        if (!context || !forbidden(error)) throw error;
        doubt ??= error;
      }
    }
    if (doubt) throw doubt;
    return null;
  }

  let checking = false;
  async function load(): Promise<void> {
    cancel?.();
    cancel = null;
    inFlight?.abort();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    inFlight = controller;
    const myLoad = ++loadId;
    const mine = epoch;
    const stale = () => stopped || mine !== epoch || myLoad !== loadId;
    try {
      const person = await identity.me(null, controller?.signal);
      if (stale()) return;
      entered = null;
      bootFailures = 0;
      signedIn(person);
      wait = first;
    } catch (error) {
      if (stale()) return;
      const alive = refused(error) ? await live(controller?.signal) : null;
      if (stale()) return;
      // `undefined`: identity dejó de contestar a medias; no es «sin sesión».
      const found = alive?.people.length ? await enter(alive, expired(error), controller?.signal).catch(() => undefined) : null;
      if (stale()) return;
      if (found) {
        wait = first;
        bootFailures = 0;
        entered = found.context;
        signedIn(found.person);
        return;
      }
      if (alive && found === null) {
        wait = first;
        bootFailures = 0;
        entered = null;
        set({ kind: "signed_out", people: alive.people });
        return;
      }
      if (state.kind === "loading" && ++bootFailures < initialAttempts) {
        cancel = schedule(() => void load(), initialRetryMs);
        return;
      }
      if (state.kind !== "signed_in") set({ kind: "unavailable" });
      const delay = wait;
      wait = Math.min(wait * 2, options.max ?? MAX_MS);
      cancel = schedule(() => void load(), delay);
    } finally {
      if (inFlight === controller) inFlight = null;
    }
  }

  /** Reintento explícito de la persona: cancela cualquier solicitud colgada, reinicia espera y vuelve a consultar. */
  async function retry(): Promise<void> {
    if (stopped) return;
    wait = first;
    bootFailures = initialAttempts;
    await load();
  }

  return {
    state: () => state,
    /** El contexto con el que entró la persona cuando el de omisión está cerrado; si no, `null`. */
    context: () => entered,
    load,
    retry,
    people,
    /** Al volver a primer plano o recuperar red: valida si hay sesión o reintenta de inmediato si falló al abrir. */
    async resume(): Promise<void> {
      if (stopped) return;
      if (state.kind === "signed_in") return void (await check());
      if (state.kind === "unavailable" || (state.kind === "loading" && !inFlight)) {
        wait = first;
        await load();
      }
    },
    /** Otra pestaña avisó o la página volvió a verse: mira si la persona sigue en la cookie, sin cambiar a otra que esté viva. */
    check,
    /** Tras un 401 de otra llamada: `false` si la sesión ya no existe; una caída la conserva. */
    recheck(): Promise<boolean> {
      // Un solo vuelo: varios rechazos a la vez son una sola pregunta.
      asking ??= (async () => {
        const mine = epoch;
        try {
          const person = await identity.me(entered);
          if (mine !== epoch) return state.kind === "signed_in";
          signedIn(person);
          return true;
        } catch (error) {
          if (mine !== epoch) return state.kind === "signed_in";
          if (!unauthorized(error)) return true;
          const who = await people();
          if (mine !== epoch) return state.kind === "signed_in";
          // Sin saberlo, o si la persona sigue y solo se cerró una organización, no se saca a nadie.
          if (!who || stopped || (state.kind === "signed_in" && who.includes(state.person.id))) return true;
          set({ kind: "signed_out", people: who });
          return false;
        } finally {
          if (mine === epoch) asking = null;
        }
      })();
      return asking;
    },
    /** `true` si el borde cerró la sesión; `false` si no lo confirmó y la persona sigue dentro. */
    async signOut(): Promise<boolean> {
      try {
        await identity.logout();
      } catch (error) {
        if (!unauthorized(error)) return false;
      }
      epoch++;
      loadId++;
      asking = null;
      entered = null;
      inFlight?.abort();
      inFlight = null;
      cancel?.();
      cancel = null;
      set({ kind: "signed_out", people: [] });
      return true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      inFlight?.abort();
      inFlight = null;
      cancel?.();
      cancel = null;
    },
  };

  async function check(): Promise<void> {
    if (checking || state.kind !== "signed_in") return;
    checking = true;
    const mine = epoch;
    try {
      const who = await people();
      if (!who || stopped || mine !== epoch || state.kind !== "signed_in" || who.includes(state.person.id)) return;
      if (who.length) await load();
      else set({ kind: "signed_out", people: who });
    } finally {
      checking = false;
    }
  }
}

export type EdgeSession = ReturnType<typeof edgeSession>;
