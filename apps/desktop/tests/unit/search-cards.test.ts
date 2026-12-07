import assert from "node:assert/strict";
import test from "node:test";

const { dayKey, groupSearchHits, searchMatchCards } = await import("../../../../packages/features/chat/src/model/searchCards.ts");

const at = (year: number, month: number, day: number, hour = 9) => new Date(year, month - 1, day, hour).getTime();

test("el tramo largo se recorta y agrupa por el día que ya trae el mensaje", () => {
  const text = `${"a".repeat(100)}clave${"b".repeat(100)}`;
  const first = at(2026, 1, 2);
  const second = at(2026, 1, 2, 18);
  const third = at(2026, 1, 3);
  const hits = searchMatchCards([
    { block: 0, text, role: "user", speaker: "Ada", at: first },
    { block: 1, text: "clave", role: "agent", speaker: "Bea", at: second },
    { block: 2, text: "clave", role: "user", speaker: null },
    { block: 3, text: "clave", role: "agent", speaker: "Cia", at: third },
  ], "clave");
  assert.equal(hits[0].before.startsWith("…"), true);
  assert.equal(hits[0].after.endsWith("…"), true);
  assert.equal(hits[0].mark, "clave");
  const groups = groupSearchHits(hits);
  assert.deepEqual(groups.map((group) => group.day), [dayKey(first), null, dayKey(third)]);
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[0].at, first);
  assert.equal(groups[1].items[0].hit.day, null);
});
