/**
 * Remote children in the window against a simulated engine: one whose coordinator is not in the list appears in
 * the main list with its mark, one whose coordinator is listed hangs from it, whatever the machine list announces
 * (full, empty or missing). Mounts `dist/`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const helper = fileURLToPath(new URL("../helpers/remote-orphan-ui.mjs", import.meta.url));

for (const scenario of ["full", "empty", "absent"]) {
  test(`remote orphan: ${scenario}`, () => {
    const output = execFileSync(process.execPath, [helper, scenario], { encoding: "utf8", timeout: 60_000 });
    assert.match(output, /PASS:/);
  });
}
