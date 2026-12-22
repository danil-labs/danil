/**
 * La sesión del teléfono en la web, por el borde. Solo un 401 de `identity/me` es «sin sesión»:
 * cualquier otro fallo es «identity no contesta», se reintenta solo y nunca abre otro login.
 * Salir solo cuenta cuando el borde lo confirma (o contesta 401). Sin React: se prueba en Node.
 */
import { EdgeError, type EdgePerson } from "../../../../packages/platform-client/src/edge.ts";

export type EdgeSessionState =
  | { kind: "loading" }
  | { kind: "signed_in"; person: EdgePerson }
  | { kind: "signed_out" }
  /** Identity no contestó y no hay persona confirmada: se reintenta con espera creciente. */
  | { kind: "unavailable" };

type Identity = { me(): Promise<EdgePerson>; logout(): Promise<void> };
/** Lo que espera `check` antes de su segunda pregunta: un tropiezo del borde no saca a nadie. */
const CONFIRM_MS = 2_000;
type Options = { schedule?: (run: () => void, ms: number) => () => void; first?: number; max?: number };

const FIRST_MS = 2_000;
const MAX_MS = 60_000;
const unauthorized = (error: unknown) => error instanceof EdgeError && error.status === 401;
const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function edgeSession(identity: Identity, options: Options = {}) {
  const schedule = options.schedule ?? defaultSchedule;
  const first = options.first ?? FIRST_MS;
  let state: EdgeSessionState = { kind: "loading" };
  let wait = first;
  let cancel: (() => void) | null = null;
  let stopped = false;
  const listeners = new Set<() => void>();
  let asking: Promise<boolean> | null = null;
  // Cada cierre confirmado abre una época nueva: lo que identity contestó antes ya no cuenta.
  let epoch = 0;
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

  async function load(): Promise<void> {
    cancel?.();
    cancel = null;
    const mine = epoch;
    try {
      // Cerrar borra lo guardado en el equipo: un 401 se pregunta otra vez antes de creerlo.
      const person = await identity.me().catch((error) => {
        if (!unauthorized(error) || stopped || mine !== epoch) throw error;
        return identity.me();
      });
      if (mine !== epoch) return;
      signedIn(person);
      wait = first;
    } catch (error) {
      if (stopped || mine !== epoch) return;
      if (unauthorized(error)) {
        wait = first;
        set({ kind: "signed_out" });
        return;
      }
      if (state.kind !== "signed_in") set({ kind: "unavailable" });
      const delay = wait;
      wait = Math.min(wait * 2, options.max ?? MAX_MS);
      cancel = schedule(() => void load(), delay);
    }
  }

  let checking = false;
  const session = {
    state: () => state,
    load,
    /** Sin un 401 previo (otra pestaña avisó, o la página volvió a verse): dos 401 seguidos de identity la cierran. */
    async check(): Promise<void> {
      if (checking || state.kind !== "signed_in") return;
      checking = true;
      try {
        await identity.me();
      } catch (error) {
        if (!unauthorized(error)) return;
        await new Promise<void>((resolve) => void schedule(resolve, CONFIRM_MS));
        if (!stopped && state.kind === "signed_in") await session.recheck();
      } finally {
        checking = false;
      }
    },
    /** Tras un 401 de otra llamada: `false` si la sesión ya no existe; una caída la conserva. */
    recheck(): Promise<boolean> {
      // Un solo vuelo: varios rechazos a la vez son una sola pregunta.
      asking ??= (async () => {
        const mine = epoch;
        try {
          const person = await identity.me();
          if (mine !== epoch) return state.kind === "signed_in";
          signedIn(person);
          return true;
        } catch (error) {
          if (mine !== epoch) return state.kind === "signed_in";
          if (!unauthorized(error)) return true;
          set({ kind: "signed_out" });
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
      asking = null;
      cancel?.();
      cancel = null;
      set({ kind: "signed_out" });
      return true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      cancel?.();
      cancel = null;
    },
  };
  return session;
}

export type EdgeSession = ReturnType<typeof edgeSession>;
