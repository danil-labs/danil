#!/usr/bin/env node
/**
 * Regression-only front gate for pull requests.
 *
 * Runs `verify.mjs --no-cargo --continue-on-error` on HEAD. If every step passes,
 * exits 0 immediately. If any step fails on HEAD, re-runs ONLY the failing steps
 * against the base branch in a temporary git worktree and fails CI exclusively for:
 *   - regressions (passed or skipped on base, failed on HEAD);
 *   - new failing steps (not present on base, failed on HEAD);
 *   - structural preflight failures (unscheduled tests, undocumented guards) or
 *     unexpected skips in CI.
 *
 * Pre-existing failures that fail identically on base are reported as warnings
 * without blocking unrelated PRs. No static allowlist file is kept.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  classifyFrontGateDiff,
  needsBuildForSteps,
  rewriteStepForWorktree,
} from "./front-gate-lib.mjs";
import { SKIPPED_EXIT_CODE } from "./git.mjs";

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(desktopRoot, "../..");

function parseBaseArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--base=")) return argv[i].slice(7);
    if (argv[i] === "--base" && argv[i + 1]) return argv[i + 1];
  }
  if (process.env.GITHUB_BASE_REF) return `origin/${process.env.GITHUB_BASE_REF}`;
  return "origin/dev";
}

function filesIdentical(pathA, pathB) {
  if (!existsSync(pathA) || !existsSync(pathB)) return false;
  return readFileSync(pathA).equals(readFileSync(pathB));
}

function prepareSubpackageModules(baseWorktree, relDir, lockfileName) {
  const headModules = join(repoRoot, relDir, "node_modules");
  const baseModules = join(baseWorktree, relDir, "node_modules");
  const headLock = join(repoRoot, relDir, lockfileName);
  const baseLock = join(baseWorktree, relDir, lockfileName);
  if (!existsSync(baseLock)) return;
  if (existsSync(headModules) && filesIdentical(headLock, baseLock)) {
    symlinkSync(headModules, baseModules, "dir");
    return;
  }
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const res = spawnSync(npmCmd, ["--prefix", join(baseWorktree, relDir), "ci", "--prefer-offline"], {
    cwd: baseWorktree,
    stdio: "inherit",
    env: process.env,
  });
  if (res.status !== 0) {
    throw new Error(`npm ci failed for ${relDir} in base worktree (exit ${res.status})`);
  }
}

function prepareBaseWorktreeDeps(baseWorktree) {
  const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  let res = spawnSync(pnpmCmd, ["install", "--frozen-lockfile", "--prefer-offline"], {
    cwd: baseWorktree,
    stdio: "inherit",
    env: process.env,
  });
  if (res.status !== 0) {
    res = spawnSync(pnpmCmd, ["install", "--frozen-lockfile"], {
      cwd: baseWorktree,
      stdio: "inherit",
      env: process.env,
    });
  }
  if (res.status !== 0) {
    throw new Error(`pnpm install failed in base worktree (exit ${res.status})`);
  }
  prepareSubpackageModules(baseWorktree, "apps/mobile", "package-lock.json");
  prepareSubpackageModules(baseWorktree, "scripts/verify-parity", "package-lock.json");
}

function runBootstrapBaseSteps(headReport, headFailures, baseWorktree) {
  const results = [];
  if (needsBuildForSteps(headFailures)) {
    const prereqSteps = headReport.steps.filter(
      (step) => (step.stage === "engine" || step.stage === "vite") && step.status === "ok",
    );
    let prereqFailed = false;
    for (const step of prereqSteps) {
      const rewritten = rewriteStepForWorktree(step, headReport.repoRoot, baseWorktree);
      if (rewritten.missing) {
        console.error(`  [base build] ${step.name} MISSING (${rewritten.missingPath})`);
        results.push({ name: step.name, stage: step.stage, status: "missing" });
        prereqFailed = true;
        continue;
      }
      console.log(`  [base build] ${rewritten.name}`);
      const res = spawnSync(rewritten.cmd, rewritten.args, {
        cwd: rewritten.cwd,
        stdio: "inherit",
        env: process.env,
      });
      if (res.status !== 0) {
        console.error(`  [base build] ${rewritten.name} FAILED (exit ${res.status})`);
        results.push({ name: step.name, stage: step.stage, status: "failed" });
        prereqFailed = true;
      } else {
        results.push({ name: step.name, stage: step.stage, status: "ok" });
      }
    }
    if (prereqFailed) {
      // Fail closed: do not run afterBuild/measured steps against missing base bundles.
      return { steps: results };
    }
  }

  for (const step of headFailures) {
    const rewritten = rewriteStepForWorktree(step, headReport.repoRoot, baseWorktree);
    if (rewritten.missing) {
      console.log(`  [base] ${step.name.padEnd(50)}MISSING (${rewritten.missingPath})`);
      results.push({ name: step.name, status: "missing" });
      continue;
    }
    const res = spawnSync(rewritten.cmd, rewritten.args, {
      cwd: rewritten.cwd,
      stdio: "pipe",
      encoding: "utf8",
      env: process.env,
      timeout: 15 * 60_000,
    });
    let status = "failed";
    if (res.status === 0) status = "ok";
    else if (res.status === SKIPPED_EXIT_CODE) status = "skipped";
    console.log(`  [base] ${step.name.padEnd(50)}${status.toUpperCase()}`);
    results.push({ name: step.name, status });
  }

  return { steps: results };
}

function main() {
  const baseRef = parseBaseArg(process.argv.slice(2));
  const workDir = mkdtempSync(join(tmpdir(), "danil-front-gate-"));
  const headReportPath = join(workDir, "head-report.json");
  const baseReportPath = join(workDir, "base-report.json");
  const onlyStepsPath = join(workDir, "failing-steps.json");
  const baseWorktree = join(workDir, "base-worktree");
  let worktreeAdded = false;

  try {
    console.log(`\n[front-gate] Running verify --no-cargo on HEAD (base: ${baseRef})\n`);
    const headRun = spawnSync(
      process.execPath,
      [
        join(desktopRoot, "scripts/verify.mjs"),
        "--no-cargo",
        "--continue-on-error",
        `--report-json=${headReportPath}`,
      ],
      { cwd: desktopRoot, stdio: "inherit", env: process.env },
    );

    if (!existsSync(headReportPath)) {
      console.error("\n[front-gate] verify.mjs stopped before producing a step report (structural/preflight failure).");
      process.exit(headRun.status ?? 1);
    }

    const headReport = JSON.parse(readFileSync(headReportPath, "utf8"));
    const headFailures = headReport.steps.filter((step) => step.status === "failed");

    if (headFailures.length === 0) {
      const clean = classifyFrontGateDiff(headReport, null);
      if (!clean.ok && process.env.CI) {
        console.error(`\n[front-gate] Unexpected skipped steps in CI (${clean.unexpectedSkips.length}):`);
        for (const step of clean.unexpectedSkips) console.error(`  - ${step.name}`);
        process.exit(1);
      }
      console.log("\n[front-gate] All front steps passed on HEAD. No base comparison needed.\n");
      process.exit(0);
    }

    let baseSha;
    try {
      baseSha = execFileSync("git", ["rev-parse", "--verify", `${baseRef}^{commit}`], {
        cwd: repoRoot,
        encoding: "utf8",
      }).trim();
    } catch (error) {
      console.error(`\n[front-gate] ${headFailures.length} step(s) failed on HEAD, and base ref "${baseRef}" could not be resolved.`);
      console.error(error?.message ?? String(error));
      process.exit(1);
    }

    console.log(`\n[front-gate] ${headFailures.length} step(s) failed on HEAD. Re-checking only those steps against ${baseRef} (${baseSha.slice(0, 10)})...\n`);
    execFileSync("git", ["worktree", "add", "--detach", baseWorktree, baseSha], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    worktreeAdded = true;

    prepareBaseWorktreeDeps(baseWorktree);

    const baseVerifyPath = join(baseWorktree, "apps/desktop/scripts/verify.mjs");
    const baseSupportsOnlySteps =
      existsSync(baseVerifyPath) && readFileSync(baseVerifyPath, "utf8").includes("--only-steps-file=");

    let baseReport;
    if (baseSupportsOnlySteps) {
      writeFileSync(onlyStepsPath, JSON.stringify(headFailures.map((step) => step.name), null, 2));
      spawnSync(
        process.execPath,
        [
          baseVerifyPath,
          "--no-cargo",
          "--continue-on-error",
          `--only-steps-file=${onlyStepsPath}`,
          `--report-json=${baseReportPath}`,
        ],
        { cwd: join(baseWorktree, "apps/desktop"), stdio: "inherit", env: process.env },
      );
      if (!existsSync(baseReportPath)) {
        console.error("\n[front-gate] Base verify.mjs did not produce a report; failing conservatively.");
        process.exit(1);
      }
      baseReport = JSON.parse(readFileSync(baseReportPath, "utf8"));
    } else {
      console.log("[front-gate] Base verify.mjs predates --only-steps-file; running failing step commands directly on base.\n");
      baseReport = runBootstrapBaseSteps(headReport, headFailures, baseWorktree);
    }

    const diff = classifyFrontGateDiff(headReport, baseReport);

    if (diff.preExistingFailures.length > 0) {
      console.log(`\n[front-gate] Pre-existing failures on ${baseRef} (${diff.preExistingFailures.length}, not caused by this PR):`);
      for (const step of diff.preExistingFailures) console.log(`  - ${step.name}`);
    }

    if (diff.regressions.length > 0) {
      console.error(`\n[front-gate] REGRESSIONS introduced by this PR (${diff.regressions.length}, passed on ${baseRef} and failed on HEAD):`);
      for (const step of diff.regressions) console.error(`  - ${step.name} (base: ${step.baseStatus})`);
    }

    if (diff.newFailures.length > 0) {
      console.error(`\n[front-gate] NEW FAILING STEPS introduced by this PR (${diff.newFailures.length}, absent on ${baseRef}):`);
      for (const step of diff.newFailures) console.error(`  - ${step.name}`);
    }

    if (diff.basePrerequisiteFailures.length > 0) {
      console.error(
        `\n[front-gate] BASE PREREQUISITE FAILURES (${diff.basePrerequisiteFailures.length}, passed on HEAD but failed on ${baseRef}; failing closed):`,
      );
      for (const step of diff.basePrerequisiteFailures) {
        console.error(`  - ${step.name} [${step.stage}] (base: ${step.baseStatus})`);
      }
    }

    if (diff.unexpectedSkips.length > 0 && process.env.CI) {
      console.error(`\n[front-gate] UNEXPECTED SKIPS in CI (${diff.unexpectedSkips.length}):`);
      for (const step of diff.unexpectedSkips) console.error(`  - ${step.name}`);
    }

    const ok =
      diff.regressions.length === 0 &&
      diff.newFailures.length === 0 &&
      diff.basePrerequisiteFailures.length === 0 &&
      (!process.env.CI || diff.unexpectedSkips.length === 0);

    if (!ok) {
      console.error("\n[front-gate] FAILED: fix the regressions or new failing steps above.\n");
      process.exit(1);
    }
    console.log("\n[front-gate] PASSED: zero regressions introduced by this PR.\n");
  } finally {
    if (worktreeAdded) {
      try {
        execFileSync("git", ["worktree", "remove", "--force", baseWorktree], {
          cwd: repoRoot,
          stdio: "ignore",
        });
      } catch {
        // Fallback cleanup below.
      }
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();
