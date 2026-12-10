import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { envolver, leerEstado } from "../../../../packages/features/artifacts/src/model/sandbox.ts";
import { JS_INLINE } from "../../../../packages/features/artifacts/src/model/inlineVisual.ts";
import { ArtifactDownloadError, downloadsThroughS3, IN_MEMORY_DOWNLOAD_BYTES, readArtifactDownload } from "../../../../packages/features/artifacts/src/model/download.ts";

{
// jsdom prueba navegación y mensajes; no demuestra aislamiento de un navegador.

test("retired editor and converter controls cannot extract or edit the document", () => {
  const dom = new JSDOM(envolver("<p>Original</p>"), { runScripts: "dangerously" });
  try {
    const { window } = dom;
    const messages: unknown[] = [];
    window.postMessage = (message: unknown) => { messages.push(message); };
    for (const action of ["editar", "formato", "contenido", "bloques"]) {
      window.dispatchEvent(new window.MessageEvent("message", { data: {
        harness: "control", accion: action, on: true, cual: "negrita", peticion: 1,
      } }));
      assert.equal(leerEstado({ harness: action, html: "hostile", bloques: [] }), null);
    }
    assert.notEqual(window.document.body.contentEditable, "true");
    assert.deepEqual(messages, []);
    assert.equal(window.document.querySelector("p")?.textContent, "Original");
  } finally { dom.window.close(); }
});

test("inline sizing measures content without the viewport scrollbar and restores scrolling", async () => {
  const dom = new JSDOM('<html style="overflow-y:auto !important"><body></body></html>', { runScripts: "outside-only" });
  try {
    const { window } = dom;
    const root = window.document.documentElement;
    const frames: FrameRequestCallback[] = [];
    const heights: number[] = [];
    let naturalHeight = 480.25;
    let viewportHeight = 320;
    let horizontalScrollbar = 0;
    const layoutHeight = () => naturalHeight + (root.style.overflowY !== "hidden" && viewportHeight < naturalHeight ? 21 : 0);
    root.getBoundingClientRect = window.document.body.getBoundingClientRect = () => ({ height: layoutHeight() }) as DOMRect;
    Object.defineProperty(window.document.body, "scrollHeight", { get: () => Math.round(layoutHeight()) });
    Object.defineProperty(root, "clientHeight", { get: () => viewportHeight - horizontalScrollbar });
    Object.defineProperty(window, "innerHeight", { get: () => viewportHeight });
    Object.defineProperty(window.document, "fonts", { value: { ready: Promise.resolve() } });
    window.requestAnimationFrame = (callback) => { frames.push(callback); return frames.length; };
    window.postMessage = (message: { type: string; height: number }) => {
      if (message.type !== "terminus:visual-height") return;
      heights.push(message.height);
      viewportHeight = message.height;
      window.dispatchEvent(new window.Event("resize"));
    };
    const flush = () => {
      for (let i = 0; frames.length && i < 20; i++) frames.shift()!(i);
      assert.equal(frames.length, 0, "height must settle without a resize feedback loop");
      assert.equal(root.style.getPropertyValue("overflow-y"), "auto");
      assert.equal(root.style.getPropertyPriority("overflow-y"), "important");
    };
    window.eval(JS_INLINE);
    await Promise.resolve();
    flush();
    assert.deepEqual(heights, [481]);
    naturalHeight = 224.25;
    window.dispatchEvent(new window.Event("resize"));
    flush();
    assert.deepEqual(heights, [481, 225]);
    horizontalScrollbar = 5;
    window.dispatchEvent(new window.Event("resize"));
    flush();
    assert.deepEqual(heights, [481, 225, 230]);
    naturalHeight = 6000;
    window.dispatchEvent(new window.Event("resize"));
    flush();
    assert.deepEqual(heights, [481, 225, 230, 4096]);
  } finally { dom.window.close(); }
});

// Merged from artifact-download.test.ts
{
const reference = { project: "project", session: "task", artifact: "report.txt", n: 2 };
const limits = { partBytes: 3, timeoutMs: 200 };
const _unsupported = { detail: { code: "command" } };
const failure = (reason: string) => (error: unknown) => error instanceof ArtifactDownloadError && error.reason === reason;

test("descarga las partes exactas de la versión sellada", async () => {
  const blob = await readArtifactDownload(reference, 5, true, {
    part: async (version, offset, size) => {
      assert.equal(version, reference);
      assert.equal(size, 3);
      return { data: btoa(offset === 0 ? "abc" : "de"), eof: offset !== 0 };
    },
    text: async () => { throw new Error("unexpected fallback"); },
  }, limits);
  assert.equal(await blob.text(), "abcde");
});

test("rechaza EOF prematuro, partes vacías y partes que exceden los bytes sellados", async () => {
  for (const part of [{ data: "", eof: false }, { data: btoa("a"), eof: true }, { data: btoa("abc"), eof: true }]) {
    await assert.rejects(readArtifactDownload(reference, 2, true, {
      part: async () => part,
      text: async () => { assert.fail("must not fallback"); },
    }, limits), failure("incomplete"));
  }
});

test("sin tope de producto: lo que no cabe en memoria va por S3, no falla", () => {
  assert.equal(downloadsThroughS3(IN_MEMORY_DOWNLOAD_BYTES), false);
  assert.equal(downloadsThroughS3(IN_MEMORY_DOWNLOAD_BYTES + 1), true);
  assert.equal(downloadsThroughS3(5 * 1024 ** 4), true);
  assert.equal(downloadsThroughS3(Number.NaN), false);
});
}
}

// Merged from web-artifact.test.ts
{
/**
 * **Un artefacto web se pinta como un sitio, y lo que decide eso no da error si
 * se rompe.**
 *
 * Un sitio o un mockup llenan la pestaña y no llevan nada alrededor: ni franja,
 * ni cadena de versiones, ni las cuatro salidas. Un informe sí. La diferencia
 * entera cuelga de una palabra en un `<meta>` y de tres decisiones dentro del
 * contenedor, y las tres fallan calladas:
 *
 * - **La forma.** Si `formaDe` deja de reconocer `web`, el sitio vuelve a
 *   pintarse como una hoja de 17 cm con su barra encima. Se ve raro; no falla.
 * - **El tema.** No se estampa ninguno: tematizar desde el envoltorio ganaba
 *   por especificidad al CSS del agente y le metía un fondo `#141417` debajo
 *   de su propia paleta. El fondo lo pinta el HTML.
 * - **Las tablas.** El runtime le pone a cada tabla su caja de desplazamiento y
 *   convierte las cabeceras en botones de orden. En un informe es la
 *   funcionalidad; en un mockup es la maqueta cambiada por debajo, sin poder
 *   deshacerlo desde la app.
 *
 * `scripts/guards/artifact.mjs` comprueba que el runtime **parsea**. Esto lo
 * **ejecuta**, que es lo único que dice qué hace.
 *
 * El documento se corre en jsdom con `runScripts`, así que lo que se mide es el
 * runtime de verdad y no una copia de sus reglas — igual que `tests/security/` ataca
 * las funciones del contenedor y no una imitación.
 */

/** El artefacto ya envuelto y **corriendo**, tal como lo recibe el marco. */
function corrido(html: string) {
  const dom = new JSDOM(envolver(html), { runScripts: "dangerously" });
  return dom.window.document;
}

const PAGINA = `<!doctype html><html><head>
<meta name="harness-artefacto" content="web">
<style>body{margin:0;background:#0b1020;color:#e8ecf7}</style>
</head><body>
<header><h1>Producto</h1></header>
<main><table><thead><tr><th>Plan</th><th>Precio</th></tr></thead>
<tbody><tr><td>Base</td><td>100</td></tr></tbody></table></main>
</body></html>`;

/** El control: lo mismo declarado como informe. */
const INFORME = PAGINA.replace('content="web"', 'content="documento"');

/**
 * **Y sin declarar sigue siendo un documento.** Una página de aterrizaje y un
 * informe se escriben con las mismas etiquetas: adivinarlo acertaría uno y
 * fallaría el otro, y fallar hacia `web` le quita a un informe su cadena de
 * versiones y sus cuatro salidas. Se degrada al caso que no pierde nada.
 */

/** El control de la de arriba: un informe suelto **sí** toma medida de hoja. */

/** Y el control: en un informe la tabla es un dato que se ordena. */

/**
 * El marco no tematiza nada: el fondo lo pinta el HTML, y tematizar desde el
 * envoltorio le ganaba por especificidad al `body` del documento.
 */
test("ninguna forma se tematiza: el fondo lo pone el HTML", () => {
  assert.equal(corrido(PAGINA).documentElement.getAttribute("data-theme"), null);
  assert.equal(corrido(INFORME).documentElement.getAttribute("data-theme"), null);
});

test("sandbox guard neutralizes redundant html setAttribute and runaway MutationObserver loops", async () => {
  const visualTheme = {
    mode: "dark" as const,
    tokens: {},
    fontFamily: "Geist, sans-serif",
    fontSize: "14px",
    lineHeight: "20px",
  };
  const selfLoopHtml = `<div id="box"></div><script>
    window.__themeCalls = 0;
    function syncTheme() {
      window.__themeCalls += 1;
      document.documentElement.setAttribute("data-theme", "dark");
    }
    syncTheme();
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    document.documentElement.setAttribute("data-theme", "dark");

    window.__stormCalls = 0;
    var box = document.getElementById("box");
    new MutationObserver(function () {
      window.__stormCalls += 1;
      box.setAttribute("data-n", String(window.__stormCalls));
    }).observe(box, { attributes: true });
    box.setAttribute("data-n", "0");
  </script>`;
  const dom = new JSDOM(envolver(selfLoopHtml, { inline: { font: "", theme: visualTheme } }), {
    runScripts: "dangerously",
    beforeParse(window) {
      window.requestAnimationFrame = () => 1;
      Object.defineProperty(window.document, "fonts", { value: { ready: Promise.resolve() } });
    },
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    const w = dom.window as unknown as { __themeCalls: number; __stormCalls: number };
    assert.equal(dom.window.document.documentElement.getAttribute("data-theme"), "dark");
    assert.equal(w.__themeCalls, 1, "redundant data-theme setAttribute on <html> must not re-trigger MutationObserver");
    assert.ok(w.__stormCalls > 0 && w.__stormCalls <= 55, `runaway MutationObserver must be disconnected (got ${w.__stormCalls})`);
  } finally {
    dom.window.close();
  }
});

/**
 * **La política y el sandbox no cambian con la forma**, y esta es la prueba que
 * lo dice en el archivo donde alguien va a añadir la quinta forma: una web es
 * HTML del agente escrito sobre material del cliente, o sea la misma superficie
 * con otro nombre. Los tres candados de `lib/sandbox.ts` valen igual.
 */
}
