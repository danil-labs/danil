import assert from "node:assert/strict";
import test from "node:test";
import { createEffect, createRoot } from "solid-js";

type VisibilityListener = () => void;

let hidden = false;
const visibilityListeners = new Set<VisibilityListener>();

const mockDocument = {
  get hidden() {
    return hidden;
  },
  addEventListener(type: string, fn: VisibilityListener) {
    if (type === "visibilitychange") visibilityListeners.add(fn);
  },
  removeEventListener(type: string, fn: VisibilityListener) {
    if (type === "visibilitychange") visibilityListeners.delete(fn);
  },
};

function setDocumentHidden(next: boolean) {
  hidden = next;
  for (const fn of [...visibilityListeners]) fn();
}

let fakeNow = 1_700_000_000_000;
const originalDateNow = Date.now;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;

type FakeTimer = { id: number; fn: () => void; every: number; active: boolean };
let nextTimerId = 1;
const activeTimers = new Map<number, FakeTimer>();

function installMocks() {
  hidden = false;
  visibilityListeners.clear();
  activeTimers.clear();
  fakeNow = 1_700_000_000_000;
  (globalThis as Record<string, unknown>).document = mockDocument;
  Date.now = () => fakeNow;
  globalThis.setInterval = ((fn: () => void, every = 0) => {
    const id = nextTimerId++;
    activeTimers.set(id, { id, fn, every: Number(every), active: true });
    return id as unknown as ReturnType<typeof setInterval>;
  }) as typeof setInterval;
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
    activeTimers.delete(id as unknown as number);
  }) as typeof clearInterval;
}

function restoreMocks() {
  Date.now = originalDateNow;
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
}

function fireAllTimers(advanceMs: number) {
  fakeNow += advanceMs;
  for (const timer of [...activeTimers.values()]) {
    if (activeTimers.has(timer.id)) timer.fn();
  }
}

installMocks();
const { createNow, startVisibleInterval } = await import("../../../../packages/ui/src/lib/sharedClock.ts");
restoreMocks();

test("createNow se pausa con document.hidden y se sincroniza al volver visible", () => {
  installMocks();
  try {
    let dispose!: () => void;
    const now = createRoot((d) => {
      dispose = d;
      return createNow(1000);
    });
    assert.equal(activeTimers.size, 1, "crea un intervalo al estar visible");
    assert.equal(now(), 1_700_000_000_000);

    fireAllTimers(1000);
    assert.equal(now(), 1_700_000_001_000);

    // Al ocultarse la pestaña o ventana, el intervalo se cancela por completo.
    setDocumentHidden(true);
    assert.equal(activeTimers.size, 0, "pausa el setInterval con document.hidden === true");

    fakeNow += 15_000;
    assert.equal(now(), 1_700_000_001_000, "no actualiza mientras está oculto");

    // Al volver visible, sincroniza de inmediato y reanuda el reloj.
    setDocumentHidden(false);
    assert.equal(now(), 1_700_000_016_000, "sincroniza al volver visible");
    assert.equal(activeTimers.size, 1, "reanuda el setInterval al volver visible");

    fireAllTimers(1000);
    assert.equal(now(), 1_700_000_017_000);

    dispose();
    assert.equal(activeTimers.size, 0, "limpia el intervalo al desmontarse");
    assert.equal(visibilityListeners.size, 0, "limpia visibilitychange al desmontarse");
  } finally {
    restoreMocks();
  }
});

test("múltiples consumidores de createNow comparten un solo setInterval por periodo", () => {
  installMocks();
  try {
    let disposeA!: () => void;
    let disposeB!: () => void;
    const a = createRoot((d) => {
      disposeA = d;
      return createNow(1000);
    });
    const b = createRoot((d) => {
      disposeB = d;
      return createNow(1000);
    });
    assert.equal(activeTimers.size, 1, "comparten un solo setInterval para el mismo periodo");

    fireAllTimers(1000);
    assert.equal(a(), 1_700_000_001_000);
    assert.equal(b(), 1_700_000_001_000);

    disposeA();
    assert.equal(activeTimers.size, 1, "sigue vivo mientras quede un consumidor");

    fireAllTimers(1000);
    assert.equal(b(), 1_700_000_002_000);

    disposeB();
    assert.equal(activeTimers.size, 0, "se apaga al soltar el último consumidor");
    assert.equal(visibilityListeners.size, 0, "no deja oyentes colgados");
  } finally {
    restoreMocks();
  }
});

test("createNow iniciado ya oculto no crea intervalo hasta volver visible", () => {
  installMocks();
  try {
    hidden = true;
    let dispose!: () => void;
    const now = createRoot((d) => {
      dispose = d;
      return createNow(1000);
    });
    assert.equal(activeTimers.size, 0, "no arranca setInterval mientras document.hidden === true");
    fakeNow += 5000;
    setDocumentHidden(false);
    assert.equal(now(), 1_700_000_005_000);
    assert.equal(activeTimers.size, 1);
    dispose();
    assert.equal(activeTimers.size, 0);
  } finally {
    restoreMocks();
  }
});

test("startVisibleInterval pausa en segundo plano y dispara onVisible al volver", () => {
  installMocks();
  try {
    let ticks = 0;
    let returned = 0;
    const stop = startVisibleInterval(() => { ticks++; }, 5000, {
      onVisible: () => { returned++; },
    });
    assert.equal(activeTimers.size, 1);
    fireAllTimers(5000);
    assert.equal(ticks, 1);

    setDocumentHidden(true);
    assert.equal(activeTimers.size, 0);
    fireAllTimers(5000);
    assert.equal(ticks, 1);

    setDocumentHidden(false);
    assert.equal(returned, 1);
    assert.equal(activeTimers.size, 1);
    // Un visibilitychange repetido mientras ya está visible no redispara onVisible.
    setDocumentHidden(false);
    assert.equal(returned, 1);
    fireAllTimers(5000);
    assert.equal(ticks, 2);

    stop();
    assert.equal(activeTimers.size, 0);
    assert.equal(visibilityListeners.size, 0);
  } finally {
    restoreMocks();
  }
});

test("startVisibleInterval no deja un temporizador huérfano si onVisible llama stop()", () => {
  installMocks();
  try {
    let stop!: () => void;
    stop = startVisibleInterval(() => {}, 1000, {
      onVisible: () => {
        stop();
      },
    });
    assert.equal(activeTimers.size, 1);

    setDocumentHidden(true);
    assert.equal(activeTimers.size, 0);

    setDocumentHidden(false);
    assert.equal(activeTimers.size, 0, "stop() dentro de onVisible impide reanudar el intervalo");
    assert.equal(visibilityListeners.size, 0, "limpia visibilitychange");
  } finally {
    restoreMocks();
  }
});

test("createNow no deja intervalos ni oyentes si el consumidor se desmonta al volver visible", () => {
  installMocks();
  try {
    let dispose!: () => void;
    let effectRuns = 0;
    createRoot((d) => {
      dispose = d;
      const now = createNow(1000);
      createEffect(() => {
        now();
        effectRuns++;
        if (effectRuns === 2) dispose();
      });
    });
    assert.equal(activeTimers.size, 1);

    setDocumentHidden(true);
    assert.equal(activeTimers.size, 0);

    fakeNow += 3000;
    setDocumentHidden(false);
    assert.equal(effectRuns, 2);
    assert.equal(activeTimers.size, 0, "desmontarse durante broadcast al volver visible no deja timers");
    assert.equal(visibilityListeners.size, 0, "no deja oyentes de visibilitychange colgados");
  } finally {
    restoreMocks();
  }
});

test("createNow agrupa múltiples consumidores en un solo lote reactivo", () => {
  installMocks();
  try {
    let dispose!: () => void;
    let reads = 0;
    createRoot((d) => {
      dispose = d;
      const a = createNow(1000);
      const b = createNow(1000);
      createEffect(() => {
        a();
        b();
        reads++;
      });
    });
    assert.equal(reads, 1);
    fireAllTimers(1000);
    assert.equal(reads, 2, "dos señales del mismo reloj disparan el efecto una sola vez por tic");
    dispose();
  } finally {
    restoreMocks();
  }
});
