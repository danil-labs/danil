import assert from 'node:assert/strict';
import test from 'node:test';
import { createRoot } from 'solid-js';
import { createHiddenWorkspaces, keepSlots, matchesName, railHidden, railVisible } from '../../../../packages/shell/src/shell/hidden-workspaces.ts';

const rail = [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Canción' }, { id: 'd', name: 'Delta' }];
const ids = (list: { id: string }[]) => list.map(w => w.id);

function storage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
  return values;
}

test('a hidden id that no longer exists breaks nothing and is not listed', () => {
  const hidden = new Set(['gone', 'c']);
  assert.deepEqual(ids(railVisible(rail, hidden, 'a')), ['a', 'b', 'd']);
  assert.deepEqual(ids(railHidden(rail, hidden)), ['c']);
  assert.deepEqual(railHidden([], hidden), []);
});

test('reordering the visible ones keeps each hidden one in its place', () => {
  const full = ids(rail);
  const visible = ids(railVisible(rail, new Set(['b']), 'a'));
  assert.deepEqual(keepSlots(full, ['d', 'a', 'c']), ['d', 'b', 'a', 'c'], 'b keeps the second place');
  assert.deepEqual(keepSlots(full, visible), full, 'an unchanged order saves the same list');
  assert.deepEqual(keepSlots(full, ['c', 'a', 'd', 'new']), ['c', 'b', 'a', 'd', 'new'], 'an id outside the list goes last');
});

test('the search ignores case and accents', () => {
  assert.ok(matchesName('Canción', 'cancion'));
  assert.ok(matchesName('Canción', 'CANCIÓN'));
  assert.ok(matchesName('Delta', '  '));
  assert.ok(!matchesName('Delta', 'alfa'));
});

test('hiding and showing persist under workspaces.hidden on desktop', () => {
  const values = storage();
  createRoot(dispose => {
    try {
      const hidden = createHiddenWorkspaces();
      hidden.hide('b');
      hidden.hide('b');
      hidden.hide('c');
      assert.equal(values.get('harness.layout.workspaces.hidden'), '["b","c"]');
      hidden.show('b');
      hidden.show('missing');
      assert.deepEqual([...createHiddenWorkspaces().ids()], ['c'], 'a new mount reads what was saved');
    } finally { dispose(); }
  });
});

