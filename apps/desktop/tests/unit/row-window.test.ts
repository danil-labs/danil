import assert from "node:assert/strict";
import test from "node:test";

/**
 * **La ventana del riel de tareas** (`packages/ui/src/lib/row-window.ts`).
 *
 * Montar todas las filas del riel era la mayor parte de la tarea larga del arranque (134 ms con la CPU 4× más
 * lenta y 21 tareas). La ventana monta las primeras y el resto cuando lo que falta se acerca a lo visible. Lo que se
 * fija aquí es lo que vería quien usa el riel si se rompiera: la tarea abierta sin fila, un riel que no se completa
 * al bajar, un alto que salta, o un entorno sin observador (jsdom) con filas de menos.
 */

const cuadros: Array<() => void> = [];
const g = globalThis as Record<string, unknown>;
g.requestAnimationFrame = (cb: () => void) => cuadros.push(cb);
g.cancelAnimationFrame = () => {};
g.getComputedStyle = () => ({ overflowY: "visible" });

let avisar: ((visible: boolean) => void) | undefined;
let opcionesDelObservador: { rootMargin?: string } | undefined;

const { createRoot, createSignal } = await import("solid-js");
const { createRowWindow, ROW_WINDOW_INITIAL, ROW_WINDOW_STEP } = await import("../../../../packages/ui/src/lib/row-window.ts");

/** Deja correr el cuadro y la tarea de `afterPaint`. */
async function pintar() {
  for (const cb of cuadros.splice(0)) cb();
  await new Promise((r) => setTimeout(r, 5));
}

function espaciador() {
  const fila = { getBoundingClientRect: () => ({ top: 0 }) };
  const el = {
    isConnected: true,
    getBoundingClientRect: () => ({ top: 0 }),
    parentElement: null as unknown,
  };
  el.parentElement = { firstElementChild: fila, parentElement: null };
  return el;
}

test("sin IntersectionObserver se monta todo, como antes", () => {
  delete g.IntersectionObserver;
  const ventana = createRoot(() => createRowWindow({ total: () => 40 }));
  assert.equal(ventana.shown(), 40);
  assert.equal(ventana.complete(), true);
  assert.equal(ventana.reserved(), 0);
});

test("monta las primeras filas, reserva el alto del resto y completa al acercarse lo que falta", async () => {
  g.IntersectionObserver = class {
    constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void, opciones: { rootMargin?: string }) {
      avisar = (visible) => cb([{ isIntersecting: visible }]);
      opcionesDelObservador = opciones;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const total = 40;
  const ventana = createRoot(() => {
    const v = createRowWindow({ total: () => total, pitch: () => 54, gap: () => 2 });
    v.spacer(espaciador() as unknown as HTMLElement);
    return v;
  });
  assert.equal(ventana.shown(), ROW_WINDOW_INITIAL, "al montar, solo las primeras");
  assert.equal(ventana.reserved(), (total - ROW_WINDOW_INITIAL) * 54 - 2, "el resto ocupa su sitio: el riel no cambia de alto");

  await pintar();
  assert.match(opcionesDelObservador?.rootMargin ?? "", /^\d{6,}px 0px \d+px 0px$/, "lo recorrido por encima cuenta como visto");

  avisar!(false);
  assert.equal(ventana.shown(), ROW_WINDOW_INITIAL, "lejos de lo visible no monta nada");
  avisar!(true);
  assert.equal(ventana.shown(), ROW_WINDOW_INITIAL + ROW_WINDOW_STEP, "cerca de lo visible monta otro tramo");
  avisar!(true);
  avisar!(true);
  assert.equal(ventana.shown(), total, "y se completa sin pasarse");
  assert.equal(ventana.complete(), true);
  assert.equal(ventana.reserved(), 0);
});

test("la tarea abierta tiene fila aunque quede más abajo de lo montado", () => {
  const ventana = createRoot(() => createRowWindow({ total: () => 60, keep: () => 47 }));
  assert.equal(ventana.shown(), 48, "la fila 47 existe para marcarla y llegar a ella");
});

test("lo montado no se desmonta al abrir una tarea de más arriba", () => {
  const [abierta, setAbierta] = createSignal(47);
  const ventana = createRoot(() => createRowWindow({ total: () => 60, keep: abierta }));
  assert.equal(ventana.shown(), 48);
  setAbierta(4);
  assert.equal(ventana.shown(), 48, "las filas 12–47 conservan su foco, su menú o su arrastre");
});
