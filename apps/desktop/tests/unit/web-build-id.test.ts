/**
 * El aviso «Nueva versión de esta página» (`packages/session/src/UpdateNotice.tsx`)
 * compara el id de build que trae `index.html` con el de la página desplegada.
 * Antes comparaba la entrada y la primera hoja de estilo del documento vivo, pero
 * la app agrega hojas al `<head>` al correr y el HTML servido no trae ninguna:
 * las dos nunca coincidían y el aviso salía en cada vuelta a la pestaña.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { buildIdOfHtml, buildIdOfPage, offersBuild, WEB_BUILD_META } from "../../../../packages/session/src/build-id.ts";
import { webBuildId } from "../../scripts/web-build-id.mjs";

const files = [
  { fileName: "assets/web-BTWVs_qn.js", content: "console.log(1)" },
  { fileName: "assets/main-1traJeyA.css", content: "body{}" },
  { fileName: "web.html", content: "<html></html>" },
];
const page = (id: string, extra = "") => `<!doctype html><html><head>\n    <meta name="${WEB_BUILD_META}" content="${id}" />${extra}<script type="module" crossorigin src="/assets/web-BTWVs_qn.js"></script></head></html>`;
/** El documento vivo: solo lo que mira `buildIdOfPage`. */
const live = (html: string) => ({
  querySelector: (sel: string) => {
    const name = /meta\[name="([^"]+)"\]/.exec(sel)?.[1];
    const content = name ? new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`).exec(html)?.[1] : undefined;
    return content === undefined ? null : ({ getAttribute: (a: string) => (a === "content" ? content : null) } as unknown as Element);
  },
});

test("el mismo build da el mismo id, sin importar el orden; cualquier archivo distinto da otro", () => {
  const id = webBuildId(files);
  assert.match(id, /^[0-9a-f]{20}$/);
  assert.equal(webBuildId([...files].reverse()), id, "reconstruir el mismo commit no es un despliegue");
  assert.notEqual(webBuildId([...files.slice(0, 1), { fileName: "assets/main-1traJeyA.css", content: "body{color:red}" }, files[2]]), id, "un cambio de estilos sí");
  assert.notEqual(webBuildId(files.slice(0, 2)), id);
});

test("la pestaña y el HTML servido del mismo build no ofrecen recargar, aunque la app haya agregado hojas de estilo", () => {
  const id = webBuildId(files);
  const served = page(id);
  const running = page(id, '<link rel="stylesheet" href="/assets/main-1traJeyA.css"><link rel="stylesheet" href="/assets/chat-X.css">');
  assert.equal(offersBuild(buildIdOfPage(live(running)), buildIdOfHtml(served), null), false);
});

test("un despliegue de verdad se ofrece una vez; «Para después» lo calla hasta el siguiente", () => {
  const own = webBuildId(files);
  const next = webBuildId([...files, { fileName: "assets/new-A.js", content: "1" }]);
  const deployed = buildIdOfHtml(page(next));
  assert.equal(offersBuild(own, deployed, null), true);
  assert.equal(offersBuild(own, deployed, next), false);
  const third = webBuildId([...files, { fileName: "assets/new-B.js", content: "2" }]);
  assert.equal(offersBuild(own, buildIdOfHtml(page(third)), next), true);
});

test("sin id de un lado no se ofrece nada: una página de inicio de sesión, un build viejo o un id mal formado", () => {
  const own = webBuildId(files);
  assert.equal(buildIdOfHtml("<!doctype html><html><head><title>Sign in</title></head></html>"), null);
  assert.equal(buildIdOfHtml(page("not-a-build")), null);
  assert.equal(offersBuild(own, null, null), false);
  assert.equal(offersBuild(null, own, null), false, "una pestaña sin id (build anterior a este cambio) no compara");
});
