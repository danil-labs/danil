import { createEffect, createSignal, onCleanup, untrack, type Accessor, type Setter } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n.ts";
import { isCreditsBlocked } from "../../../../ui/src/lib/tasks/credits-access.ts";
import { formatCreditsCount } from "../../../../ui/src/lib/tasks/danil-services.ts";
import { capabilities } from "../../../../host/src/platform.ts";
import type { DanilCreditsReading, DanilCreditsSource } from "../model/danil-credits.ts";
import { desktopCredits } from "./danil-credits-desktop.ts";

const STALE_MS = 30_000;
/** Sin saldo numérico («No disponible») se reintenta pronto al reabrir, sin bucles inmediatos. */
const NEGATIVE_STALE_MS = 2_000;
const DEFAULT_SCOPE = "__default__";

type SlotState = {
  /** `undefined` solo antes de la primera lectura; después conserva el último valor válido durante revalidaciones. */
  amount: number | null | undefined;
  /** Lo que dijo treasury en esa misma lectura; `null` mientras no se sepa. */
  access: DanilCreditsReading | null;
  fetchedAt: number;
  refreshing: boolean;
};

type Slot = {
  get: Accessor<SlotState>;
  set: Setter<SlotState>;
  inflight: Promise<number | null> | null;
  pending: AbortController | null;
  epoch: number;
};

type SourceStore = {
  slots: Map<string, Slot>;
  refs: number;
  stopSubscribe?: () => void;
  stopVisibility?: () => void;
};

const stores = new WeakMap<DanilCreditsSource, SourceStore>();

function currentSource(): DanilCreditsSource | undefined {
  return capabilities().danilCredits ?? (capabilities().nativeWindow ? desktopCredits : undefined);
}

function storeFor(source: DanilCreditsSource): SourceStore {
  let store = stores.get(source);
  if (!store) {
    store = { slots: new Map(), refs: 0 };
    stores.set(source, store);
  }
  return store;
}

function slotFor(store: SourceStore, key: string): Slot {
  let slot = store.slots.get(key);
  if (!slot) {
    const [get, set] = createSignal<SlotState>({ amount: undefined, access: null, fetchedAt: 0, refreshing: false });
    slot = { get, set, inflight: null, pending: null, epoch: 0 };
    store.slots.set(key, slot);
  }
  return slot;
}

function scopeKeyOf(source: DanilCreditsSource): string | null {
  if (!source.scope) return DEFAULT_SCOPE;
  return source.scope();
}

function fetchSlot(
  source: DanilCreditsSource,
  store: SourceStore,
  key: string,
  options: { force?: boolean; clear?: boolean } = {},
): Promise<number | null> {
  const slot = slotFor(store, key);
  const now = Date.now();
  const state = slot.get();

  if (options.clear) {
    slot.epoch += 1;
    slot.pending?.abort();
    slot.pending = null;
    slot.inflight = null;
    source.clearCache?.();
    slot.set({ amount: undefined, access: null, fetchedAt: 0, refreshing: true });
  } else {
    const freshMs = typeof state.amount === "number" ? STALE_MS : NEGATIVE_STALE_MS;
    if (!options.force && state.fetchedAt > 0 && now - state.fetchedAt < freshMs) {
      return Promise.resolve(state.amount ?? null);
    }
    if (slot.inflight) {
      if (!options.force) return slot.inflight;
      slot.epoch += 1;
      slot.pending?.abort();
      slot.pending = null;
      slot.inflight = null;
    }
    if (options.force) source.clearCache?.();
    slot.set((prev) => ({ ...prev, refreshing: true }));
  }

  const epoch = slot.epoch;
  const controller = new AbortController();
  slot.pending = controller;
  const run = source
    .readBalance(controller.signal)
    .then((value) => (value && Number.isFinite(value.amount) ? value : null))
    .catch(() => null)
    .then((reading) => {
      const next = reading?.amount ?? null;
      if (slot.epoch !== epoch || controller.signal.aborted) return next;
      slot.set((prev) => ({
        // Un fallo transitorio nunca borra un saldo conocido de la misma organización.
        amount: next !== null ? next : typeof prev.amount === "number" ? prev.amount : null,
        // Igual el veredicto: lo cambia otra respuesta de treasury, no un fallo pasajero. Al cambiar de organización se vacía.
        access: reading ?? prev.access,
        fetchedAt: Date.now(),
        refreshing: false,
      }));
      return next;
    })
    .finally(() => {
      if (slot.inflight === run) slot.inflight = null;
      if (slot.pending === controller) slot.pending = null;
    });
  slot.inflight = run;
  return run;
}

/** Olvida lo leído y descarta lo que venga en camino. */
function dropSlots(store: SourceStore) {
  for (const slot of store.slots.values()) {
    slot.epoch += 1;
    slot.pending?.abort();
    slot.pending = null;
    slot.inflight = null;
    slot.set({ amount: undefined, access: null, fetchedAt: 0, refreshing: false });
  }
}

function attachStore(source: DanilCreditsSource): () => void {
  const store = storeFor(source);
  store.refs += 1;
  if (store.refs === 1) {
    if (source.subscribe) {
      store.stopSubscribe = source.subscribe(() => {
        source.clearCache?.();
        dropSlots(store);
        const key = scopeKeyOf(source);
        if (key !== null) void fetchSlot(source, store, key, { force: true });
      });
    }
    if (typeof document !== "undefined") {
      // Al volver, una sola lectura. Sin poder usar Danil Credits no espera a que venza la anterior: quizá viene de comprar.
      const onReturn = (event: Event) => {
        if (document.visibilityState !== "visible") return;
        const key = scopeKeyOf(source);
        if (key === null) return;
        const slot = slotFor(store, key);
        const blocked = isCreditsBlocked(slot.get().access);
        // En Desk se va al navegador sin ocultar la ventana: ahí solo avisa `focus`.
        if (slot.inflight || (event.type === "focus" && !blocked)) return;
        void fetchSlot(source, store, key, { force: blocked });
      };
      document.addEventListener("visibilitychange", onReturn);
      window.addEventListener("focus", onReturn);
      store.stopVisibility = () => {
        document.removeEventListener("visibilitychange", onReturn);
        window.removeEventListener("focus", onReturn);
      };
    }
  }
  return () => {
    store.refs -= 1;
    if (store.refs <= 0) {
      store.refs = 0;
      store.stopSubscribe?.();
      store.stopSubscribe = undefined;
      store.stopVisibility?.();
      store.stopVisibility = undefined;
      // Sin `scope` (Desk) todas las organizaciones comparten la lectura: sin nadie escuchando el cambio, no se guarda.
      if (!source.scope) dropSlots(store);
    }
  };
}

/** Fuerza una revalidación en segundo plano del saldo compartido (ej. al cerrar un turno o al pulsar Actualizar). */
export function refreshDanilCreditsBalance(options: { force?: boolean } = {}): Promise<number | null> {
  const source = currentSource();
  if (!source) return Promise.resolve(null);
  const key = scopeKeyOf(source);
  if (key === null) return Promise.resolve(null);
  return fetchSlot(source, storeFor(source), key, { force: options.force ?? true });
}

export function createDanilCreditsBalance(options?: { enabled?: () => boolean }) {
  const enabled = () => options?.enabled?.() ?? true;
  const source = () => currentSource();

  createEffect(() => {
    const active = source();
    if (!active || !enabled()) return;
    const detach = attachStore(active);
    onCleanup(detach);
  });

  createEffect(() => {
    const active = source();
    if (!active || !enabled()) return;
    const key = scopeKeyOf(active);
    if (key === null) return;
    // Solo la fuente, el permiso y el contexto la disparan: `fetchSlot` lee el estado del slot y, sin `untrack`, cada
    // cambio de ese estado (el `refreshing` de su propia lectura, un borrado) volvía a correr el efecto y pedía otra.
    untrack(() => void fetchSlot(active, storeFor(active), key));
  });

  const activeSlot = () => {
    const active = source();
    if (!active) return null;
    const key = scopeKeyOf(active);
    if (key === null) return null;
    return slotFor(storeFor(active), key);
  };

  const amount = (): number | null | undefined => {
    const slot = activeSlot();
    return slot ? slot.get().amount : null;
  };

  /** Lo que treasury dice de Danil Credits para esta organización y esta persona; `null` si no se sabe. */
  const access = () => activeSlot()?.get().access ?? null;

  /** «Agregar créditos», donde se pueda abrir y salvo que se sepa que esta persona no puede comprar. */
  const recharge = () => (access()?.canBuy === false ? undefined : source()?.recharge);

  const refreshing = (): boolean => activeSlot()?.get().refreshing ?? false;

  const compact = (): string | null => {
    const value = amount();
    return typeof value === "number" ? formatCreditsCount(value) : null;
  };

  const label = () => {
    const value = amount();
    if (value === undefined) return t("chat.services.loading");
    return value === null ? t("chat.credits.unavailable") : t("chat.credits.amount", { count: formatCreditsCount(value) });
  };

  const refresh = () => {
    const active = source();
    if (!active) return Promise.resolve(null);
    const key = scopeKeyOf(active);
    if (key === null) return Promise.resolve(null);
    return fetchSlot(active, storeFor(active), key, { force: true });
  };

  return { amount, access, compact, label, recharge, refreshing, refresh };
}
