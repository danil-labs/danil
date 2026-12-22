/**
 * Carga y valida la lista de deuda conocida (`PENDING_REPAIR`) de `verify.mjs`.
 * La lista solo baja respecto a la rama base; un paso listado que pasa falla el gate.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { locateGit } from "./git.mjs";

export const PENDING_REPAIR_REL = "apps/desktop/scripts/verify-pending-repair.json";
const SECTIONS = ["deuda_conocida", "en_revision"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const singleLine = (value) => typeof value === "string" && value.trim().length > 0 && !/[\r\n]/.test(value);

/** Valida el JSON de deuda conocida y devuelve el mapa por nombre de paso. */
export function parsePendingRepair(raw, knownStepNames = null) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return { map: new Map(), entries: [], errors: [`Invalid JSON in ${PENDING_REPAIR_REL}: ${error.message}`] };
  }
  const errors = [];
  const map = new Map();
  const entries = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { map, entries, errors: [`${PENDING_REPAIR_REL} must be a JSON object with ${SECTIONS.join(" and ")}.`] };
  }
  for (const key of Object.keys(data)) {
    if (!SECTIONS.includes(key)) errors.push(`Unknown section "${key}" in ${PENDING_REPAIR_REL}.`);
  }
  for (const section of SECTIONS) {
    const list = data[section];
    if (!Array.isArray(list)) {
      errors.push(`Section "${section}" in ${PENDING_REPAIR_REL} must be an array.`);
      continue;
    }
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const at = `${section}[${i}]`;
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        errors.push(`${at} must be an object.`);
        continue;
      }
      if (!singleLine(item.step)) errors.push(`${at}.step must be a non-empty single-line string.`);
      if (!singleLine(item.cause)) errors.push(`${at}.cause must be a non-empty single-line string.`);
      if (typeof item.date !== "string" || !DATE_RE.test(item.date)) errors.push(`${at}.date must be YYYY-MM-DD.`);
      if (singleLine(item.step)) {
        if (map.has(item.step)) errors.push(`Duplicate step "${item.step}" in ${PENDING_REPAIR_REL}.`);
        if (knownStepNames && !knownStepNames.has(item.step)) errors.push(`Unknown step "${item.step}" in ${PENDING_REPAIR_REL}.`);
        const entry = { section, step: item.step, cause: item.cause, date: item.date, ...(item.group ? { group: item.group } : {}) };
        map.set(item.step, entry);
        entries.push(entry);
      }
    }
  }
  return { map, entries, errors };
}

export function loadPendingRepair(root, knownStepNames = null) {
  const filePath = join(root, "scripts/verify-pending-repair.json");
  const raw = readFileSync(filePath, "utf8");
  return parsePendingRepair(raw, knownStepNames);
}

/** Exige que la lista no crezca ni agregue pasos nuevos respecto a la rama base. */
export function comparePendingRepairAgainstBase(headMap, baseMap) {
  const added = [...headMap.keys()].filter((step) => !baseMap.has(step));
  const removed = [...baseMap.keys()].filter((step) => !headMap.has(step));
  const errors = [];
  if (added.length > 0) {
    errors.push(`PENDING_REPAIR grew vs base (${headMap.size} vs ${baseMap.size}): new entries are forbidden — ${added.join("; ")}`);
  } else if (headMap.size > baseMap.size) {
    errors.push(`PENDING_REPAIR count grew vs base (${headMap.size} > ${baseMap.size}).`);
  }
  return { ok: errors.length === 0, errors, added, removed, baseCount: baseMap.size, headCount: headMap.size };
}

/** Lee `verify-pending-repair.json` de la rama base con git sin exigir checkout extra. */
export function readBasePendingRepair(root, baseRef) {
  const located = locateGit(root);
  if (!located.ok) return { status: "unavailable", ref: baseRef };
  const git = (args, cwd) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...located.entorno } });
  let top;
  try {
    top = git(["rev-parse", "--show-toplevel"], root).trim();
  } catch {
    return { status: "unavailable", ref: baseRef };
  }
  try {
    git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], top);
  } catch {
    return { status: "missing_ref", ref: baseRef };
  }
  try {
    git(["cat-file", "-e", `${baseRef}:${PENDING_REPAIR_REL}`], top);
  } catch {
    return { status: "absent_in_base", ref: baseRef };
  }
  const raw = git(["show", `${baseRef}:${PENDING_REPAIR_REL}`], top);
  return { status: "ok", ref: baseRef, raw };
}

/** Clasifica los resultados reales: falla no listada o paso listado que ya pasa ponen rojo. */
export function evaluateRunOutcomes(outcomes, pendingMap) {
  const unexpectedFailures = [];
  const knownFailures = [];
  const stalePending = [];
  for (const outcome of outcomes) {
    const entry = pendingMap.get(outcome.name);
    if (outcome.status === "failed") {
      if (entry) knownFailures.push({ ...outcome, entry });
      else unexpectedFailures.push(outcome);
    } else if (outcome.status === "ok" && entry) {
      stalePending.push({ ...outcome, entry });
    }
  }
  return {
    unexpectedFailures,
    knownFailures,
    stalePending,
    ok: unexpectedFailures.length === 0 && stalePending.length === 0,
  };
}
