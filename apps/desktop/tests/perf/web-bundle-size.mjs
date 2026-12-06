#!/usr/bin/env node
/**
 * Cuánto descarga la web (`pnpm web:build`) antes de pintar, medido con gzip
 * sobre el manifiesto de Vite (`dist-web/<base>/.vite/manifest.json`):
 *
 * - **pre-login**: la entrada (`web.html` → `bootstrap`), `web/main` y
 *   `window-session`, con sus imports estáticos y su CSS. Es lo que baja quien
 *   todavía no entró.
 * - **app**: `app/main` con sus imports estáticos y su CSS, lo que `window-session`
 *   importa en paralelo con la comprobación de sesión y se monta tras ella.
 * - **inicial**: la unión de las dos.
 *
 *   node tests/perf/web-bundle-size.mjs                 guarda: compara con web-bundle-size-baseline.json
 *   node tests/perf/web-bundle-size.mjs --update        baja el techo a lo que pesa hoy
 *   node tests/perf/web-bundle-size.mjs --dist <dir>    mide otro build (p. ej. una línea base guardada)
 *   node tests/perf/web-bundle-size.mjs --lang en       mide con otra lengua activa (por omisión `es`)
 *
 * Las frases entran por lengua (`ui/src/locales/catalogs.ts`): cada módulo de frases de una
 * clausura espera con `await` el trozo `locale-<lengua>…` que importa, así que esos trozos
 * cuentan en la carga de su clausura (los de la lengua activa, más `es` si la activa es parcial).
 *
 * Falla si un trozo o una hoja de la cadena del arranque (`web/main`, `window-session`, `app/main`
 * y sus imports estáticos) no se pide desde `index.html` (`bootPreload` en vite.config.ts): el
 * navegador lo descubriría una vuelta de red después.
 *
 * Además falla si un `import()` quedó anulado: un trozo que pide perezoso algo
 * que ya trae su propia clausura estática. Vite lo avisa como «dynamic import
 * will not move module into another chunk» y el build web lo rechaza; aquí se
 * comprueba sobre el resultado. El techo va en KiB enteros y solo baja, con el
 * mismo margen que `bundle-size.mjs`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const root = join(import.meta.dirname, "../..");
const distArg = process.argv.indexOf("--dist");
const dist = distArg > 0 ? process.argv[distArg + 1] : join(root, "dist-web");
const BASELINE = join(import.meta.dirname, "web-bundle-size-baseline.json");
const ADJUST = process.argv.includes("--update");
const MARGIN_KIB = 2;
const langArg = process.argv.indexOf("--lang");
const LANG = langArg > 0 ? process.argv[langArg + 1] : "es";
const LANGS = LANG === "es" || LANG === "en" ? [LANG] : [LANG, "es"];

function findManifest(dir, depth = 0) {
  if (!existsSync(dir) || depth > 3) return null;
  const direct = join(dir, ".vite", "manifest.json");
  if (existsSync(direct)) return dir;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "assets") continue;
    const found = findManifest(join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}

const out = findManifest(dist);
if (!out) {
  console.error(`No hay manifiesto en ${dist}. Corre \`pnpm web:build\` antes que este guarda.`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(out, ".vite", "manifest.json"), "utf8"));
const html = readFileSync(join(out, "index.html"), "utf8");

const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry);
if (!entryKey) {
  console.error("El manifiesto no tiene entrada.");
  process.exit(1);
}
const named = (keys, name) => (keys ?? []).find((key) => manifest[key]?.name === name);
const webMainKey = named(manifest[entryKey].dynamicImports, "main");
const sessionKey = webMainKey && named(manifest[webMainKey].dynamicImports, "window-session");
const appKey = sessionKey && (manifest[sessionKey].dynamicImports ?? []).find((key) => manifest[key]?.name === "main");
for (const [what, key] of [["web/main", webMainKey], ["window-session", sessionKey], ["app/main", appKey]]) {
  if (!key) {
    console.error(`No se encontró el trozo de ${what} en el manifiesto.`);
    process.exit(1);
  }
}

// La lengua del arranque se pide desde el `<head>` (`localePreload` en vite.config.ts): sin eso el
// navegador descubre su trozo al evaluar `catalogs.ts`, una vuelta de red tarde.
for (const name of LANGS.flatMap((lang) => [`locale-${lang}`, `locale-app-${lang}`])) {
  const key = Object.keys(manifest).find((k) => manifest[k].name === name);
  if (!key || !html.includes(manifest[key].file)) {
    console.error(`index.html no precarga el trozo de frases ${name}.`);
    process.exit(1);
  }
}

// Lo que `index.html` pide antes de evaluar nada: los `<link rel="modulepreload">` / `preload as=style`
// y la lista del script `data-boot-preload` (la ruta de escritorio).
const preloaded = new Set([
  ...[...html.matchAll(/<link\b[^>]*\brel="(?:modulepreload|preload)"[^>]*\bhref="[^"]*?(assets\/[^"?]+)"/g)].map((m) => m[1]),
  ...[...(/<script data-boot-preload>[^<]*?var f=(\[[^\]]*\])/.exec(html)?.[1] ?? "[]").matchAll(/assets\/[^"]+/g)].map((m) => m[0]),
]);
const bootPath = new Set();
for (const key of [webMainKey, sessionKey, appKey]) {
  const stack = [key];
  const seen = new Set();
  while (stack.length) {
    const k = stack.pop();
    if (seen.has(k) || !manifest[k]) continue;
    seen.add(k);
    if (k !== entryKey) bootPath.add(manifest[k].file);
    for (const css of manifest[k].css ?? []) bootPath.add(css);
    stack.push(...(manifest[k].imports ?? []));
  }
}
const late = [...bootPath].filter((file) => !preloaded.has(file));
if (late.length) {
  console.error(`index.html no precarga ${late.length} archivo(s) de la cadena del arranque (bootPreload en vite.config.ts):\n  ${late.join("\n  ")}`);
  process.exit(1);
}
console.log(`cadena del arranque: ${bootPath.size} archivos, todos precargados desde index.html`);

// La puerta de sesión espera `locale-<lengua>`; la app, además, `locale-app-<lengua>` (`loadAppPhrases`).
const bootLocale = (key) => LANGS.some((lang) => manifest[key]?.name === `locale-${lang}`);
const appLocale = (key) => bootLocale(key) || LANGS.some((lang) => manifest[key]?.name === `locale-app-${lang}`);
/**
 * Static closure of a chunk: itself, its static imports, and every CSS they carry. With `locales` (a
 * filter), also the active language's phrase chunks it awaits: the gate's, or the gate's and the app's.
 */
function closure(keys, locales = null) {
  const files = new Set();
  const seen = new Set();
  const stack = [...keys];
  while (stack.length) {
    const key = stack.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) continue;
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    stack.push(...(chunk.imports ?? []));
    if (locales) stack.push(...(chunk.dynamicImports ?? []).filter(locales));
  }
  return { files, keys: seen };
}

const cache = new Map();
function size(file) {
  if (!cache.has(file)) {
    const bytes = readFileSync(join(out, file));
    cache.set(file, { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length });
  }
  return cache.get(file);
}
function weigh(files) {
  let raw = 0;
  let gzip = 0;
  for (const file of files) {
    const s = size(file);
    raw += s.raw;
    gzip += s.gzip;
  }
  return { count: files.size, raw, gzip };
}

const preLogin = closure([entryKey, webMainKey, sessionKey], bootLocale);
const app = closure([appKey], appLocale);
const initial = new Set([...preLogin.files, ...app.files]);
const kib = (n) => Math.ceil(n / 1024);
const report = (label, w) => console.log(`${label.padEnd(12)} ${String(w.count).padStart(3)} archivos · ${String(kib(w.raw)).padStart(5)} KiB sin comprimir · ${String(kib(w.gzip)).padStart(4)} KiB gzip`);
report("pre-login", weigh(preLogin.files));
report("app/main", weigh(app.files));
report("inicial", weigh(initial));
for (const [label, key] of [["main", appKey], ["window-session", sessionKey]]) {
  const s = size(manifest[key].file);
  console.log(`  ${label.padEnd(16)} ${manifest[key].file} · ${kib(s.raw)} KiB · gzip ${kib(s.gzip)} KiB`);
}
for (const file of [...initial].sort()) {
  if (/\/(phrases|locale-[^/]+)-[^/-]+\.js$/.test(file) || /\/phrases-[^/]+\.js$/.test(file) || /\/locale-app-/.test(file)) {
    const s = size(file);
    const label = /\/(phrases|locale-app-[a-z]+|locale-[a-z]+)-/.exec(file)?.[1] ?? "phrases";
    console.log(`  ${label.padEnd(16)} ${file} · ${kib(s.raw)} KiB · gzip ${kib(s.gzip)} KiB`);
  }
}
console.log(`  (lengua activa: ${LANGS.join(" + ")})`);

// The build lists every module whose `import()` shares a chunk with its importer (vite.config.ts,
// the same rule as Vite's «dynamic import will not move module into another chunk»): those fail.
const nullified = [];
const mixedReport = join(out, ".vite", "mixed-imports.json");
if (existsSync(mixedReport)) {
  for (const m of JSON.parse(readFileSync(mixedReport, "utf8"))) nullified.push(`${m.module} (perezoso desde ${m.dynamicImporters.join(", ")}; estático desde ${m.importers.join(", ")})`);
} else if (distArg < 0) {
  nullified.push(".vite/mixed-imports.json no existe: el build web no corrió la comprobación de imports");
}
// A lazy chunk asking for a chunk its own static closure already brings is only reported: the
// module is already loaded, so it costs nothing, but the `import()` does not split anything either.
const redundant = [];
for (const [key, chunk] of Object.entries(manifest)) {
  if (!chunk.dynamicImports?.length) continue;
  const own = closure([key]).keys;
  for (const target of chunk.dynamicImports) if (own.has(target)) redundant.push(`${chunk.file} → import(${manifest[target]?.file ?? target})`);
}
if (redundant.length) console.log(`(aviso) ${new Set(redundant).size} import() hacia un trozo que su propia clausura ya trae:\n  ${[...new Set(redundant)].join("\n  ")}`);

const counters = {
  preLoginGzipKiB: kib(weigh(preLogin.files).gzip),
  appGzipKiB: kib(weigh(app.files).gzip),
  initialGzipKiB: kib(weigh(initial).gzip),
};
console.log(`gzip ${JSON.stringify(counters)}`);
if (distArg > 0) process.exit(nullified.length ? 1 : 0);

if (nullified.length) {
  console.error(`${nullified.length} import() anulado(s) por un import estático de la misma clausura:`);
  for (const line of nullified) console.error(`  ${line}`);
  process.exit(1);
}
const ceiling = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : null;
if (ADJUST || !ceiling) {
  const lowered = ceiling ? Object.fromEntries(Object.entries(counters).map(([k, v]) => [k, Math.min(v, ceiling[k] ?? v)])) : counters;
  writeFileSync(BASELINE, `${JSON.stringify(lowered, null, 2)}\n`);
  console.log(`techo: ${JSON.stringify(lowered)}`);
  process.exit(0);
}
const over = Object.entries(ceiling).filter(([k, v]) => counters[k] > v + MARGIN_KIB);
if (over.length > 0) {
  console.error(`La carga web pesa más que el techo de web-bundle-size-baseline.json (+${MARGIN_KIB} KiB de margen):`);
  for (const [k, v] of over) console.error(`  ${k}: ${counters[k]} > ${v}`);
  process.exit(1);
}
const room = Object.entries(ceiling).filter(([k, v]) => counters[k] < v);
if (room.length > 0) console.log(`Bajó: ${room.map(([k, v]) => `${k} ${v} → ${counters[k]}`).join(", ")}. Fíjalo con --update.`);
process.exit(0);
