#!/usr/bin/env node
/**
 * El nombre anterior del producto no vuelve a crecer: cuenta el literal (sin distinguir mayúsculas) en cada
 * archivo del árbol, menos `EXCLUDED`. El baseline es por archivo y solo baja; el módulo de compatibilidad
 * (`packages/ui/src/lib/legacyCompat.ts`) es el único lugar donde vive a propósito.
 *
 *   node scripts/guards/no-terminus-literal.mjs            guarda
 *   node scripts/guards/no-terminus-literal.mjs --update   baja el trinquete (rechaza si el total sube)
 *   node scripts/guards/no-terminus-literal.mjs --list     cuenta por archivo, de mayor a menor
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ROOT, SKIPPED_EXIT_CODE, isMain, locateGit } from "../git.mjs";

const REPO = resolve(ROOT, "..", "..");
const BASELINE = join(import.meta.dirname, "no-terminus-literal-baseline.json");
/** Una ruta relativa al repositorio con `/`, como las devuelve `git ls-files` también en Windows. */
export const repoPath = (from, to, rel = relative) => rel(from, to).replaceAll("\\", "/");
const SELF = repoPath(REPO, import.meta.filename);

/** Lo que no cuenta, con su razón. */
export const EXCLUDED = new Map([
  ["packages/ui/src/lib/legacyCompat.ts", "el único lugar donde el nombre anterior vive a propósito"],
  [SELF, "este guarda"],
  [repoPath(REPO, BASELINE), "su baseline"],
  ["apps/desktop/tests/unit/no-terminus-literal.test.mjs", "su prueba"],
  ["pnpm-lock.yaml", "lo genera pnpm"],
  ["apps/mobile/package-lock.json", "lo genera npm"],
  ["scripts/verify-parity/package-lock.json", "lo genera npm"],
]);

const LITERAL = /terminus/gi;

/** Cuántas veces aparece el literal en un texto. */
export const countLiteral = (text) => text.match(LITERAL)?.length ?? 0;

/** Sin metadata de git el guarda no corre: `main` sale con `SKIPPED_EXIT_CODE`, como `reviewable.mjs`. */
class GitMissing extends Error {}

/** Los archivos del árbol: versionados y nuevos sin ignorar (así cuenta lo que todavía no tiene commit). */
function trackedFiles() {
  const git = locateGit();
  if (!git.ok) throw new GitMissing(git.motivo);
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: REPO,
    maxBuffer: 64 * 1024 * 1024,
    // `git.entorno` trae `GIT_OPTIONAL_LOCKS=0`: contar no toma el candado del índice de otra tarea.
    env: { ...process.env, ...git.entorno },
  });
  return [...new Set(out.toString("utf8").split("\0").filter(Boolean))].sort();
}

/** Ruta → cuenta, solo de los archivos con al menos una aparición. Un binario (con NUL) no se lee como texto. */
export function countTree(files = trackedFiles(), read = (path) => readFileSync(join(REPO, path)), exists = (path) => existsSync(join(REPO, path))) {
  const counts = {};
  for (const path of files) {
    // Un archivo borrado sin commit sigue en el índice: no existe y no cuenta.
    if (EXCLUDED.has(path) || !exists(path)) continue;
    const bytes = read(path);
    if (bytes.includes(0)) continue;
    const n = countLiteral(bytes.toString("utf8"));
    if (n > 0) counts[path] = n;
  }
  return counts;
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** Los archivos que subieron frente al baseline (los nuevos cuentan desde 0). */
export function regressions(counts, baseline) {
  return Object.entries(counts)
    .filter(([path, n]) => n > (baseline[path] ?? 0))
    .map(([path, n]) => ({ path, now: n, before: baseline[path] ?? 0 }));
}

function readBaseline() {
  return existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : null;
}

function writeBaseline(counts) {
  const files = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(BASELINE, `${JSON.stringify({ total: total(files), files }, null, 2)}\n`);
}

function main(args) {
  let counts;
  try {
    counts = countTree();
  } catch (error) {
    if (!(error instanceof GitMissing)) throw error;
    console.error(`No hay metadata de git alcanzable desde este árbol.\n${error.message}\nEste guarda NO corrió: no es un verde.`);
    return SKIPPED_EXIT_CODE;
  }
  if (args.includes("--list")) {
    for (const [path, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(5)}  ${path}`);
    console.log(`total ${total(counts)} en ${Object.keys(counts).length} archivos`);
    return 0;
  }
  const base = readBaseline();
  if (args.includes("--update")) {
    // Lo que entra al baseline subiendo se dice siempre, aunque el total baje: un movimiento entre archivos queda a la vista.
    const up = base ? regressions(counts, base.files) : [];
    for (const r of up) console.log(`  ${r.before === 0 ? "nuevo " : "subió "} ${r.path}: ${r.before} → ${r.now}`);
    if (base && total(counts) > base.total) {
      console.error(`no-terminus-literal: el total subió (${total(counts)} > ${base.total}); el trinquete solo baja.`);
      return 1;
    }
    writeBaseline(counts);
    console.log(`no-terminus-literal: baseline en ${total(counts)} (${Object.keys(counts).length} archivos).`);
    return 0;
  }
  if (!base) {
    console.error(`Falta ${repoPath(REPO, BASELINE)}. Créalo con: node scripts/guards/no-terminus-literal.mjs --update`);
    return 1;
  }
  const up = regressions(counts, base.files);
  if (up.length) {
    for (const r of up) console.error(`${r.path}: ${r.now} (baseline ${r.before}) — subió ${r.now - r.before}`);
    console.error(
      "\nEl nombre anterior no se escribe en archivos nuevos ni crece en los viejos. Usa `danil`, o lee el anterior" +
        " desde packages/ui/src/lib/legacyCompat.ts. Si solo moviste texto de un archivo a otro sin subir el total," +
        " baja el baseline con --update.",
    );
    return 1;
  }
  const now = total(counts);
  console.log(`no-terminus-literal: ${now} (baseline ${base.total})${now < base.total ? " — bajó: fija el trinquete con --update" : ""}`);
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
