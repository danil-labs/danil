import assert from "node:assert/strict";
import test from "node:test";
import { quotaMode, resetShort } from "../../../../packages/ui/src/lib/quotaStrip.ts";

test("quotaMode pasa de línea con porcentaje a línea y a dona según el hueco", () => {
  assert.equal(quotaMode(96, 1), "full");
  assert.equal(quotaMode(95, 1), "line");
  assert.equal(quotaMode(72, 1), "line");
  assert.equal(quotaMode(71, 1), "ring");
  // Dos cuentas y la separación entre ellas.
  assert.equal(quotaMode(146, 2), "line");
  assert.equal(quotaMode(145, 2), "ring");
});

test("quotaMode descuenta las cuentas sin lectura, que solo pintan su icono", () => {
  assert.equal(quotaMode(106, 1, 1), "line");
  assert.equal(quotaMode(105, 1, 1), "ring");
  assert.equal(quotaMode(400, 0, 2), "ring");
  assert.equal(quotaMode(0, 3), "ring");
});

test("resetShort cambia de unidad y calla sin fecha o ya vencida", () => {
  const now = 1_000_000;
  const min = 60_000;
  const key = (ms: number) => resetShort(now + ms, now) ?? "";
  assert.match(key(45 * min), /reset_min|45 min/);
  assert.match(key(1000), /reset_min|1 min/);
  assert.match(key(180 * min), /reset_hours|3 h/);
  assert.match(key(6 * 24 * 60 * min), /reset_days|6 días/);
  assert.equal(resetShort(null, now), null);
  assert.equal(resetShort(undefined, now), null);
  assert.equal(resetShort(now, now), null);
});
