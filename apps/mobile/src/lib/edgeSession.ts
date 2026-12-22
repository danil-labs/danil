/**
 * La sesión del teléfono en la web, por el borde. Solo un 401 de `identity/me` es «sin sesión»:
 * cualquier otro fallo es «identity no contesta», se reintenta solo y nunca abre otro login.
 * Salir solo cuenta cuando el borde lo confirma (o contesta 401). Sin React: se prueba en Node.
 */
import { EdgeError, type EdgePerson } from "../../../../packages/platform-client/src/edge.ts";

export type EdgeSessionState =
  | { kind: "loading" }
  | { kind: "signed_in"; person: EdgePerson }
  /** `people`: quién sigue en la cookie; vacío, la sesión terminó. Se sabe antes de publicarlo: el login se abre enseguida. */
  | { kind: "signed_out"; people: string[] }
  /** Identity no contestó y no hay persona confirmada: se reintenta con espera creciente. */
  | { kind: "unavailable" };

type Identity = { me(): Promise<EdgePerson>; logout(): Promise<void>; people(): Promise<string[] | null> };
/** Lo que se espera antes de la segunda pregunta si cerrar borraría algo: un tropiezo del borde no saca a nadie. */
const CONFIRM_MS = 2_000;
type Options = { schedule?: (run: () => void, ms: number) => () => void; first?: number; max?: number; copies?: () => boolean };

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

  /** Quién sigue en la cookie; `[]` (terminó) solo tras dos 401 y `null` si no se sabe. */
  async function people(): Promise<string[] | null> {
    const who = await identity.people();
    if (!who || who.length || stopped) return who;
    if (options.copies?.()) await new Promise<void>((resolve) => void schedule(resolve, CONFIRM_MS));
    return identity.people();
  }

  let checking = false;
  async function load(): Promise<void> {
    cancel?.();
    cancel = null;
    const mine = epoch;
    try {
      const person = await identity.me();
      if (mine !== epoch) return;
      signedIn(person);
      wait = first;
    } catch (error) {
      if (stopped || mine !== epoch) return;
      const who = unauthorized(error) ? await people() : null;
      if (stopped || mine !== epoch) return;
      if (who) {
        wait = first;
        // Con otras cuentas vivas, el 401 de `me` pudo ser un tropiezo: se pregunta otra vez.
        const person = who.length ? await identity.me().catch(() => null) : null;
        if (stopped || mine !== epoch) return;
        if (person) signedIn(person);
        else set({ kind: "signed_out", people: who });
        return;
      }
      if (state.kind !== "signed_in") set({ kind: "unavailable" });
      const delay = wait;
      wait = Math.min(wait * 2, options.max ?? MAX_MS);
      cancel = schedule(() => void load(), delay);
    }
  }

  return {
    state: () => state,
    load,
    people,
    /** Otra pestaña avisó o la página volvió a verse: mira si la persona sigue en la cookie, sin cambiar a otra que esté viva. */
    async check(): Promise<void> {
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
      asking = null;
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
      cancel?.();
      cancel = null;
    },
  };
}

export type EdgeSession = ReturnType<typeof edgeSession>;
