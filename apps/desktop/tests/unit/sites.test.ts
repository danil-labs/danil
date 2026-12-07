import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

/**
 * **Cuándo se puede enseñar la capa nativa de un sitio, que es lo que falla
 * callado.**
 *
 * La capa es un webview hijo de la ventana: flota sobre el DOM y se pinta encima
 * de lo que haya en su rectángulo. Quien decide si se enseña es
 * `lib/sites.ts`, y **equivocarse ahí no da ningún error**:
 *
 * - hacia esconder de más, la pestaña se queda en un hueco vacío con la página
 *   ya cargada detrás — que es exactamente lo que pasó: `index.html` tiene
 *   `#root` **y** el `<script type="module">` que arranca la app, la primera
 *   versión contaba hijos de `<body>` y pedía uno solo, y la respuesta era
 *   «siempre hay algo encima». El webview pedía la página —se veía en el
 *   registro del servidor— y se quedaba en 1×1 y oculto;
 * - hacia enseñar de más, un menú o un diálogo se abre **detrás** del sitio.
 *
 * Ninguno de los dos se parece a un fallo, y no lo caza ningún guarda de estilo
 * ni el compilador. Por eso esto.
 *
 * El módulo se importa **una vez y con el DOM ya puesto**: engancha su
 * `MutationObserver` a `document.body` en la primera consulta, y ese `body` es
 * el que tenga el globo en ese momento.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.MutationObserver = dom.window.MutationObserver;

const { hayCapaEncima, huecoLibre, suspendSiteLayers } = await import("../../src/lib/sites.ts");

const body = dom.window.document.body;

/** El hueco de una capa en la columna derecha, como la vista de un sitio. */
const HUECO = { x: 600, y: 40, width: 400, height: 700 };

/** jsdom no maqueta: cada elemento dice el rectángulo que tendría en la ventana. */
function ocupa(el: Element, x: number, y: number, width: number, height: number) {
  el.getBoundingClientRect = () => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;
}

/** Un portal como los de `Kobalte.Portal` y Solid: un `div` sin tamaño con lo que pinta `fixed` dentro. */
function abrirPortal(x: number, y: number, width: number, height: number) {
  const portal = dom.window.document.createElement("div");
  const dentro = dom.window.document.createElement("div");
  ocupa(dentro, x, y, width, height);
  portal.append(dentro);
  body.append(portal);
  return portal;
}

/** Deja `<body>` como lo deja `index.html` recién cargado. */
function comoIndexHtml() {
  body.innerHTML = "";
  const root = dom.window.document.createElement("div");
  root.id = "root";
  const script = dom.window.document.createElement("script");
  script.setAttribute("type", "module");
  body.append(root, script);
}

/**
 * `MutationObserver` entrega en una microtarea, así que hay que soltar el hilo
 * antes de preguntar. Sin esto la prueba leería el estado de antes y pasaría
 * sobre el defecto.
 */
const asentar = () => new Promise((r) => setTimeout(r, 0));

test("un portal en otra columna no esconde la capa", async () => {
  comoIndexHtml();
  await asentar();
  // El menú de `/` del chat, a la izquierda del PDF.
  abrirPortal(40, 500, 400, 240);
  await asentar();
  assert.equal(hayCapaEncima(HUECO), false, "escribir `/` en el chat escondía la capa");
  assert.equal(hayCapaEncima({ x: 0, y: 0, width: 500, height: 800 }), true, "la capa de esa columna sí se esconde");
});

test("un diálogo esconde todas las capas", async () => {
  comoIndexHtml();
  await asentar();
  // El fondo del diálogo cubre la ventana entera, aunque la caja esté en medio.
  const portal = dom.window.document.createElement("div");
  const fondo = dom.window.document.createElement("div");
  const caja = dom.window.document.createElement("div");
  ocupa(fondo, 0, 0, 1280, 800);
  ocupa(caja, 340, 200, 600, 400);
  portal.append(fondo, caja);
  body.append(portal);
  await asentar();
  assert.equal(hayCapaEncima(HUECO), true);
  assert.equal(hayCapaEncima({ x: 0, y: 0, width: 300, height: 800 }), true);
});

test("lo que tapa más de la mitad sí esconde la capa", async () => {
  comoIndexHtml();
  await asentar();
  abrirPortal(HUECO.x + 100, HUECO.y + 100, 200, 500);
  await asentar();
  assert.equal(huecoLibre(HUECO), null);
  const soltar = suspendSiteLayers();
  comoIndexHtml();
  await asentar();
  assert.equal(huecoLibre(HUECO), null, "la capa modal nativa tapa la ventana entera");
  soltar();
});

