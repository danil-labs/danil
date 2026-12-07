import assert from "node:assert/strict";
import test from "node:test";

/**
 * **Bajar al montar no fuerza un layout.**
 *
 * La traza de app.danil.ai mostró 39 ms de layout síncrono en la tarea de
 * montaje: `bajar` leía `scrollHeight` y `clientHeight` en el mismo tic en que
 * Solid acababa de escribir el hilo. Aquí se cuenta cada lectura de medida que
 * hace `bajar` antes del primer cuadro —tienen que ser cero— y se comprueba que
 * el salto termina igual en el final: el observador de tamaño, que corre tras el
 * layout y antes del pintado, pega al fondo, y el primer cuadro remata.
 */

const cuadrosPendientes: Array<(t: number) => void> = [];
const g = globalThis as Record<string, unknown>;
g.document = { addEventListener: () => {} };
g.window = { getSelection: () => null };
g.getComputedStyle = () => ({ overflow: "auto", scrollBehavior: "auto" });
g.requestAnimationFrame = (cb: (t: number) => void) => cuadrosPendientes.push(cb);

let entregar: ((alto: number) => void) | undefined;
g.ResizeObserver = class {
  cb: (e: Array<{ contentRect: { height: number } }>) => void;
  constructor(cb: (e: Array<{ contentRect: { height: number } }>) => void) {
    this.cb = cb;
  }
  observe() {
    entregar = (alto) => this.cb([{ contentRect: { height: alto } }]);
  }
  disconnect() {}
};

const { createRoot } = await import("solid-js");
const { seguirElFondo } = await import("../../../../packages/features/chat/src/model/paste.ts");

async function cuadros(n: number) {
  for (let i = 0; i < n; i++) {
    for (const cb of cuadrosPendientes.splice(0)) cb(performance.now());
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Una caja que cuenta cuántas veces se le pidieron medidas de layout. */
function cajaQueCuenta(alto: number, contenido: number) {
  let top = 0;
  let lecturas = 0;
  const el = {
    style: {} as Record<string, string>,
    isConnected: true,
    parentElement: null,
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, bottom: alto }),
    get clientHeight() {
      lecturas++;
      return alto;
    },
    get scrollHeight() {
      lecturas++;
      return contenido;
    },
    set scrollHeight(v: number) {
      contenido = v;
    },
    get scrollTop() {
      return top;
    },
    set scrollTop(v: number) {
      top = Math.min(Math.max(0, v), Math.max(0, contenido - alto));
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { el, lecturas: () => lecturas, reiniciar: () => void (lecturas = 0) };
}

test("bajar al abrir no mide el layout en el tic del montaje y aun así abre en el final", async () => {
  const caja = cajaQueCuenta(400, 3000);
  const p = createRoot(() => seguirElFondo());
  p.contenedor(caja.el as unknown as HTMLElement);
  p.contenido({ style: {} } as HTMLElement);
  p.recolocar();

  caja.reiniciar();
  p.bajar({ animacion: "instantanea", duracion: 300, ignorarEscapes: true });
  assert.equal(caja.lecturas(), 0, "bajar leyó medidas de layout en el mismo tic en que se pidió");
  assert.equal(p.alFondo(), true, "el hilo queda siguiendo desde el primer momento");

  // El navegador hace el layout y entrega el observador antes de pintar.
  entregar!(3000);
  assert.ok(caja.el.scrollTop >= 3000 - 400 - 1 - 26, `el primer pintado no salió abajo: ${caja.el.scrollTop}`);

  await cuadros(3);
  assert.ok(caja.el.scrollTop >= 3000 - 400 - 1 - 26, "y el salto termina en el final");
});

test("bajar sin observador que avise termina el salto en el primer cuadro", async () => {
  const caja = cajaQueCuenta(400, 3000);
  const p = createRoot(() => seguirElFondo());
  p.contenedor(caja.el as unknown as HTMLElement);
  p.contenido({ style: {} } as HTMLElement);
  entregar!(3000);
  caja.el.scrollTop = 0;
  await cuadros(2);

  caja.reiniciar();
  p.bajar({ animacion: "instantanea" });
  assert.equal(caja.lecturas(), 0, "ninguna medida antes del cuadro");
  await cuadros(1);
  assert.ok(caja.el.scrollTop >= 3000 - 400 - 1 - 26, `el primer cuadro no llevó al final: ${caja.el.scrollTop}`);
});
