import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionRailGroup } from '../../../../packages/shell/src/shell/session-groups.ts';
import { sessionVisible } from '../../../../packages/shell/src/shell/session-rail-view.ts';
import { forgetKnown, isOfflineContext, keptTiles, offlineContext, offlineGroups, parseKnownGroups, recoverOffline, rememberGroups } from '../../../../packages/shell/src/shell/rail-known-groups.ts';
import { addRoute } from '../../../../packages/shell/src/shell/workspace-add-route.ts';

const PERSON = 'user_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const DANIL = 'org_01ARZ3NDEKTSV4RRFFQ69G5FA1';
const FREE = 'org_01ARZ3NDEKTSV4RRFFQ69G5FA2';

function group(over: Partial<SessionRailGroup> & Pick<SessionRailGroup, 'context_id' | 'org'>): SessionRailGroup {
  return { org_name: null, plan: null, family: 'fam_1', email: 'a@example.com', available: null, added: null, person: PERSON, ...over } as SessionRailGroup;
}
const danil = (over: Partial<SessionRailGroup> = {}) => group({ context_id: 'ctx_danil', org: DANIL, org_name: 'Danil', available: [{ id: 'ws_demo1', name: 'Danil Workspace' }, { id: 'ws_demo2', name: 'DLabs' }], added: new Set(['ws_demo1', 'ws_demo2']), ...over });
const free = (over: Partial<SessionRailGroup> = {}) => group({ context_id: 'ctx_free', org: FREE, org_name: 'Free', available: [{ id: 'ws_demo3', name: 'Proyecto Alfa' }, { id: 'ws_demo4', name: 'Proyecto Beta' }], added: new Set(['ws_demo3']), ...over });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

test('regression (2026-12-09): the organization whose context left the session set keeps its added workspace, offline', () => {
  const known = rememberGroups({}, [danil(), free()]);
  // Lo que pasó: el conjunto de sesiones vuelve sin el contexto de la organización Free.
  const live = [danil()];
  assert.deepEqual(ids(sessionVisible('ws_demo1', live)), ['ws_demo1', 'ws_demo2'], 'before: ws_demo3 disappeared from the rail');
  const ghosts = offlineGroups(known, live);
  assert.equal(ghosts.length, 1);
  assert.equal(ghosts[0].org, FREE);
  assert.equal(ghosts[0].offline, true);
  assert.equal(ghosts[0].context_id, offlineContext(PERSON, FREE));
  assert.ok(isOfflineContext(ghosts[0].context_id));
  assert.deepEqual(ids(sessionVisible('ws_demo1', [...live, ...ghosts])), ['ws_demo1', 'ws_demo2', 'ws_demo3'], 'after: ws_demo3 stays');
  assert.deepEqual(offlineGroups(known, [danil(), free()]), [], 'with its context back there is no offline copy');
});

test('a catalog that does not answer (or has not answered yet) keeps the last tiles; one that answers without the workspace removes it', () => {
  const known = rememberGroups({}, [danil(), free()]);
  const kept = keptTiles(known, { person: PERSON, org: FREE });
  assert.deepEqual(ids([...(kept ?? [])]), ['ws_demo3'], 'only what the person added is remembered');
  assert.deepEqual(ids(sessionVisible(null, [free({ available: null, added: null, kept })])), ['ws_demo3'], 'catalog down at start');
  assert.deepEqual(ids(sessionVisible(null, [free({ added: null, kept })])), ['ws_demo3'], 'added list not read yet');
  assert.deepEqual(ids(sessionVisible(null, [free({ available: [{ id: 'ws_demo4', name: 'Proyecto Beta' }], added: null, kept })])), [], 'a 200 catalog without ws_demo3 is definitive');
  // La cuenta dice que ya no está agregado: también es definitivo, y se olvida.
  const after = rememberGroups(known, [danil(), free({ added: new Set() })]);
  assert.equal(keptTiles(after, { person: PERSON, org: FREE }), undefined);
});

test('the memory forgets only definitive exits: access denied by the engine or the person signing out', () => {
  const known = rememberGroups({}, [danil(), free()]);
  assert.equal(rememberGroups(known, [danil(), free()]), known, 'no change, same object (no rewrite)');
  assert.deepEqual(Object.keys(forgetKnown(known, { contexts: ['ctx_free'] })).length, 1);
  assert.deepEqual(forgetKnown(known, { persons: [PERSON] }), {});
  assert.equal(forgetKnown(known, { contexts: ['ctx_other'] }), known);
  assert.deepEqual(parseKnownGroups(JSON.parse(JSON.stringify(known))), known, 'it survives a restart through prefs');
  assert.deepEqual(parseKnownGroups({ x: { person: PERSON, org: FREE, context: 'c', workspaces: [] }, y: 'junk' }), {});
  assert.deepEqual(offlineGroups(known, []), [], 'without any session of the person there is no way back: nothing offline');
  assert.deepEqual(offlineGroups(known, [danil({ person: null }), free({ person: null })]), [], 'persons not known yet: wait');
});

test('opening an offline tile selects its organization through a live context of the same person and returns the new context', async () => {
  const known = rememberGroups({}, [danil(), free()]);
  let rows: SessionRailGroup[] = [danil(), ...offlineGroups(known, [danil()])];
  const selects: string[] = [];
  const context = await recoverOffline(offlineContext(PERSON, FREE), {
    rows: () => rows,
    select: async (via, org) => { selects.push(`${via} ${org}`); return { status: 200 }; },
    refresh: async () => { rows = [danil(), free({ context_id: 'ctx_free_2' })]; },
  });
  assert.deepEqual(selects, [`ctx_danil ${FREE}`]);
  assert.equal(context, 'ctx_free_2');
  rows = [danil(), ...offlineGroups(known, [danil()])];
  const refused = await recoverOffline(offlineContext(PERSON, FREE), { rows: () => rows, select: async () => ({ status: 403 }), refresh: async () => {} });
  assert.equal(refused, null, 'a refusal keeps it offline and says so');
});

test('an add travels with the context of the organization that lists the workspace, not the one being viewed', () => {
  const rows = [danil(), free()];
  assert.equal(addRoute(rows, 'ctx_danil', 'ws_demo4'), 'ctx_free');
  assert.equal(addRoute(rows, 'ctx_free', 'ws_demo4'), 'ctx_free');
  assert.equal(addRoute(rows, 'ctx_free', 'ws_demo2'), 'ctx_danil');
  assert.equal(addRoute(rows, 'ctx_free', 'brandnew'), null, 'not listed yet: the asked context');
  assert.equal(addRoute([danil(), free({ person: 'user_other' })], 'ctx_danil', 'ws_demo4'), null, 'never through another person');
});
