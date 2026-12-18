import assert from "node:assert/strict";
import test from "node:test";
import { esIncluida, fallasIncluidas } from "../src/lib/bundled.ts";

test("computer-use is on-demand and no longer part of bundled tools", () => {
  assert.equal(esIncluida("computer-use"), false);
  for (const id of ["git", "python", "agent-browser", "ripgrep", "uv"]) {
    assert.equal(esIncluida(id), true, `expected ${id} to remain bundled`);
  }
});

test("fallasIncluidas ignores missing or damaged computer-use entries without false environment errors", () => {
  const reportMissing = {
    items: [
      { id: "git", ok: true, required: true, reason: null },
      { id: "computer-use", ok: false, required: false, reason: "missing" },
    ],
  };
  assert.deepEqual(fallasIncluidas(reportMissing), []);

  const reportDamaged = {
    items: [
      { id: "python", ok: true, required: true, reason: null },
      { id: "computer-use", ok: false, required: false, reason: "damaged", timed_out: true },
    ],
  };
  assert.deepEqual(fallasIncluidas(reportDamaged), []);
});

test("fallasIncluidas still reports real failures of bundled tools", () => {
  const report = {
    items: [
      { id: "git", ok: false, required: true, reason: "missing" },
      { id: "python", ok: false, required: false, reason: "damaged" },
      { id: "computer-use", ok: false, required: false, reason: "missing" },
    ],
  };
  assert.deepEqual(fallasIncluidas(report), [
    { id: "git", reason: "missing" },
    { id: "python", reason: "damaged" },
  ]);
});
