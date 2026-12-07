/**
 * Cómo se juntan las páginas de `service history`: la relectura del final conserva lo
 * anterior ya cargado y una página anterior se antepone solo si encaja.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { prependHistory, refreshHistory } from "../../../../packages/features/chat/src/model/history.ts";
import { conservarPorElFinal } from "../../../../packages/session/src/sessionRefresh.ts";

const turns = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `t${from + i}`);
const page = (start: number, end: number, total: number) => ({ start, end, total, limit: 150, has_more: start > 0 });

test("una transcripción reescrita no mezcla páginas", () => {
  const first = refreshHistory(undefined, turns(250, 400), page(250, 400, 400));
  assert.equal(prependHistory(first, turns(0, 150), page(0, 150, 300)), null);
  assert.equal(prependHistory(first, turns(0, 100), page(0, 100, 400)), null);
  const shorter = refreshHistory(first, turns(150, 300), page(150, 300, 300));
  assert.deepEqual(shorter, { start: 150, total: 300, turns: turns(150, 300) });
});

test("anteponer conserva los objetos de lo que ya estaba", () => {
  const before = [{ id: 3 }, { id: 4 }];
  const after = conservarPorElFinal(before, [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
  assert.equal(after[2], before[0]);
  assert.equal(after[3], before[1]);
  assert.equal(after.length, 4);
});

