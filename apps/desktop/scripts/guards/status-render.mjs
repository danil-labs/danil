#!/usr/bin/env node
/**
 * Gate G3: impide que vuelvan a aparecer traductores o pintores de errores
 * paralelos fuera de `StatusNote` y `packages/ui/src/lib/status/`.
 *
 * Recorre `packages/` y `apps/mobile/src/`:
 * - Cero tolerancia (sin cuota):
 *   1. `t("chat.failure.prefix")` / `w("chat.failure.prefix")` fuera de `StatusNote`.
 *   2. `common.failure.detail` / `settings.update.detail` fuera de `StatusNote`.
 * - Ratchet decreciente (`status-render-baseline.json`; la cuota solo baja):
 *   3. `text-error-strong` junto con `role="alert"` en el mismo componente fuera de `StatusNote` / `Toast`.
 *   4. Listas literales `new Set([... "machine_..." ...])` de estados de máquina fuera del catálogo.
 *   5. `lazy(` de Solid sin `retryableLazy`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "../../../..");
const BASELINE_PATH = join(HERE, "status-render-baseline.json");

const SCAN_DIRS = ["packages", "apps/mobile/src"];

const STATUS_NOTE_FILES = new Set([
  "packages/ui/src/StatusNote.tsx",
  "apps/mobile/src/ui/StatusNote.tsx",
]);

const ALLOWED_ALERT_FILES = new Set([
  ...STATUS_NOTE_FILES,
  "packages/ui/src/Toast.tsx",
]);

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs)$/;

const MACHINE_STATUS_SET =
  /new\s+Set\s*\(\s*\[[^\]]*["'](?:machine_off|machine_stopped|machine_starting|machine_suspended|machine_unreachable|machine_lost|machine_timeout|machine_asleep|machine_outdated|machine_busy)["']/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "test" || entry.name === "tests") {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (CODE_EXT.test(entry.name) && !entry.name.includes(".test.")) out.push(full);
  }
  return out;
}

const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");

export function checkSource(relPath, rawSource) {
  const source = stripComments(rawSource);
  const hardViolations = [];
  let redAlertCount = 0;
  let machineSetCount = 0;
  let rawLazyCount = 0;

  const isStatusCatalog = relPath.startsWith("packages/ui/src/lib/status/");
  const isWords = relPath === "packages/ui/src/words.ts" || relPath === "packages/ui/src/words-en.ts";

  if (!STATUS_NOTE_FILES.has(relPath) && !isWords) {
    if (/\b[tw]\(\s*["']chat\.failure\.prefix["']/.test(source)) {
      hardViolations.push(`${relPath}: usa chat.failure.prefix fuera de StatusNote`);
    }
    if (/["'](?:common\.failure\.detail|settings\.update\.detail)["']/.test(source)) {
      hardViolations.push(`${relPath}: usa clave de detalle para reportar fuera de StatusNote`);
    }
  }

  if (relPath.endsWith(".tsx") && !ALLOWED_ALERT_FILES.has(relPath)) {
    if (source.includes("text-error-strong") && /role\s*=\s*["']alert["']/.test(source)) {
      redAlertCount = 1;
    }
  }

  if (!isStatusCatalog) {
    const sets = source.match(MACHINE_STATUS_SET);
    if (sets) machineSetCount = sets.length;
  }

  if (relPath.startsWith("packages/") && /from\s+["']solid-js["']/.test(source)) {
    const matches = source.match(/(?<![\w.])lazy\s*\(/g);
    if (matches) rawLazyCount = matches.length;
  }

  return { hardViolations, redAlertCount, machineSetCount, rawLazyCount };
}

export function scanWorkspace(root = REPO_ROOT) {
  const hardViolations = [];
  const redAlert = {};
  const machineSet = {};
  const rawLazy = {};

  for (const relDir of SCAN_DIRS) {
    const absDir = join(root, relDir);
    for (const file of walk(absDir)) {
      const relPath = relative(root, file).replace(/\\/g, "/");
      const result = checkSource(relPath, readFileSync(file, "utf8"));
      hardViolations.push(...result.hardViolations);
      if (result.redAlertCount > 0) redAlert[relPath] = result.redAlertCount;
      if (result.machineSetCount > 0) machineSet[relPath] = result.machineSetCount;
      if (result.rawLazyCount > 0) rawLazy[relPath] = result.rawLazyCount;
    }
  }

  const sortMap = (m) => Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)));
  return {
    hardViolations,
    redAlert: sortMap(redAlert),
    machineSet: sortMap(machineSet),
    rawLazy: sortMap(rawLazy),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scanned = scanWorkspace();

  if (process.argv.includes("--init-baseline")) {
    writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(
        {
          redAlert: scanned.redAlert,
          machineSet: scanned.machineSet,
          rawLazy: scanned.rawLazy,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`Baseline escrita en ${BASELINE_PATH}.`);
    process.exit(0);
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  const violations = [...scanned.hardViolations];

  const checkRatchet = (current, allowedMap, label) => {
    for (const [file, count] of Object.entries(current)) {
      const allowed = allowedMap?.[file] ?? 0;
      if (count > allowed) {
        violations.push(`${file}: ${count} ${label} (cuota: ${allowed})`);
      }
    }
  };

  checkRatchet(scanned.redAlert, baseline.redAlert, "componentes con text-error-strong + role=\"alert\" fuera de StatusNote");
  checkRatchet(scanned.machineSet, baseline.machineSet, "listas literales de códigos machine_* fuera del catálogo");
  checkRatchet(scanned.rawLazy, baseline.rawLazy, "usos de lazy() de Solid sin retryableLazy");

  if (violations.length) {
    console.error("Guarda G3 (status-render) falló:");
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }

  const sum = (obj) => Object.values(obj).reduce((a, b) => a + b, 0);
  console.log(
    `Guarda G3 (status-render) ok: 0 regresiones (cuotas heredadas: alert=${sum(scanned.redAlert)}, sets=${sum(scanned.machineSet)}, lazy=${sum(scanned.rawLazy)}).`,
  );
}
