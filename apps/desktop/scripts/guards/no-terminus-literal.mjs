#!/usr/bin/env node
/**
 * Los nombres anteriores del producto (`terminus` y `seldon`) no vuelven a crecer:
 * cuenta ambos literales por separado (sin distinguir mayúsculas) en cada archivo del árbol,
 * menos `EXCLUDED`. El baseline es por archivo y por literal, y solo baja; ningún literal
 * puede subir aunque el otro baje. El módulo de compatibilidad (`packages/ui/src/lib/legacyCompat.ts`)
 * es el único lugar donde `terminus` vive a propósito.
 *
 *   node scripts/guards/no-terminus-literal.mjs            guarda (`terminus` y `seldon`)
 *   node scripts/guards/no-terminus-literal.mjs --update   baja el trinquete (rechaza si algún total sube)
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
const SELDON_LITERAL = /seldon/gi;

/** Cuántas veces aparece `terminus` en un texto. */
export const countLiteral = (text) => text.match(LITERAL)?.length ?? 0;

/** Cuántas veces aparece `seldon` en un texto. */
export const countSeldon = (text) => text.match(SELDON_LITERAL)?.length ?? 0;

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
export function countTree(
  files = trackedFiles(),
  read = (path) => readFileSync(join(REPO, path)),
  exists = (path) => existsSync(join(REPO, path)),
  counter = countLiteral,
) {
  const counts = {};
  for (const path of files) {
    // Un archivo borrado sin commit sigue en el índice: no existe y no cuenta.
    if (EXCLUDED.has(path) || !exists(path)) continue;
    const bytes = read(path);
    if (bytes.includes(0)) continue;
    const n = counter(bytes.toString("utf8"));
    if (n > 0) counts[path] = n;
  }
  return counts;
}

/** Ruta → cuenta de `seldon`, solo de los archivos con al menos una aparición. */
export const countSeldonTree = (
  files = trackedFiles(),
  read = (path) => readFileSync(join(REPO, path)),
  exists = (path) => existsSync(join(REPO, path)),
) => countTree(files, read, exists, countSeldon);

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

const sortFiles = (counts) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));

function writeBaseline(terminusCounts, seldonCounts) {
  const files = sortFiles(terminusCounts);
  const seldonFiles = sortFiles(seldonCounts);
  writeFileSync(
    BASELINE,
    `${JSON.stringify(
      {
        total: total(files),
        files,
        seldon: { total: total(seldonFiles), files: seldonFiles },
      },
      null,
      2,
    )}\n`,
  );
}

function printList(label, counts) {
  console.log(`=== ${label} ===`);
  for (const [path, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(5)}  ${path}`);
  console.log(`total ${label}: ${total(counts)} en ${Object.keys(counts).length} archivos`);
}

function main(args) {
  let files;
  try {
    files = trackedFiles();
  } catch (error) {
    if (!(error instanceof GitMissing)) throw error;
    console.error(`No hay metadata de git alcanzable desde este árbol.\n${error.message}\nEste guarda NO corrió: no es un verde.`);
    return SKIPPED_EXIT_CODE;
  }
  const counts = countTree(files);
  const seldonCounts = countSeldonTree(files);
  if (args.includes("--list")) {
    printList("terminus", counts);
    printList("seldon", seldonCounts);
    return 0;
  }
  const base = readBaseline();
  if (args.includes("--update")) {
    // Lo que entra al baseline subiendo se dice siempre, aunque el total baje: un movimiento entre archivos queda a la vista.
    for (const r of base ? regressions(counts, base.files) : []) {
      console.log(`  [terminus] ${r.before === 0 ? "nuevo " : "subió "} ${r.path}: ${r.before} → ${r.now}`);
    }
    for (const r of base?.seldon ? regressions(seldonCounts, base.seldon.files) : []) {
      console.log(`  [seldon]   ${r.before === 0 ? "nuevo " : "subió "} ${r.path}: ${r.before} → ${r.now}`);
    }
    if (base && total(counts) > base.total) {
      console.error(`no-terminus-literal: el total de terminus subió (${total(counts)} > ${base.total}); el trinquete solo baja.`);
      return 1;
    }
    if (base?.seldon && total(seldonCounts) > base.seldon.total) {
      console.error(`no-terminus-literal: el total de seldon subió (${total(seldonCounts)} > ${base.seldon.total}); el trinquete solo baja.`);
      return 1;
    }
    writeBaseline(counts, seldonCounts);
    console.log(
      `no-terminus-literal: baseline en terminus=${total(counts)} (${Object.keys(counts).length} archivos), seldon=${total(seldonCounts)} (${Object.keys(seldonCounts).length} archivos).`,
    );
    return 0;
  }
  if (!base || !base.seldon) {
    console.error(`Falta ${repoPath(REPO, BASELINE)} (o sección seldon). Créalo con: node scripts/guards/no-terminus-literal.mjs --update`);
    return 1;
  }
  const upTerminus = regressions(counts, base.files);
  const upSeldon = regressions(seldonCounts, base.seldon.files);
  if (upTerminus.length || upSeldon.length) {
    for (const r of upTerminus) console.error(`[terminus] ${r.path}: ${r.now} (baseline ${r.before}) — subió ${r.now - r.before}`);
    for (const r of upSeldon) console.error(`[seldon]   ${r.path}: ${r.now} (baseline ${r.before}) — subió ${r.now - r.before}`);
    console.error(
      "\nLos nombres anteriores (`terminus` y `seldon`) no se escriben en archivos nuevos ni crecen en los viejos." +
        " Usa `danil` / `danil-engine`, o lee compatibilidad desde packages/ui/src/lib/legacyCompat.ts." +
        " Si solo moviste texto de un archivo a otro sin subir el total, baja el baseline con --update.",
    );
    return 1;
  }
  const nowT = total(counts);
  const nowS = total(seldonCounts);
  const dropped = nowT < base.total || nowS < base.seldon.total;
  console.log(
    `no-terminus-literal: terminus=${nowT} (baseline ${base.total}), seldon=${nowS} (baseline ${base.seldon.total})${dropped ? " — bajó: fija el trinquete con --update" : ""}`,
  );
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
