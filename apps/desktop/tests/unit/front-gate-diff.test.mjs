import assert from "node:assert/strict";
import { test } from "node:test";

import {
  classifyFrontGateDiff,
  needsBuildForSteps,
  rewriteStepForWorktree,
  selectStepsWithPrerequisites,
} from "../../scripts/front-gate-lib.mjs";

test("classifyFrontGateDiff passes when HEAD has zero failures and only expected skips", () => {
  const res = classifyFrontGateDiff({
    steps: [
      { name: "Unit A", status: "ok" },
      { name: "CLI forward", status: "skipped", expectedSkip: true },
    ],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.regressions, []);
  assert.deepEqual(res.newFailures, []);
  assert.deepEqual(res.preExistingFailures, []);
  assert.deepEqual(res.unexpectedSkips, []);
});

test("classifyFrontGateDiff fails on unexpected skips even with zero failures", () => {
  const res = classifyFrontGateDiff({
    steps: [
      { name: "Unit A", status: "ok" },
      { name: "Requests gate", status: "skipped", expectedSkip: false },
    ],
  });
  assert.equal(res.ok, false);
  assert.deepEqual(res.unexpectedSkips.map((s) => s.name), ["Requests gate"]);
});

test("classifyFrontGateDiff tolerates pre-existing failures and fails regressions and new failures", () => {
  const head = {
    steps: [
      { name: "Passing", status: "ok" },
      { name: "AlreadyBrokenOnBase", status: "failed" },
      { name: "BrokenByPR", status: "failed" },
      { name: "NewBrokenTest", status: "failed" },
    ],
  };
  const base = {
    steps: [
      { name: "AlreadyBrokenOnBase", status: "failed" },
      { name: "BrokenByPR", status: "ok" },
      { name: "NewBrokenTest", status: "missing" },
    ],
  };

  const res = classifyFrontGateDiff(head, base);
  assert.equal(res.ok, false);
  assert.deepEqual(res.preExistingFailures.map((s) => s.name), ["AlreadyBrokenOnBase"]);
  assert.deepEqual(res.regressions.map((s) => s.name), ["BrokenByPR"]);
  assert.deepEqual(res.newFailures.map((s) => s.name), ["NewBrokenTest"]);
});

test("classifyFrontGateDiff passes when every HEAD failure also fails on base", () => {
  const head = {
    steps: [
      { name: "Passing", status: "ok" },
      { name: "PreExistingA", status: "failed" },
      { name: "PreExistingB", status: "failed" },
    ],
  };
  const base = {
    steps: [
      { name: "PreExistingA", status: "failed" },
      { name: "PreExistingB", status: "failed" },
    ],
  };

  const res = classifyFrontGateDiff(head, base);
  assert.equal(res.ok, true);
  assert.equal(res.preExistingFailures.length, 2);
  assert.equal(res.regressions.length, 0);
  assert.equal(res.newFailures.length, 0);
});

test("selectStepsWithPrerequisites pulls vite builds only for afterBuild/measured steps", () => {
  const allSteps = [
    ["engine", "node", [], "/r"],
    ["unit-a", "node", [], "/r"],
    ["vite-app", "node", [], "/r"],
    ["mount-a", "node", [], "/r"],
    ["perf-a", "node", [], "/r"],
  ];
  const stageMap = new Map([
    ["engine", "engine"],
    ["unit-a", "beforeBuild"],
    ["vite-app", "vite"],
    ["mount-a", "afterBuild"],
    ["perf-a", "measured"],
  ]);
  const stageOf = (step) => stageMap.get(step[0]);

  const unitOnly = selectStepsWithPrerequisites(allSteps, ["unit-a", "ghost"], stageOf);
  assert.equal(unitOnly.needsBuild, false);
  assert.deepEqual([...unitOnly.selected].map((s) => s[0]), ["unit-a"]);
  assert.deepEqual(unitOnly.missingNames, ["ghost"]);

  const afterBuildOnly = selectStepsWithPrerequisites(allSteps, ["mount-a"], stageOf);
  assert.equal(afterBuildOnly.needsBuild, true);
  assert.deepEqual([...afterBuildOnly.selected].map((s) => s[0]).sort(), ["engine", "mount-a", "vite-app"]);

  assert.equal(needsBuildForSteps([{ stage: "beforeBuild" }]), false);
  assert.equal(needsBuildForSteps([{ stage: "measured" }]), true);
});

test("rewriteStepForWorktree rewrites repo paths and detects tests absent in base", () => {
  const headRoot = "/tmp/head-repo";
  const baseRoot = "/tmp/base-repo";
  const step = {
    name: "Sample test",
    isNode: true,
    cmd: process.execPath,
    cwd: `${headRoot}/apps/desktop`,
    args: ["--test", `${headRoot}/apps/desktop/tests/unit/sample.test.mjs`],
    stage: "beforeBuild",
  };

  const existing = rewriteStepForWorktree(step, headRoot, baseRoot, () => true);
  assert.equal(existing.missing, false);
  assert.equal(existing.cwd, `${baseRoot}/apps/desktop`);
  assert.deepEqual(existing.args, ["--test", `${baseRoot}/apps/desktop/tests/unit/sample.test.mjs`]);

  const absent = rewriteStepForWorktree(step, headRoot, baseRoot, () => false);
  assert.equal(absent.missing, true);
  assert.equal(absent.missingPath, "apps/desktop/tests/unit/sample.test.mjs");

  const globStep = {
    name: "Glob tests",
    isNode: true,
    cmd: process.execPath,
    cwd: `${headRoot}/apps/desktop`,
    args: ["--test", `${headRoot}/packages/ui/test/*.test.ts`],
    stage: "beforeBuild",
  };
  const checkedPaths = [];
  const globOk = rewriteStepForWorktree(globStep, headRoot, baseRoot, (p) => {
    checkedPaths.push(p);
    return p === `${baseRoot}/packages/ui/test`;
  });
  assert.equal(globOk.missing, false);
  assert.deepEqual(checkedPaths, [`${baseRoot}/packages/ui/test`]);
});
