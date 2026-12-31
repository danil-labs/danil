/**
 * How heavy the painted rows of a thread are, in characters of text. An estimate to compare threads
 * and bound the cache, not real bytes. Pure: no SolidJS, no I/O.
 */

/** What a field costs beyond its text: the key, the reference and the object around it. */
const FIELD_COST = 16;

/** Rows are replaced, never mutated, so each one is measured once. */
const measured = new WeakMap<object, number>();

function weigh(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (value === null || typeof value !== "object") return 0;
  let total = 0;
  for (const field of Object.values(value)) total += FIELD_COST + weigh(field);
  return total;
}

export function rowsWeight(rows: readonly object[]): number {
  let total = 0;
  for (const row of rows) {
    let weight = measured.get(row);
    if (weight === undefined) {
      weight = weigh(row);
      measured.set(row, weight);
    }
    total += weight;
  }
  return total;
}
