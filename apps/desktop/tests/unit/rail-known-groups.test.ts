import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionRailGroup } from '../../../../packages/shell/src/shell/session-groups.ts';
import { sessionVisible } from '../../../../packages/shell/src/shell/session-rail-view.ts';
import { forgetKnown, isOfflineContext, keptTiles, offlineContext, offlineGroups, parseKnownGroups, recoverOffline, rememberGroups } from '../../../../packages/shell/src/shell/rail-known-groups.ts';
import { addRoute } from '../../../../packages/shell/src/shell/workspace-add-route.ts';

const PERSON = 'user_01M62PSERXKWJ3JQ8Q1A24J6C7';
const DANIL = 'org_01M62PT11XGX8R8J883NZVYHR6';
const FREE = 'org_01M7VMWSMVKBCCNC4SK8K69XFW';

function group(over: Partial<SessionRailGroup> & Pick<SessionRailGroup, 'context_id' | 'org'>): SessionRailGroup {
  return { org_name: null, plan: null, family: 'fam_1', email: 'a@example.com', available: null, added: null, person: PERSON, ...over } as SessionRailGroup;
}
const danil = (over: Partial<SessionRailGroup> = {}) => group({ context_id: 'ctx_danil', org: DANIL, org_name: 'Danil', available: [{ id: 'fqgx1w8m', name: 'Danil Workspace' }, { id: '4pbfdw8w', name: 'DLabs' }], added: new Set(['fqgx1w8m', '4pbfdw8w']), ...over });
const free = (over: Partial<SessionRailGroup> = {}) => group({ context_id: 'ctx_free', org: FREE, org_name: 'Free', available: [{ id: 'rb95z099', name: 'LFX LT - TA' }, { id: 'w9gedb7f', name: 'Yucatán TechWeek' }], added: new Set(['rb95z099']), ...over });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

test('regression (2026-12-09): the organization whose context left the session set keeps its added workspace, offline', () => {
  const known = rememberGroups({}, [danil(), free()]);
  // Lo que pasó: el conjunto de sesiones vuelve sin el contexto de la organización Free.
  const live = [danil()];
  assert.deepEqual(ids(sessionVisible('fqgx1w8m', live)), ['fqgx1w8m', '4pbfdw8w'], 'before: LFX disappeared from the rail');
  const ghosts = offlineGroups(known, live);
  assert.equal(ghosts.length, 1);
  assert.equal(ghosts[0].org, FREE);
  assert.equal(ghosts[0].offline, true);
  assert.equal(ghosts[0].context_id, offlineContext(PERSON, FREE));
  assert.ok(isOfflineContext(ghosts[0].context_id));
  assert.deepEqual(ids(sessionVisible('fqgx1w8m', [...live, ...ghosts])), ['fqgx1w8m', '4pbfdw8w', 'rb95z099'], 'after: LFX stays');
  assert.deepEqual(offlineGroups(known, [danil(), free()]), [], 'with its context back there is no offline copy');
});

test('a catalog that does not answer (or has not answered yet) keeps the last tiles; one that answers without the workspace removes it', () => {
  const known = rememberGroups({}, [danil(), free()]);
  const kept = keptTiles(known, { person: PERSON, org: FREE });
  assert.deepEqual(ids([...(kept ?? [])]), ['rb95z099'], 'only what the person added is remembered');
  assert.deepEqual(ids(sessionVisible(null, [free({ available: null, added: null, kept })])), ['rb95z099'], 'catalog down at start');
  assert.deepEqual(ids(sessionVisible(null, [free({ added: null, kept })])), ['rb95z099'], 'added list not read yet');
  assert.deepEqual(ids(sessionVisible(null, [free({ available: [{ id: 'w9gedb7f', name: 'TechWeek' }], added: null, kept })])), [], 'a 200 catalog without LFX is definitive');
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
  assert.equal(addRoute(rows, 'ctx_danil', 'w9gedb7f'), 'ctx_free');
  assert.equal(addRoute(rows, 'ctx_free', 'w9gedb7f'), 'ctx_free');
  assert.equal(addRoute(rows, 'ctx_free', '4pbfdw8w'), 'ctx_danil');
  assert.equal(addRoute(rows, 'ctx_free', 'brandnew'), null, 'not listed yet: the asked context');
  assert.equal(addRoute([danil(), free({ person: 'user_other' })], 'ctx_danil', 'w9gedb7f'), null, 'never through another person');
});
