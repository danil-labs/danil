/**
 * The task deletion dialog against a simulated engine when machine feature lists are unknown, missing or unsupported:
 * unknown/missing features ask the engine for the preview; a known list without `task_lifecycle_v1` or an engine that
 * does not know `task_lifecycle_preview` refuses deletion without legacy fallback. Mounts `dist/`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const helper = fileURLToPath(new URL("../helpers/delete-task-ui.mjs", import.meta.url));

for (const scenario of ["unsupported", "unknownfeatures", "absentfeatures", "enginerefuses"]) {
  test(`delete dialog: ${scenario}`, () => {
    const output = execFileSync(process.execPath, [helper, scenario], { encoding: "utf8", timeout: 60_000 });
    assert.match(output, /PASS:/);
  });
}
