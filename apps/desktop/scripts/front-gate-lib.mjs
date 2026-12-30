/**
 * Pure classification and step-selection helpers for the regression-only front gate.
 * No static allowlist: a PR fails only for steps that fail on HEAD while passing or
 * absent on the base branch, or for unexpected skips in CI.
 */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const PREREQUISITE_STAGES = new Set(["engine", "vite"]);

/**
 * Classifies HEAD verify outcomes against base-branch re-runs of the failing steps.
 * Fails closed if any build/engine prerequisite that passed on HEAD fails or is missing
 * while reconstructing the base worktree, so missing bundles on base can never mask a
 * regression in an `afterBuild`/`measured` step.
 *
 * @param {{ steps: Array<{ name: string, status: string, expectedSkip?: boolean, stage?: string }> }} headReport
 * @param {{ steps: Array<{ name: string, status: string, stage?: string }> } | null} baseReport
 */
export function classifyFrontGateDiff(headReport, baseReport = null) {
  const headSteps = Array.isArray(headReport?.steps) ? headReport.steps : [];
  const headByName = new Map(headSteps.map((step) => [step.name, step]));
  const headFailures = headSteps.filter((step) => step.status === "failed");
  const unexpectedSkips = headSteps.filter((step) => step.status === "skipped" && !step.expectedSkip);

  if (headFailures.length === 0) {
    return {
      ok: unexpectedSkips.length === 0,
      regressions: [],
      newFailures: [],
      preExistingFailures: [],
      basePrerequisiteFailures: [],
      unexpectedSkips,
    };
  }

  const baseSteps = Array.isArray(baseReport?.steps) ? baseReport.steps : [];
  const baseByName = new Map(baseSteps.map((step) => [step.name, step]));

  const basePrerequisiteFailures = [];
  const seenPrereq = new Set();
  for (const baseStep of baseSteps) {
    const headStep = headByName.get(baseStep.name);
    const stage = baseStep.stage ?? headStep?.stage;
    if (!PREREQUISITE_STAGES.has(stage)) continue;
    if (headStep?.status === "ok" && baseStep.status !== "ok" && !seenPrereq.has(baseStep.name)) {
      seenPrereq.add(baseStep.name);
      basePrerequisiteFailures.push({ name: baseStep.name, stage, baseStatus: baseStep.status });
    }
  }
  if (needsBuildForSteps(headFailures)) {
    for (const headStep of headSteps) {
      if (!PREREQUISITE_STAGES.has(headStep.stage) || headStep.status !== "ok") continue;
      const baseStep = baseByName.get(headStep.name);
      if ((!baseStep || baseStep.status !== "ok") && !seenPrereq.has(headStep.name)) {
        seenPrereq.add(headStep.name);
        basePrerequisiteFailures.push({ name: headStep.name, stage: headStep.stage, baseStatus: baseStep?.status ?? "missing" });
      }
    }
  }

  const regressions = [];
  const newFailures = [];
  const preExistingFailures = [];

  for (const failed of headFailures) {
    const baseStep = baseByName.get(failed.name);
    if (!baseStep || baseStep.status === "missing") {
      newFailures.push(failed);
    } else if (baseStep.status === "failed") {
      preExistingFailures.push(failed);
    } else {
      regressions.push({ ...failed, baseStatus: baseStep.status });
    }
  }

  return {
    ok:
      regressions.length === 0 &&
      newFailures.length === 0 &&
      basePrerequisiteFailures.length === 0 &&
      unexpectedSkips.length === 0,
    regressions,
    newFailures,
    preExistingFailures,
    basePrerequisiteFailures,
    unexpectedSkips,
  };
}

/**
 * Selects only the requested steps, pulling in prerequisite build stages when any
 * requested step runs after Vite builds (`afterBuild` or `measured`).
 *
 * @param {Array<[string, ...unknown[]]>} allSteps
 * @param {Iterable<string>} requestedNames
 * @param {(step: [string, ...unknown[]]) => string} stageOf
 */
export function selectStepsWithPrerequisites(allSteps, requestedNames, stageOf) {
  const requested = new Set(requestedNames);
  const byName = new Map(allSteps.map((step) => [step[0], step]));
  const missingNames = [...requested].filter((name) => !byName.has(name));
  const matched = allSteps.filter((step) => requested.has(step[0]));
  const needsBuild = matched.some((step) => {
    const stage = stageOf(step);
    return stage === "afterBuild" || stage === "measured";
  });

  const selected = new Set(matched);
  if (needsBuild) {
    for (const step of allSteps) {
      const stage = stageOf(step);
      if (stage === "engine" || stage === "vite") selected.add(step);
    }
  }

  return { selected, missingNames, needsBuild };
}

/** Returns true if any reported step requires the Vite bundles (`dist/` / `dist-web/`). */
export function needsBuildForSteps(steps) {
  return steps.some((step) => step.stage === "afterBuild" || step.stage === "measured");
}

function rewritePath(value, headRepoRoot, baseRepoRoot) {
  if (typeof value !== "string" || !isAbsolute(value)) return { value, insideRepo: false };
  const rel = relative(headRepoRoot, value);
  if (rel.startsWith("..") || isAbsolute(rel)) return { value, insideRepo: false };
  return { value: resolve(baseRepoRoot, rel), insideRepo: true, rel };
}

/**
 * Rewrites a recorded step's absolute paths from the HEAD checkout to a base worktree.
 * Used as a bootstrap fallback when the base branch predates `verify.mjs --only-steps-file`.
 * Returns `{ missing: true, missingPath }` if a referenced repository file does not exist in base.
 */
export function rewriteStepForWorktree(step, headRepoRoot, baseRepoRoot, fileExists = existsSync) {
  const headRoot = resolve(headRepoRoot);
  const baseRoot = resolve(baseRepoRoot);

  const cmd = step.isNode ? process.execPath : rewritePath(step.cmd, headRoot, baseRoot).value;
  const cwd = rewritePath(step.cwd, headRoot, baseRoot).value;
  const args = [];
  for (const arg of step.args ?? []) {
    const rewritten = rewritePath(arg, headRoot, baseRoot);
    if (rewritten.insideRepo) {
      const normalizedRel = rewritten.rel.replaceAll("\\", "/");
      const isGenerated = normalizedRel.includes("/dist/") || normalizedRel.includes("/dist-web/");
      const checkTarget = /[*?[]/.test(rewritten.value) ? dirname(rewritten.value) : rewritten.value;
      if (!isGenerated && !fileExists(checkTarget)) {
        return { missing: true, missingPath: normalizedRel, name: step.name };
      }
    }
    args.push(rewritten.value);
  }

  return {
    missing: false,
    name: step.name,
    cmd,
    args,
    cwd: isAbsolute(cwd) ? cwd : join(baseRoot, cwd),
    stage: step.stage,
  };
}
