import assert from "node:assert/strict";
import test from "node:test";

/**
 * **El hilo que sigue al fondo, en lo que se rompe callado.**
 *
 * Ninguno de estos fallos da un error: el chat sigue pintándose entero y lo que
 * se ve es «el scroll está raro», que es una frase que no lleva a ningún sitio.
 * Por eso cada prueba de aquí nombra el síntoma que vería quien opera, no el
 * estado interno.
 *
 * **Se prueba el autómata, no el navegador.** El elemento es falso, el reloj de
 * cuadros lo lleva la prueba y el `ResizeObserver` lo dispara ella. Lo que un
 * navegador aporta —el alto de verdad, la rueda, el redondeo de `scrollTop`— no
 * se puede simular aquí y no se pretende: lo que se afirma es cuándo el hilo
 * decide seguir y cuándo decide soltarse, que es donde estaban los cuatro
 * defectos.
 *
 * **Los eventos de `scroll` se emiten de forma asíncrona a propósito.** Los
 * navegadores no los entregan durante la asignación a `scrollTop`, y de eso
 * depende una pieza del módulo: la escritura apunta su valor *después* de mover
 * la barra, así que un evento síncrono llegaría con el valor anterior y la
 * animación se leería a sí misma como un gesto de la persona. Emitirlos síncronos
 * aquí haría pasar una prueba que en el webview falla.
 */

// ── El entorno mínimo que el módulo toca ────────────────────────────────────

const cuadrosPendientes: Array<(t: number) => void> = [];

const g = globalThis as Record<string, unknown>;
g.document = { addEventListener: () => {} };
g.window = { getSelection: () => null };
g.getComputedStyle = () => ({ overflow: "auto", scrollBehavior: "auto" });
g.requestAnimationFrame = (cb: (t: number) => void) => cuadrosPendientes.push(cb);

/**
 * El observador de tamaño, con el disparo en la mano de la prueba.
 *
 * **Lleva la cuenta de a cuántos contenidos mira, y no es un detalle del
 * andamio.** El módulo lee `entradas[0]`, así que un observador que se quedara
 * mirando también al contenido de la conversación anterior le entregaría la
 * medida del elemento equivocado. Modelar eso es lo único que puede afirmar que
 * el `ref` suelta lo anterior antes de tomar lo nuevo.
 */
const alturas = new Map<object, number>();
let disparar: ((el: object, alto: number) => void) | undefined;
g.ResizeObserver = class {
  cb: (e: Array<{ contentRect: { height: number } }>) => void;
  // Por instancia y no global: cada hilo tiene su observador, y compartir la
  // lista haría que el resultado de una prueba dependiera de las que corrieron
  // antes.
  observados: object[] = [];
  constructor(cb: (e: Array<{ contentRect: { height: number } }>) => void) {
    this.cb = cb;
  }
  observe(el: object) {
    this.observados.push(el);
    disparar = (quien: object, alto: number) => {
      alturas.set(quien, alto);
      this.cb(this.observados.map((e) => ({ contentRect: { height: alturas.get(e) ?? 0 } })));
    };
  }
  disconnect() {
    this.observados = [];
  }
};

const { createRoot, createSignal } = await import("solid-js");
const { seguirElFondo } = await import("../../../../packages/features/chat/src/model/paste.ts");

/**
 * Un contenedor que scrollea, sin navegador debajo.
 *
 * `scrollTop` se acota como lo acota el DOM —nunca por debajo de cero ni por
 * encima de lo que hay que recorrer— porque media lógica del módulo depende de
 * esa saturación: sin ella, el muelle «llega» a una posición que en la pantalla
 * no existe.
 */
function contenedorFalso(alto: number, contenido: number) {
  const oyentes = new Map<string, Array<(e: unknown) => void>>();
  let top = 0;
  const el = {
    clientHeight: alto,
    scrollHeight: contenido,
    // El borde de arriba de la caja, en coordenadas de la ventana. Cero
    // simplifica las cuentas y no le quita nada a lo que se afirma: el módulo
    // solo usa diferencias contra este valor.
    getBoundingClientRect: () => ({ top: 0, bottom: alto }),
    style: {} as Record<string, string>,
    parentElement: null,
    contains: () => false,
    get scrollTop() {
      return top;
    },
    set scrollTop(v: number) {
      const tope = Math.max(0, el.scrollHeight - el.clientHeight);
      const antes = top;
      // Cuantizado a 1/64 de píxel, que es la `LayoutUnit` de Blink. Guardar el
      // flotante entero dejaría al muelle acercándose para siempre en pasos de
      // una diezmilésima: en un navegador esos pasos se redondean a cero, y de
      // ahí sale el acumulador del módulo. Sin cuantizar, la prueba mediría una
      // convergencia que ninguna pantalla tiene.
      top = Math.round(Math.min(Math.max(0, v), tope) * 64) / 64;
      // Asíncrono, como los de verdad. Ver la cabecera.
      if (top !== antes) queueMicrotask(() => emitir("scroll", { target: el }));
    },
    addEventListener: (n: string, f: (e: unknown) => void) =>
      void oyentes.set(n, [...(oyentes.get(n) ?? []), f]),
    removeEventListener: () => {},
  };
  const emitir = (n: string, e: unknown) => oyentes.get(n)?.forEach((f) => f(e));
  return { el, emitir };
}

/**
 * El contenido con hijos, que es lo que el ancla de lectura necesita.
 *
 * **Sin esto no se puede afirmar nada del ancla**: el andamio modelaba el
 * contenido como un objeto vacío, así que un módulo que buscara «el primer hijo
 * que asoma por el borde» no encontraba ninguno y la prueba pasaba sin probar.
 *
 * La geometría es la mínima que hace falta: los hijos van uno detrás de otro
 * desde el principio del contenido, y su posición en la ventana es su offset
 * menos lo que la barra lleva recorrido. Es exactamente la cuenta que hace un
 * navegador, y es la que el ancla deshace.
 */
function contenidoFalso(caja: { scrollTop: number }, alturas: number[]) {
  const hijos = alturas.map((_, i) => ({
    isConnected: true,
    getBoundingClientRect() {
      const inicio = alturas.slice(0, i).reduce((a, b) => a + b, 0);
      return { top: inicio - caja.scrollTop, bottom: inicio + alturas[i]! - caja.scrollTop };
    },
  }));
  return {
    children: Object.assign(hijos, { length: hijos.length }),
    /** Crece el hijo `i`, como crecería un bloque que se despliega. */
    crecer: (i: number, px: number) => void (alturas[i] += px),
  };
}

/** Un tic del reloj: corre los cuadros encolados y deja correr los `setTimeout`. */
async function cuadro() {
  const lote = cuadrosPendientes.splice(0);
  for (const cb of lote) cb(performance.now());
  // 5 ms porque el módulo usa `setTimeout(…, 1)` para dejar pasar el evento de
  // `scroll` que sigue a un cambio de tamaño.
  await new Promise((r) => setTimeout(r, 5));
}

const cuadros = async (n: number) => {
  for (let i = 0; i < n; i++) await cuadro();
};

/** Corre cuadros hasta que se cumpla algo, con tope. Devuelve si se cumplió. */
async function cuadrosHasta(cumple: () => boolean, tope: number) {
  for (let i = 0; i < tope; i++) {
    if (cumple()) return true;
    await cuadro();
  }
  return cumple();
}

/**
 * Un hilo montado y listo, con el contenido ya medido una vez.
 *
 * Esa primera medición no es decorado: el módulo trata el primer aviso del
 * observador como la apertura y baja de un corte, así que sin ella toda prueba
 * estaría midiendo la apertura en vez de lo que quiere medir.
 */
async function hilo(opciones: { alto: number; contenido: number }) {
  const { el, emitir } = contenedorFalso(opciones.alto, opciones.contenido);
  const p = createRoot(() => seguirElFondo());
  const dentro = { style: {} };
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(dentro as HTMLElement);
  disparar!(dentro, opciones.contenido);
  // Dónde quedó la barra **sin haber corrido un solo cuadro**. Es lo que ve la
  // pantalla en el primer pintado; ver la prueba de la apertura.
  const antesDelPrimerCuadro = el.scrollTop;
  await cuadros(3);
  /** Hace crecer el contenido y avisa, como haría el navegador. */
  const crecer = async (px: number, n = 3) => {
    el.scrollHeight += px;
    disparar!(dentro, el.scrollHeight);
    await cuadros(n);
  };
  /** Mueve la barra como la movería la persona. */
  const arrastrar = async (a: number) => {
    el.scrollTop = a;
    await cuadros(1);
  };
  const rueda = async (deltaY: number) => {
    emitir("wheel", { target: el, deltaY });
    await cuadros(1);
  };
  const fondo = () => el.scrollHeight - el.clientHeight;
  /**
   * Cuánto le falta al hilo para estar en el final.
   *
   * **Nunca es cero, y eso es el diseño.** El módulo apunta a
   * `scrollHeight - 1 - clientHeight`: ese píxel es lo que hace que la cuenta
   * funcione dentro de un contenedor con `zoom`, donde el fondo de verdad es
   * fraccionario y `scrollTop` no puede valerlo. Afirmar la igualdad exacta
   * sería afirmar justo lo que el módulo evita a propósito.
   */
  const falta = () => fondo() - el.scrollTop;
  return { p, el, dentro, crecer, arrastrar, rueda, fondo, falta, antesDelPrimerCuadro };
}

/**
 * «Está en el final», con lo que el módulo se reserva.
 *
 * Un píxel es el de [`fondo`] —el que hace que la cuenta cierre bajo `zoom`— y
 * la fracción que sobra es el último paso del muelle, que se apaga cuando lo que
 * le queda por mover ya no llega a un 1/64 de píxel. Exigir cero exacto sería
 * exigir que el muelle terminara en un tiempo que la física no le da.
 */
const HOLGURA = 26;

function enElFinal(falta: number, nota = "el hilo tenía que estar en el final") {
  assert.ok(
    falta <= HOLGURA + 1.5,
    `${nota}; se quedó a ${falta}px (el destino son ${HOLGURA}px por encima del máximo)`,
  );
}

// ── Lo que tiene que pasar ──────────────────────────────────────────────────

test("la bajada que se pide no se suelta a sí misma", async () => {
  // El muelle mueve la barra, y cada movimiento emite un `scroll`. Si esos
  // eventos contaran como gestos, el hilo se soltaría en el primer cuadro de su
  // propia bajada y no volvería a seguir a nadie.
  //
  // **Se prueba sobre `bajar` y no sobre el crecimiento, y eso es el cambio.**
  // Seguir al contenido que crece ya no anima —se pega de un corte dentro del
  // observador—, así que ahí no queda animación que pudiera auto-soltarse. El
  // muelle sigue vivo donde el movimiento dice algo: el botón de bajar y mandar
  // un mensaje.
  const h = await hilo({ alto: 400, contenido: 4000 });
  await h.arrastrar(0);
  assert.equal(h.p.alFondo(), false, "primero, lejos del final");

  h.p.bajar();
  await cuadro();
  assert.ok(h.falta() > HOLGURA + 1.5, "el muelle todavía va por el camino");
  assert.equal(h.p.alFondo(), true, "y sigue siguiendo mientras lo recorre");
  const llego = await cuadrosHasta(() => h.falta() <= HOLGURA + 1.5, 300);
  assert.ok(llego, `el muelle no llegó; se quedó a ${h.falta()}px`);
});

test("volver a una conversación después de una vacía sigue siguiendo", async () => {
  // La caja de una tarea nueva se pinta centrada y **sin contenedor de scroll**,
  // así que ir a una tarea vacía y volver monta elementos distintos.
  //
  // Lo que esto fija es que el contenido nuevo cuente como una apertura. Sin
  // olvidar el alto del anterior, una conversación **más corta** que la que se
  // dejó mide una diferencia negativa, el observador la trata como que el hilo
  // encogió, y la tarea abre a media altura. Que sea más corta que la primera no
  // es decorado: es la condición del defecto.
  const h = await hilo({ alto: 400, contenido: 2000 });

  const { el: otro } = contenedorFalso(400, 1000);
  const otroDentro = {};
  h.p.contenedor(otro as unknown as HTMLElement);
  h.p.contenido(otroDentro as HTMLElement);
  disparar!(otroDentro, 1000);
  await cuadros(3);
  assert.ok(
    otro.scrollHeight - otro.clientHeight - otro.scrollTop <= HOLGURA + 1.5,
    "abre en el final",
  );

  otro.scrollHeight += 700;
  disparar!(otroDentro, otro.scrollHeight);
  await cuadros(3);
  enElFinal(otro.scrollHeight - otro.clientHeight - otro.scrollTop);
});

test("subir a releer suelta el hilo AUNQUE esté entrando texto", async () => {
  // El defecto 2 de la cabecera del módulo, y el que más se notaba con un turno
  // largo: `alScrollear` descartaba el evento entero mientras el contenido
  // cambiara de alto —o sea, casi siempre—, así que arrastrar la barra, el
  // trackpad y las teclas **no soltaban nada** y el delta siguiente devolvía
  // abajo. Se salvaba solo la rueda, que tiene manejador propio.
  //
  // Aquí no se toca la rueda a propósito: lo que se afirma es que un gesto que
  // llega solo como un evento de `scroll` cuenta.
  const h = await hilo({ alto: 400, contenido: 2000 });
  h.el.scrollHeight += 300;
  disparar!(h.dentro, h.el.scrollHeight);
  h.el.scrollTop = h.el.scrollTop - 200;
  await cuadros(3);

  assert.equal(h.p.alFondo(), false, "el gesto tenía que soltar el hilo");
  const donde = h.el.scrollTop;
  await h.crecer(600);
  assert.equal(h.el.scrollTop, donde, "y lo que entra después no lo mueve");
});

test("lo que entra con alguien leyendo arriba se anuncia, y el aviso se apaga al bajar", async () => {
  const h = await hilo({ alto: 400, contenido: 2000 });
  await h.rueda(-1);
  assert.equal(h.p.hayNuevos(), false, "soltarse no es una novedad");

  await h.crecer(600);
  assert.equal(h.p.hayNuevos(), true, "entró algo que no se está viendo");

  h.p.bajar({ animacion: "instantanea" });
  await cuadros(3);
  assert.equal(h.p.hayNuevos(), false, "y se apaga al ir a verlo");
});

test("bajar a mano mientras la respuesta crece no rebota a donde estabas", async () => {
  // El síntoma: estando suelto, la barra vuelve sola al sitio anterior en
  // cuanto entra texto. Fija que el gesto hacia abajo mueve el ancla.
  const { el } = contenedorFalso(400, 2000);
  const p = createRoot(() => seguirElFondo());
  const c = contenidoFalso(el, Array(10).fill(200));
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 2000);
  await cuadros(3);

  el.scrollTop = 600;
  await cuadros(1);
  assert.equal(p.alFondo(), false, "primero, suelto");

  // Y desde ahí baja un poco a mano, sin llegar al final.
  el.scrollTop = 800;
  await cuadros(1);

  // Crece el último bloque, que es lo que hace el texto que va llegando.
  c.crecer(9, 120);
  el.scrollHeight += 120;
  disparar!(c, el.scrollHeight);
  await cuadros(3);

  assert.equal(el.scrollTop, 800, "la barra tenía que quedarse donde la persona la dejó");
});

/** Un hilo que sigue el fondo sobre quince bloques, con el turno en la mano de la prueba. */
async function hiloConTurno() {
  const { el } = contenedorFalso(600, 3000);
  const { p, ponTurno } = createRoot(() => {
    const [enTurno, ponTurno] = createSignal(true);
    return { p: seguirElFondo(enTurno), ponTurno };
  });
  const c = Object.assign(contenidoFalso(el, Array(15).fill(200)), { style: {} as Record<string, string> });
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 3000);
  await cuadros(3);
  /** El último bloque encoge, como el registro que se pliega. */
  const encoger = async (px: number) => {
    c.crecer(14, -px);
    el.scrollHeight -= px;
    disparar!(c, el.scrollHeight);
    await cuadros(3);
  };
  /** Cierra el turno sin que el contenido cambie de alto. */
  const cerrarTurno = async () => {
    ponTurno(false);
    await cuadros(3);
  };
  return { el, p, c, encoger, cerrarTurno };
}

// El registro del turno se pliega al recargarse ya cerrado: nada llega después a ocupar lo encogido.

test("encoger durante un turno activo no inyecta espacio vacío bajo el último bloque", async () => {
  const h = await hiloConTurno();
  await h.encoger(150);
  assert.equal(h.c.style.paddingBottom ?? "", "", "no debe inyectar relleno vacío mientras corren herramientas o razonamiento");
  assert.equal(h.p.alFondo(), true);
  await h.encoger(350);
  assert.equal(h.c.style.paddingBottom ?? "", "", "tampoco tras encoger más al plegar narración dentro de TurnActivity");
  assert.equal(h.p.alFondo(), true);
  await h.cerrarTurno();
  assert.equal(h.c.style.paddingBottom ?? "", "");
  assert.equal(h.p.alFondo(), true);
});

test("no ancla a un hijo fuera de pantalla debajo de la vista al subir rápido dentro de margen virtual", async () => {
  // Simula `VirtualThread`: el primer hijo montado tiene un `margin-top` virtual de 2000 px.
  const { el } = contenedorFalso(400, 4000);
  const p = createRoot(() => seguirElFondo());
  let margenSuperior = 2000;
  const hijos = [0, 1, 2].map((i) => ({
    isConnected: true,
    getBoundingClientRect() {
      const inicio = margenSuperior + i * 200;
      return { top: inicio - el.scrollTop, bottom: inicio + 200 - el.scrollTop };
    },
  }));
  const c = { children: Object.assign(hijos, { length: hijos.length }) };
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 4000);
  await cuadros(3);

  // Suelto viendo los hijos montados.
  el.scrollTop = 2100;
  await cuadros(1);

  // Subida rápida dentro del margen virtual aún sin montar: el primer hijo queda en top=1500 >= 400.
  el.scrollTop = 500;
  await cuadros(1);

  // El margen virtual encoge -1000 px al reemplazarse por filas más cortas que lo estimado.
  margenSuperior = 1000;
  p.sostener();
  assert.equal(el.scrollTop, 500, "no debe arrastrar `scrollTop` a 0 por un hijo que estaba fuera de pantalla");
});

test("abrir el desplegable de pensando estando al final no salta a la mitad de la caja ni marca mensajes nuevos", async () => {
  const { el } = contenedorFalso(500, 2000);
  const p = createRoot(() => seguirElFondo());
  const oyentes = new Map<string, Array<(e: unknown) => void>>();
  const c = Object.assign(contenidoFalso(el, Array(10).fill(200)), {
    style: {} as Record<string, string>,
    addEventListener: (n: string, f: (e: unknown) => void) => void oyentes.set(n, [...(oyentes.get(n) ?? []), f]),
    removeEventListener: () => {},
  });
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 2000);
  await cuadros(3);
  enElFinal(el.scrollHeight - el.clientHeight - el.scrollTop);

  const antes = el.scrollTop;
  // Clic en fase de captura sobre `<button aria-expanded="false">` («Pensando… >»)
  const boton = {
    closest: (sel: string) => (sel.includes("aria-expanded") ? boton : null),
    getAttribute: (name: string) => (name === "aria-expanded" ? "false" : null),
  };
  oyentes.get("click")?.forEach((fn) => fn({ target: boton }));

  // El bloque de pensamiento se despliega +1000 px.
  c.crecer(9, 1000);
  el.scrollHeight += 1000;
  disparar!(c, el.scrollHeight);
  await cuadros(3);

  assert.equal(el.scrollTop, antes, "abrir Pensando… debe dejar la cabecera exactamente donde se pulsó (0 px de salto)");
  assert.equal(p.hayNuevos(), false, "abrir un desplegable propio no debe anunciar mensajes nuevos");

  // Cerrar el desplegable (aria-expanded="true") durante un turno no mete relleno falso y vuelve a enganchar al fondo.
  const botonAbierto = {
    closest: (sel: string) => (sel.includes("aria-expanded") ? botonAbierto : null),
    getAttribute: (name: string) => (name === "aria-expanded" ? "true" : null),
  };
  oyentes.get("click")?.forEach((fn) => fn({ target: botonAbierto }));
  c.crecer(9, -1000);
  el.scrollHeight -= 1000;
  disparar!(c, el.scrollHeight);
  await cuadros(3);

  assert.equal(c.style.paddingBottom ?? "", "", "cerrar un desplegable no debe inyectar relleno vacío");
  assert.equal(p.alFondo(), true, "al cerrarse y volver a verse el final, sigue enganchado");
});

test("tomarAncla ignora el espaciador decorativo aria-hidden al final del hilo", async () => {
  const { el } = contenedorFalso(400, 2200);
  const p = createRoot(() => seguirElFondo());
  const c = contenidoFalso(el, Array(10).fill(200));
  const espaciador = {
    isConnected: true,
    getAttribute: (name: string) => (name === "aria-hidden" ? "true" : null),
    getBoundingClientRect: () => ({ top: 2000 - el.scrollTop, bottom: 2200 - el.scrollTop }),
  };
  c.children.push(espaciador as unknown as (typeof c.children)[number]);
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 2200);
  await cuadros(3);

  // Suelto al final (donde el último bloque real acaba en y=2000 y el espaciador ocupa 2000..2200).
  el.scrollTop = 1750;
  await cuadros(1);
  const lectura = p.lectura();
  assert.ok(lectura, "debe tener ancla de lectura");
  assert.notEqual(lectura.el, espaciador, "no debe anclarse al espaciador aria-hidden");
});

test("anteponer estando suelto compensa el desplazamiento real del hijo visible aunque se recorte por debajo", async () => {
  const { el } = contenedorFalso(400, 2000);
  const p = createRoot(() => seguirElFondo());
  const bloqueAlturas = Array(10).fill(200);
  const makeChild = (idx: () => number) => ({
    isConnected: true,
    getBoundingClientRect() {
      const i = idx();
      const inicio = bloqueAlturas.slice(0, i).reduce((a, b) => a + b, 0);
      return { top: inicio - el.scrollTop, bottom: inicio + bloqueAlturas[i]! - el.scrollTop };
    },
  });
  const c = {
    style: {} as Record<string, string>,
    children: bloqueAlturas.map((_, i) => makeChild(() => i)),
  };
  p.contenedor(el as unknown as HTMLElement);
  p.contenido(c as unknown as HTMLElement);
  disparar!(c, 2000);
  await cuadros(3);

  // Suelto leyendo bloque 2 (y=400, top=-50).
  el.scrollTop = 450;
  await cuadros(1);
  const leido = c.children[2]!;
  assert.equal(leido.getBoundingClientRect().top, -50);

  // Se anteponen 1200 px arriba (4 bloques de 300) y simultáneamente se recortan 400 px al final (2 bloques de 200):
  // crecio = 1200 - 400 = +800, pero el bloque leído realmente bajó +1200 px.
  p.anteponer(() => {
    bloqueAlturas.splice(-2, 2);
    bloqueAlturas.unshift(...Array(4).fill(300));
    const nuevos = Array.from({ length: 4 }, (_, k) => makeChild(() => k));
    const desplazados = c.children.slice(0, -2).map((node, oldIdx) => {
      const targetIdx = oldIdx + 4;
      return Object.assign(node, {
        getBoundingClientRect() {
          const inicio = bloqueAlturas.slice(0, targetIdx).reduce((a, b) => a + b, 0);
          return { top: inicio - el.scrollTop, bottom: inicio + bloqueAlturas[targetIdx]! - el.scrollTop };
        },
      });
    });
    c.children = [...nuevos, ...desplazados];
    el.scrollHeight += 800; // 2800
  });

  // 450 + 1200 = 1650 (no 450 + 800 = 1250).
  assert.equal(el.scrollTop, 1650, "debe compensar los +1200 px reales por encima aunque haya recorte abajo");
  assert.equal(leido.getBoundingClientRect().top, -50, "el bloque leído conserva su posición exacta en pantalla");
  disparar!(c, el.scrollHeight);
  await cuadros(3);
  assert.equal(el.scrollTop, 1650, "el ResizeObserver posterior no debe volver a ajustar scrollTop");
  assert.equal(p.hayNuevos(), false);
});
