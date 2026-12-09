import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { fromMarkdown } from "mdast-util-from-markdown";

const { remarkMatematicas } = await import("../../../../packages/ui/src/markdown-math.ts");
const { pintarFormula, OPCIONES_KATEX } = await import("../../../../packages/ui/src/markdown-katex.ts");
const katex = (await import("katex")).default;

type Nodo = { type: string; value?: string; children?: Nodo[] };

// El mismo camino que recorre `solid-markdown`: extensiones del plugin y su transformación.
function arbol(md: string): Nodo {
  const datos: Record<string, unknown> = {};
  const transformar = remarkMatematicas.call({ data: () => datos });
  const raiz = fromMarkdown(md, {
    extensions: datos.micromarkExtensions as never,
    mdastExtensions: datos.fromMarkdownExtensions as never,
  }) as unknown as Nodo;
  transformar(raiz);
  return raiz;
}

function formulas(md: string): { tipo: string; tex: string }[] {
  const out: { tipo: string; tex: string }[] = [];
  const visitar = (n: Nodo) => {
    if (n.type === "math" || n.type === "inlineMath") out.push({ tipo: n.type, tex: n.value ?? "" });
    n.children?.forEach(visitar);
  };
  visitar(arbol(md));
  return out;
}

const MAXWELL = `Aquí están, en forma diferencial (unidades del SI):

**Ley de Gauss**
$$\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}$$

**Ley de Gauss para el magnetismo**
$$\\nabla \\cdot \\mathbf{B} = 0$$

**Ley de Faraday**
$$\\nabla \\times \\mathbf{E} = -\\frac{\\partial \\mathbf{B}}{\\partial t}$$

**Ley de Ampère-Maxwell**
$$\\nabla \\times \\mathbf{B} = \\mu_0 \\mathbf{J} + \\mu_0 \\varepsilon_0 \\frac{\\partial \\mathbf{E}}{\\partial t}$$`;

test("las ecuaciones de Maxwell salen como cuatro fórmulas de bloque bajo su título", () => {
  const raiz = arbol(MAXWELL);
  assert.deepEqual(
    raiz.children?.map((n) => n.type),
    ["paragraph", "paragraph", "math", "paragraph", "math", "paragraph", "math", "paragraph", "math"],
  );
  assert.equal(raiz.children?.[1].children?.[0].type, "strong");
  assert.equal(raiz.children?.[2].value, "\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}");
  for (const f of formulas(MAXWELL)) assert.doesNotThrow(() => katex.renderToString(f.tex, OPCIONES_KATEX));
});

test("el dinero no es una fórmula", () => {
  for (const md of [
    "cuesta $5 y luego $10",
    "entre $5-$10 al mes",
    "US$5 y US$10",
    "El plan vale $20, el otro $30 y el tercero $40.",
    "pagas $ 5 y $ 6",
  ]) {
    assert.deepEqual(formulas(md), [], md);
  }
});

test("las cuatro formas de delimitar", () => {
  assert.deepEqual(formulas("la energía $E = mc^2$ y \\(a+b\\) en línea"), [
    { tipo: "inlineMath", tex: "E = mc^2" },
    { tipo: "inlineMath", tex: "a+b" },
  ]);
  assert.deepEqual(formulas("Antes\n\\[\n\\int_0^1 x\\,dx\n\\]\nDespués"), [{ tipo: "math", tex: "\\int_0^1 x\\,dx" }]);
  assert.deepEqual(formulas("$$\nx = 1\n\ny = 2\n$$"), [{ tipo: "math", tex: "x = 1\n\ny = 2" }]);
});

test("a medio escribir, la fórmula abierta es texto y no rompe el resto", () => {
  assert.deepEqual(formulas("la suma $\\sum_{i=1}"), []);
  assert.deepEqual(formulas("**Ley**\n\\(\\frac{a}{"), []);
  // El bloque abierto llega al final del mensaje, como un bloque de código.
  assert.deepEqual(formulas("$$\n\\nabla \\cdot"), [{ tipo: "math", tex: "\\nabla \\cdot" }]);
});

const { window } = new JSDOM("");
globalThis.document = window.document;

test("una macro global no pasa de una fórmula a la siguiente", () => {
  const caja = document.createElement("span");
  assert.equal(pintarFormula("\\gdef\\malo{1}\\malo", false, caja), null);
  assert.notEqual(pintarFormula("\\malo", false, caja), null);
});

test("pintarFormula reutiliza caché sin alterar salida ni manejo de errores", () => {
  const caja1 = document.createElement("span");
  const caja2 = document.createElement("span");
  assert.equal(pintarFormula("E = mc^2", false, caja1), null);
  assert.equal(pintarFormula("E = mc^2", false, caja2), null);
  assert.equal(caja1.innerHTML, caja2.innerHTML);
  assert.ok(caja2.innerHTML.includes("katex"));

  const cajaBloque = document.createElement("span");
  assert.equal(pintarFormula("E = mc^2", true, cajaBloque), null);
  assert.notEqual(cajaBloque.innerHTML, caja1.innerHTML);

  const cajaError = document.createElement("span");
  const err1 = pintarFormula("\\frac{1}{", false, cajaError);
  const err2 = pintarFormula("\\frac{1}{", false, cajaError);
  assert.ok(err1 && err1 === err2);
  assert.equal(cajaError.textContent, "");
});

// Merged from markdown-table.test.ts
{
const { ANCHO_MINIMO, anchosDeColumnas } = await import("../../../../packages/ui/src/markdown-table.ts");

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test("una palabra sin espacios más ancha que la tabla no obliga a desplazarla", () => {
  const anchos = anchosDeColumnas([700, 150], [700, 1500], 600);
  assert.ok(anchos[0] < 700, `ruta: ${anchos[0]}`);
  assert.ok(anchos[1] >= 150);
  assert.ok(suma(anchos) <= 600);
});

test("ninguna columna baja del ancho mínimo", () => {
  const anchos = anchosDeColumnas([4, 4, 4], [10, 10, 2000], 300);
  assert.ok(anchos.every((w) => w >= ANCHO_MINIMO));
  assert.deepEqual(anchosDeColumnas([], [], 500), []);
});
}
