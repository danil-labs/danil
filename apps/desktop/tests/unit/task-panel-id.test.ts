import assert from 'node:assert/strict';
import test from 'node:test';
import { remoteScopeOf } from '../../../../packages/features/machines/src/model/remote-scope.ts';
import { memberPanelId, rawTaskId, stillBorn } from '../../../../packages/features/projects/src/model/task-panel-id.ts';

const LOCAL = 'mch_01m9dxfhbs4q3pe7mr3n2r7b1c';
const CLOUD = 'mch_01m7czt5s608p430kay61bhm6q';

test('regression (2026-12-09): the panel id recomputed from the machine list missed the row the list knows', () => {
  // Antes: `senderTaskId(machine, task)` con la máquina de `machines().find(local || active)`.
  const withoutLocal = remoteScopeOf(() => [{ id: CLOUD, local: false }]);
  assert.equal(withoutLocal.idOf(CLOUD, 'pqznergq'), `${CLOUD}~pqznergq`, 'no local entry: a bare local row is removed as mch_…~id');
  const localAsMch = remoteScopeOf(() => [{ id: LOCAL, local: true }]);
  assert.equal(localAsMch.idOf(LOCAL, 'pqznergq'), 'pqznergq', 'a list that writes the local task as mch_…~id loses it the other way');
});

test('a deleted family is removed with the same form the list uses for the deleted row, however the local machine is written', () => {
  assert.equal(memberPanelId('pqznergq', 'pqznergq'), 'pqznergq');
  assert.equal(memberPanelId('pqznergq', 'child123'), 'child123');
  assert.equal(memberPanelId(`${LOCAL}~pqznergq`, 'pqznergq'), `${LOCAL}~pqznergq`);
  assert.equal(memberPanelId(`${CLOUD}~root0001`, 'child123'), `${CLOUD}~child123`);
  assert.equal(memberPanelId('pqznergq', `${CLOUD}~pqznergq`), 'pqznergq', 'an id the engine echoes with a prefix is normalized');
  assert.equal(rawTaskId(`${LOCAL}~pqznergq`), 'pqznergq');
});

test('a born row leaves as soon as any folder lists it, so the next read drops it once the engine stops listing it', () => {
  const born = [{ project: '', row: { id: 'pqznergq' } }, { project: 'p1', row: { id: 'naciendo:3' } }];
  // Nació sin carpeta; el disco la lista bajo otra clave (por ejemplo, la de chats).
  const listed = stillBorn(born, { chats: [{ id: 'pqznergq' }] });
  assert.deepEqual(listed.map((n) => n.row.id), ['naciendo:3']);
  assert.equal(stillBorn(listed, {}), listed, 'unchanged, same array');
});
