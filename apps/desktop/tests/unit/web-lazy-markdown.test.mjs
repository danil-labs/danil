import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { dist } from "../helpers/jsdom-app.mjs";

test("el renderizador de Markdown y micromark se separan en chunks diferidos fuera del bundle principal", () => {
  const assetsDir = join(dist, "assets");
  const files = readdirSync(assetsDir);
  const mdChunk = files.find((name) => /^markdown-render-.*\.js$/.test(name));
  assert.ok(mdChunk, "markdown-render debe emitirse en su propio chunk diferido");
  const indexHtml = readFileSync(join(dist, "index.html"), "utf8");
  const entry = /<script\b[^>]*\bsrc="\/assets\/([^"?]+\.js)"/.exec(indexHtml)?.[1];
  assert.ok(entry, "debe existir el script principal en dist/index.html");
  const entryJs = readFileSync(join(assetsDir, entry), "utf8");
  for (const token of ["gfmTable", "micromark", "mdast", "SolidMarkdown", "rehype", "remarkGfm", "decodeNamedCharacterReference"]) {
    assert.equal(entryJs.includes(token), false, `el bundle principal no debe incluir ${token}`);
  }
});
