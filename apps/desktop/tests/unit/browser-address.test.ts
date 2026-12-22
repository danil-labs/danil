import { linksInText } from "../../../../packages/ui/src/lib/chat/links.ts";
import assert from "node:assert/strict";
import test from "node:test";

const { resolveAddress, searchUrl } = await import("../../../../packages/ui/src/lib/browserAddress.ts");

test("vacía abre danil.ai", () => {
  assert.equal(resolveAddress(""), "https://danil.ai");
  assert.equal(resolveAddress("   "), "https://danil.ai");
});

test("con esquema se abre tal cual", () => {
  assert.equal(resolveAddress("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(resolveAddress("http://intranet"), "http://intranet");
  assert.equal(resolveAddress("file:///tmp/x.html"), "file:///tmp/x.html");
  assert.equal(resolveAddress("  chrome://version "), "chrome://version");
});

test("localhost e IP van por http, con puerto y ruta opcionales", () => {
  assert.equal(resolveAddress("localhost"), "http://localhost");
  assert.equal(resolveAddress("localhost:5173"), "http://localhost:5173");
  assert.equal(resolveAddress("localhost:3000/api?x=1"), "http://localhost:3000/api?x=1");
  assert.equal(resolveAddress("127.0.0.1:8080/x"), "http://127.0.0.1:8080/x");
  assert.equal(resolveAddress("192.168.1.10"), "http://192.168.1.10");
});

test("nombre.dominio sin espacios va por https", () => {
  assert.equal(resolveAddress("danil.ai"), "https://danil.ai");
  assert.equal(resolveAddress("docs.example.com/guia#uno"), "https://docs.example.com/guia#uno");
  assert.equal(resolveAddress("example.mx:8443/x"), "https://example.mx:8443/x");
});

test("lo demás se busca en Google por omisión", () => {
  assert.equal(resolveAddress("ballena en inglés"), "https://www.google.com/search?q=ballena%20en%20ingl%C3%A9s");
  assert.equal(resolveAddress("ballena"), "https://www.google.com/search?q=ballena");
  assert.equal(resolveAddress("archivo.x"), "https://www.google.com/search?q=archivo.x", "TLD de una letra no es dominio");
  assert.equal(resolveAddress("danil.ai precios"), "https://www.google.com/search?q=danil.ai%20precios", "con espacios es búsqueda");
  assert.equal(resolveAddress("2+2=?"), "https://www.google.com/search?q=2%2B2%3D%3F");
});

test("el buscador elegido cambia la búsqueda, no las direcciones", () => {
  assert.equal(resolveAddress("ballena", "duckduckgo"), "https://duckduckgo.com/?q=ballena");
  assert.equal(resolveAddress("ballena", "bing"), "https://www.bing.com/search?q=ballena");
  assert.equal(resolveAddress("danil.ai", "bing"), "https://danil.ai");
  assert.equal(searchUrl("otro" as never, "x"), "https://www.google.com/search?q=x", "un valor guardado desconocido cae en Google");
});

const { addressSuggestions } = await import("../../../../packages/ui/src/lib/taskLinks.ts");

test("las sugerencias juntan enlaces de la tarea, recientes y pestañas, sin repetir y filtradas por lo escrito", () => {
  const sources = {
    links: ["https://docs.example.com/guia", "danil://preview?port=4321&path=/reportes&label=Reportes", "https://docs.example.com/guia"],
    recent: [
      { kind: "preview" as const, port: 4321, path: "/reportes", title: "Reportes" },
      { kind: "file" as const, tree: "a", path: "src/app.ts" },
      { kind: "preview" as const, port: 5173, path: "/", title: "Vite" },
    ],
    tabs: [{ title: "Panel", url: "http://localhost:3000/" }],
  };
  assert.deepEqual(addressSuggestions("", sources).map((s) => [s.group, s.url]), [
    ["task", "http://localhost:4321/reportes"],
    ["task", "https://docs.example.com/guia"],
    ["recent", "http://localhost:5173/"],
    ["tabs", "http://localhost:3000/"],
  ]);
  assert.deepEqual(addressSuggestions("vite", sources).map((s) => s.label), ["Vite"]);
  assert.deepEqual(addressSuggestions("nada", sources), []);
});

const { isRealWebUrl, searchQueryOf } = await import("../../../../packages/ui/src/lib/browserAddress.ts");
const { taskLinks, linkText } = await import("../../../../packages/ui/src/lib/taskLinks.ts");

test("solo las direcciones reales cuentan como enlace", () => {
  for (const ok of ["https://danil.ai", "http://localhost:5173/app", "http://127.0.0.1:8088/voz/", "https://www.google.com/search?q=ballena"]) {
    assert.equal(isRealWebUrl(ok), true, ok);
  }
  for (const junk of ["http://localhost:PUERTO/…", "https://…", "http://…", "https://...", "http://ballena", "https://<host>/x", "https://{dominio}.com", "https://EJEMPLO.com"]) {
    assert.equal(isRealWebUrl(junk), false, junk);
  }
});

test("una búsqueda se lee como búsqueda, no como dirección", () => {
  assert.equal(searchQueryOf("https://www.google.com/search?q=ballena"), "ballena");
  assert.equal(searchQueryOf("https://duckduckgo.com/?q=ballena%20azul"), "ballena azul");
  assert.equal(searchQueryOf("https://www.bing.com/search?q=ballena"), "ballena");
  assert.equal(searchQueryOf("https://www.google.com/maps"), null);
  assert.equal(searchQueryOf("https://danil.ai/?q=x"), null);
});

test("«De esta tarea» descarta ejemplos y muestra la búsqueda", () => {
  const links = taskLinks(["http://localhost:PUERTO/…", "https://…", "http://…", "https://duckduckgo.com/?q=ballena", "https://danil.ai/precios"]);
  assert.deepEqual(links.map(({ target }) => linkText(target)), ["danil.ai/precios", "ballena"]);
  assert.equal(links[1].target.kind === "web" && links[1].target.query, "ballena");
});

test("los enlaces de un texto salen sin la puntuación final, también con una ristra larga", () => {
  assert.deepEqual(linksInText("Mira https://example.com/a, y https://example.com/b?x=1!!"), ["https://example.com/a", "https://example.com/b?x=1"]);
  const started = performance.now();
  assert.deepEqual(linksInText(`https://example.com/${"!".repeat(100_000)}a`).length, 1);
  assert.ok(performance.now() - started < 500, "una ristra de signos no bloquea la ventana");
});
