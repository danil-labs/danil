import assert from "node:assert/strict";
import test from "node:test";
import { baseName, bytesOf, bytesOfDataUrl, imageFileName, listDir, parentOf } from "../src/lib/files.ts";

const paths = ["README.md", "src/main.ts", "src/ui/App.tsx", "src/ui/b.tsx", "docs/guia.md", "node_modules/x/index.js"];
const folders = [{ path: "empty", repo: false }, { path: "node_modules", repo: false, ignored: true }];

test("la raíz junta carpetas y archivos, sin las ignoradas, y con las carpetas vacías", () => {
  assert.deepEqual(listDir(paths, folders, ""), { dirs: ["docs", "empty", "src"], files: ["README.md"] });
});

test("una subcarpeta enseña solo lo suyo", () => {
  assert.deepEqual(listDir(paths, folders, "src"), { dirs: ["ui"], files: ["main.ts"] });
  assert.deepEqual(listDir(paths, folders, "src/ui"), { dirs: [], files: ["App.tsx", "b.tsx"] });
});

test("un prefijo parecido no cuenta como carpeta", () => {
  assert.deepEqual(listDir(["srcs/a.ts", "src/b.ts"], [], "src"), { dirs: [], files: ["b.ts"] });
});

test("nombres de ruta", () => {
  assert.equal(baseName("a/b/c.ts"), "c.ts");
  assert.equal(baseName("c.ts"), "c.ts");
  assert.equal(parentOf("a/b"), "a");
  assert.equal(parentOf("a"), "");
});

test("bytesOf da los bytes de lo que llegó entero y nada si vino truncado o sin cuerpo", () => {
  const png = bytesOf({ kind: "image", data_url: "data:image/png;base64,iVBORw==", truncated: false });
  assert.equal(png?.mime, "image/png");
  assert.deepEqual([...png!.bytes], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(bytesOf({ kind: "pdf", pdf: "JVBERg==", truncated: false })?.mime, "application/pdf");
  assert.equal(new TextDecoder().decode(bytesOf({ kind: "text", text: "hola", truncated: false })!.bytes), "hola");
  assert.equal(bytesOf({ kind: "text", text: "hola", truncated: true }), null);
  assert.equal(bytesOf({ kind: "binary", truncated: false }), null);
});

test("bytesOfDataUrl lee base64, parámetros y texto plano", () => {
  assert.equal(bytesOfDataUrl("data:text/plain;charset=utf-8;base64,aG9sYQ==")?.mime, "text/plain");
  assert.equal(new TextDecoder().decode(bytesOfDataUrl("data:text/plain,hola%20mundo")!.bytes), "hola mundo");
  assert.equal(bytesOfDataUrl("https://x/y.png"), null);
});

test("imageFileName pone la extensión del tipo y limpia el nombre", () => {
  assert.equal(imageFileName("Mi gráfica", "image/jpeg", "Imagen"), "Mi gráfica.jpg");
  assert.equal(imageFileName(undefined, "image/svg+xml", "Image"), "Image.svg");
  assert.equal(imageFileName("a/b:c.png", "image/png", "Image"), "a b c.png");
});
