import assert from 'node:assert/strict';
import test from 'node:test';
import { createDanilQueryClient, queryKeys } from '../../../../packages/platform-client/src/queries.ts';
import { queriedAddedTransport } from '../../../../packages/shell/src/shell/workspace-added-transport.ts';
import { type AddedRecord, type AddedScope, type AddedTransport, createAddedSync, outcomeOf, type PreferencesReply, parsePreferences, } from '../../../../packages/shell/src/shell/workspace-added-sync.ts';

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** El servicio del plan de agregar workspaces, § 5: `added` por (sub, org) y la siembra con `if_version: 0`. */
function service(options: { down?: number | 'network' } = {}) {
  const rows = new Map<string, { version: number; added: string[] }>();
  let org = 'org_A';
  let down = options.down;
  const calls: string[] = [];
  const fail = (): PreferencesReply | null => {
    if (down === undefined) return null;
    if (down === 'network') throw new Error('network');
    return { status: down, body: down === 403 ? { code: 'organization_selection_required' } : {} };
  };
  const write = (next: (r: { version: number; added: string[] }) => string[]) => {
    const r = rows.get(org) ?? { version: 0, added: [] };
    rows.set(org, { version: r.version + 1, added: next(r) });
  };
  return {
    calls, rows,
    as(next: string) { org = next; },
    up() { down = undefined; },
    transport: {
      async get() { calls.push('GET'); return fail() ?? { status: 200, body: structuredClone(rows.get(org) ?? { version: 0, added: [] }) }; },
      async put(id: string) {
        calls.push(`PUT ${id}`);
        const f = fail(); if (f) return f;
        if (!ID.test(id)) return { status: 422, body: { code: 'invalid_workspace_id' } };
        write((r) => (r.added.includes(id) ? r.added : [...r.added, id]));
        return { status: 204 };
      },
      async remove(id: string) {
        calls.push(`DELETE ${id}`);
        const f = fail(); if (f) return f;
        write((r) => r.added.filter((x) => x !== id));
        return { status: 204 };
      },
      async seed(added: readonly string[]) {
        calls.push(`SEED ${added.join(',')}`);
        const f = fail(); if (f) return f;
        const r = rows.get(org);
        if (r) return { status: 409, body: { code: 'already_initialized', version: r.version } };
        rows.set(org, { version: 1, added: [...added] });
        return { status: 204 };
      },
    },
  };
}

type World = { scope: AddedScope | null; available: { id: string }[] | null; shown: Set<string>; hidden: Set<string> };

function device(svc: ReturnType<typeof service>, world: World, extra: { transport?: AddedTransport; deferred?: () => boolean } = {}) {
  const records = new Map<string, AddedRecord>();
  const retries: (() => void)[] = [];
  const seeded: string[][] = [];
  const sync = createAddedSync({
    transport: extra.transport ?? svc.transport,
    ...(extra.deferred ? { deferred: extra.deferred } : {}),
    store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => void records.set(k, structuredClone(r)) },
    scope: () => world.scope,
    available: () => world.available,
    shown: () => world.shown,
    hidden: () => world.hidden,
    onSeeded: (ids) => void seeded.push([...ids]),
    onChange: () => {},
    schedule: (run) => void retries.push(run),
  });
  return { sync, records, retries, seeded };
}

const world = (over: Partial<World> = {}): World => ({
  scope: { person: 'user_1', organization: 'org_A' },
  available: [{ id: 'acme' }, { id: 'ops' }, { id: 'labs' }],
  shown: new Set(['acme', 'ops', 'mine']),
  hidden: new Set(['ops']),
  ...over,
});
const list = (s: ReadonlySet<string> | null) => (s ? [...s].sort() : null);

test('responses and the GET body are read tolerantly', () => {
  assert.equal(outcomeOf({ status: 204 }), 'ok');
  assert.equal(outcomeOf({ status: 409 }), 'conflict');
  assert.equal(outcomeOf({ status: 422 }), 'refused');
  for (const status of [403, 404, 429, 501, 503]) assert.equal(outcomeOf({ status }), 'local');
  assert.deepEqual(parsePreferences({ version: 3, added: ['a', 'a', 'no.dots', 4], updated_at: 'x', extra: true }), { version: 3, added: ['a'] });
  assert.deepEqual(parsePreferences({ added: [] }), { version: 0, added: [] });
  assert.equal(parsePreferences({ version: 2, hidden: ['a'] }), null);
});

for (const down of [404, 501, 403, 'network'] as const) {
  test(`criterion 5: with ${down} the rail does not empty, removing works on a local list, and it is uploaded when the route appears`, async () => {
    const svc = service({ down });
    const d = device(svc, world());
    await d.sync.sync();
    assert.deepEqual(list(d.sync.added()), ['acme'], 'a local list seeded with the same rule');
    d.sync.add('labs');
    d.sync.remove('acme');
    await d.sync.sync();
    assert.deepEqual(list(d.sync.added()), ['labs']);
    assert.deepEqual(d.seeded, [], 'hidden ids stay while the server has not answered 204');
    svc.up();
    d.retries.shift()?.();
    await d.sync.sync();
    assert.deepEqual(svc.rows.get('org_A')?.added, ['labs']);
    assert.deepEqual(d.records.get('user_1:org_A'), { local: null, pending: [], seen: ['labs'] });
    assert.deepEqual(d.seeded, [['labs']]);
  });
}

test('regression: what the person adds or removes shows after a single round, without waiting for the next', async () => {
  const svc = service();
  svc.rows.set('org_A', { version: 1, added: ['acme'] });
  let rounds = 0;
  const d = device(svc, world());
  const realGet = svc.transport.get;
  svc.transport.get = async () => { rounds++; return realGet(); };
  await d.sync.sync();
  d.sync.add('labs');
  await new Promise((resolve) => setTimeout(resolve, 0));
  await d.sync.sync();
  assert.deepEqual(list(d.sync.added()), ['acme', 'labs']);
  const before = rounds;
  d.sync.remove('acme');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const settled = new Promise((resolve) => setTimeout(resolve, 20));
  await settled;
  assert.equal(rounds, before + 1, 'one round after the change');
  assert.deepEqual(list(d.sync.added()), ['labs'], 'the removal is not undone by the read taken before it was uploaded');
});

test('regression (beta): an empty server row at version 1 with no removals counts as never seeded', async () => {
  const svc = service();
  svc.rows.set('org_A', { version: 1, added: [] });
  const d = device(svc, world({ shown: new Set(), hidden: new Set() }));
  await d.sync.sync();
  assert.equal(d.sync.added(), null, 'unknown, so the organization workspaces show');
  const e = device(svc, world({ shown: new Set(['acme', 'ops']), hidden: new Set(['ops']) }));
  await e.sync.sync();
  assert.deepEqual(list(e.sync.added()), ['acme'], 'with evidence it is seeded id by id, since the row already exists');
  assert.deepEqual(svc.rows.get('org_A')?.added, ['acme']);
});

test('without evidence, the first change seeds what the rail was showing, so the others do not disappear', async () => {
  const svc = service();
  const d = device(svc, world({ shown: new Set(), hidden: new Set(['ops']) }));
  await d.sync.sync();
  assert.equal(d.sync.added(), null);
  d.sync.remove('acme');
  await d.sync.sync();
  assert.deepEqual(svc.rows.get('org_A')?.added, ['labs'], 'all but the hidden one and the removed one');
  assert.deepEqual(list(d.sync.added()), ['labs']);
});

test('regression (web): with the route at 404 and the rail list as evidence, the local list keeps the organization workspaces minus hidden ones, never empty', async () => {
  const svc = service({ down: 404 });
  const d = device(svc, world({ shown: new Set(['local', 'acme', 'ops', 'labs']), hidden: new Set(['ops']) }));
  await d.sync.sync();
  assert.deepEqual(d.records.get('user_1:org_A')?.local, ['acme', 'labs'], 'what the web rail listed, as Desk already did');
  assert.deepEqual(list(d.sync.added()), ['acme', 'labs']);
  const empty = device(svc, world({ shown: new Set(), hidden: new Set() }));
  await empty.sync.sync();
  assert.equal(empty.records.get('user_1:org_A')?.local ?? null, null, 'without any evidence no empty list is kept');
  assert.equal(empty.sync.added(), null, 'so the rail keeps showing them');
});

/** Como `device`, pero guarda la espera de cada reintento. */
function timedDevice(transport: Parameters<typeof createAddedSync>[0]['transport'], w: World) {
  const records = new Map<string, AddedRecord>();
  const waits: { run: () => void; ms: number }[] = [];
  const sync = createAddedSync({
    transport,
    store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => void records.set(k, structuredClone(r)) },
    scope: () => w.scope,
    available: () => w.available,
    shown: () => w.shown,
    hidden: () => w.hidden,
    onChange: () => {},
    schedule: (run, ms) => void waits.push({ run, ms }),
  });
  return { sync, records, waits };
}

test('failures back off 30 s → 60 s → 120 s … up to 5 min, and a success starts over at 30 s', async () => {
  const svc = service({ down: 503 });
  const d = timedDevice(svc.transport, world());
  await d.sync.sync();
  for (let i = 0; i < 6; i++) {
    const next = d.waits.shift();
    assert.ok(next, `retry ${i + 1} scheduled`);
    next.run();
    await d.sync.sync();
  }
  assert.deepEqual(d.waits.map((w) => w.ms), [300_000], 'the seventh wait stays at the ceiling');
  svc.up();
  d.waits.shift()?.run();
  await d.sync.sync();
  assert.equal(d.waits.length, 0, 'a success schedules nothing');
  const svc2 = service({ down: 503 });
  const again = timedDevice(svc2.transport, world());
  const seen: number[] = [];
  await again.sync.sync();
  seen.push(again.waits[0].ms);
  again.waits.shift()?.run();
  await again.sync.sync();
  seen.push(again.waits[0].ms);
  again.waits.shift()?.run();
  await again.sync.sync();
  seen.push(again.waits[0].ms);
  assert.deepEqual(seen, [30_000, 60_000, 120_000]);
  // Un cambio de la persona vuelve a empezar la espera.
  const svc3 = service({ down: 503 });
  const reset = timedDevice(svc3.transport, world());
  await reset.sync.sync();
  reset.waits.shift()?.run();
  await reset.sync.sync();
  assert.equal(reset.waits[0].ms, 60_000);
  reset.sync.add('labs');
  await reset.sync.sync();
  reset.waits.shift()?.run();
  await reset.sync.sync();
  assert.equal(reset.waits.at(-1)?.ms, 30_000, 'add/remove resets the attempts');
});

for (const reply of [{ status: 403, body: { code: 'workspace_selection_required' } }, { status: 404, body: { code: 'no_workspace_access' } }]) {
  test(`an organization without workspaces answering ${reply.status} ${reply.body.code} settles locally and does not poll`, async () => {
    let gets = 0;
    const transport = {
      get: async () => { gets++; return reply; },
      put: async () => reply,
      remove: async () => reply,
      seed: async () => reply,
    };
    const d = timedDevice(transport, world({ available: [] }));
    await d.sync.sync();
    assert.equal(d.sync.settled(), true);
    assert.equal(d.waits.length, 0, 'no retry is scheduled');
    assert.equal(gets, 1);
    // Sin fuente asentada (aún no se sabe si hay workspaces) sí se reintenta.
    const unsettled = timedDevice(transport, world({ available: null }));
    await unsettled.sync.sync();
    assert.equal(unsettled.waits.length, 1);
  });
}

test('the read goes through the app cache: overlapping and later syncs reuse one GET until a write', async () => {
  const svc = service();
  svc.rows.set('org_A', { version: 2, added: ['acme'] });
  const w = world({ available: null });
  const queries = createDanilQueryClient();
  const { sync } = device(svc, w, { transport: queriedAddedTransport(svc.transport, queries, () => queryKeys.preferences('user_1', 'org_A')) });
  const first = sync.sync();
  // Llega la fuente mientras la primera vuelta lee: otra vuelta, sin otro GET.
  w.available = [{ id: 'acme' }, { id: 'ops' }];
  const second = sync.sync();
  await Promise.all([first, second]);
  assert.deepEqual(svc.calls, ['GET']);
  assert.deepEqual(list(sync.added()), ['acme']);
  await sync.sync();
  assert.deepEqual(svc.calls, ['GET']);
  // Una escritura invalida la lectura: la siguiente vuelta pregunta.
  sync.add('ops');
  await sync.sync();
  assert.equal(svc.calls.filter((c) => c === 'GET').length, 2);
});

test('an organization that is not being viewed is not read: it paints what the account said here, or all but the hidden', async () => {
  const svc = service();
  svc.rows.set('org_A', { version: 2, added: ['acme'] });
  let away = true;
  const d = device(svc, world(), { deferred: () => away });
  await d.sync.sync();
  assert.deepEqual(svc.calls, []);
  assert.equal(d.sync.settled(), true);
  assert.deepEqual(list(d.sync.added()), ['acme', 'labs'], 'without anything seen here: all but the hidden');
  away = false;
  await d.sync.sync();
  assert.deepEqual(svc.calls, ['GET']);
  assert.deepEqual(list(d.sync.added()), ['acme']);
  assert.deepEqual(d.records.get('user_1:org_A')?.seen, ['acme']);
  // De vuelta sin verse: lo último que dijo la cuenta en este equipo, sin leer; un cambio de la persona sí se sube.
  away = true;
  const again = device(svc, world(), { deferred: () => away });
  for (const [k, r] of d.records) again.records.set(k, r);
  await again.sync.sync();
  assert.deepEqual(list(again.sync.added()), ['acme']);
  assert.deepEqual(svc.calls, ['GET']);
  again.sync.add('labs');
  await again.sync.sync();
  assert.ok(svc.calls.includes('PUT labs'), svc.calls.join(' '));
});


/** El borde por contexto: cada organización solo acepta sus propios workspaces (422 a los de otra). */
function perOrganization(owned: Record<string, string[]>) {
  const rows = new Map<string, { version: number; added: string[] }>();
  const calls: string[] = [];
  const transportOf = (org: string): AddedTransport => ({
    async get() { calls.push(`${org} GET`); return { status: 200, body: structuredClone(rows.get(org) ?? { version: 2, added: [] }) }; },
    async put(id) {
      calls.push(`${org} PUT ${id}`);
      if (!owned[org]?.includes(id)) return { status: 422, body: { code: 'workspace_not_in_organization' } };
      const r = rows.get(org) ?? { version: 2, added: [] };
      rows.set(org, { version: r.version + 1, added: r.added.includes(id) ? r.added : [...r.added, id] });
      return { status: 204 };
    },
    async remove(id) { calls.push(`${org} DELETE ${id}`); return { status: 204 }; },
    async seed() { return { status: 409, body: { code: 'already_initialized' } }; },
  });
  return { rows, calls, transportOf };
}

test('regression (2026-12-09): a refused add never enters the organization list, is kept as refused and is reported', async () => {
  const edge = perOrganization({ org_A: ['acme'], org_B: ['lfx', 'techweek'] });
  const records = new Map<string, AddedRecord>();
  const refusals: string[] = [];
  const everSeen = new Set<string>();
  const sync = createAddedSync({
    transport: edge.transportOf('org_B'),
    store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => { for (const id of r.seen ?? []) everSeen.add(id); records.set(k, structuredClone(r)); } },
    scope: () => ({ person: 'user_1', organization: 'org_B' }),
    available: () => [{ id: 'lfx' }, { id: 'techweek' }],
    shown: () => new Set(), hidden: () => new Set(),
    onRefused: (op) => void refusals.push(`${op.op} ${op.id} ${op.code}`),
    onChange: () => {}, schedule: () => {},
  });
  await sync.sync();
  sync.add('lfx');
  sync.add('acme');
  await sync.sync();
  assert.deepEqual(list(sync.added()), ['lfx'], 'the refused id does not paint');
  const saved = records.get('user_1:org_B');
  assert.deepEqual(saved?.seen, ['lfx']);
  assert.ok(!everSeen.has('acme'), 'an id of org_A never enters the list of org_B, not even for one round');
  assert.deepEqual(saved?.pending, []);
  assert.deepEqual(saved?.refused, [{ op: 'add', id: 'acme', code: 'workspace_not_in_organization' }], 'the refusal is kept, not dropped');
  assert.deepEqual(refusals, ['add acme workspace_not_in_organization']);
  assert.deepEqual(sync.refused(), [{ op: 'add', id: 'acme', code: 'workspace_not_in_organization' }]);
  sync.dismissRefused('acme');
  assert.deepEqual(sync.refused(), []);
});

test('an id that another organization owns is refused locally and never travels with this context', async () => {
  const edge = perOrganization({ org_A: ['fqgx1w8m'], org_B: ['rb95z099'] });
  const records = new Map<string, AddedRecord>();
  const sync = createAddedSync({
    transport: edge.transportOf('org_B'),
    store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => void records.set(k, structuredClone(r)) },
    scope: () => ({ person: 'user_1', organization: 'org_B' }),
    available: () => [{ id: 'rb95z099' }],
    owner: (id) => (id === 'fqgx1w8m' ? 'org_A' : id === 'rb95z099' ? 'org_B' : null),
    shown: () => new Set(), hidden: () => new Set(),
    onChange: () => {}, schedule: () => {},
  });
  await sync.sync();
  sync.add('fqgx1w8m');
  sync.add('rb95z099');
  await sync.sync();
  assert.ok(!edge.calls.includes('org_B PUT fqgx1w8m'), 'the foreign id is not sent');
  assert.deepEqual(records.get('user_1:org_B')?.seen, ['rb95z099']);
  assert.deepEqual(sync.refused().map((r) => [r.id, r.code]), [['fqgx1w8m', 'other_organization']]);
});

test('workspaces of an organization that is not the active one are added through their own context and list', async () => {
  const edge = perOrganization({ org_A: ['fqgx1w8m', '4pbfdw8w'], org_B: ['rb95z099', 'w9gedb7f', 'e3hs13gt'] });
  const records = new Map<string, AddedRecord>();
  const store = { read: (k: string) => structuredClone(records.get(k) ?? null), write: (k: string, r: AddedRecord) => void records.set(k, structuredClone(r)) };
  const catalogs: Record<string, string[]> = { org_A: ['fqgx1w8m', '4pbfdw8w'], org_B: ['rb95z099', 'w9gedb7f', 'e3hs13gt'] };
  const owner = (id: string) => Object.keys(catalogs).find((org) => catalogs[org].includes(id)) ?? null;
  const make = (org: string) => createAddedSync({
    transport: edge.transportOf(org), store, owner,
    scope: () => ({ person: 'user_1', organization: org }),
    available: () => catalogs[org].map((id) => ({ id })),
    shown: () => new Set(), hidden: () => new Set(), onChange: () => {}, schedule: () => {},
  });
  const active = make('org_A');
  const other = make('org_B');
  await Promise.all([active.sync(), other.sync()]);
  for (const id of ['rb95z099', 'w9gedb7f', 'e3hs13gt']) other.add(id);
  active.add('fqgx1w8m');
  await Promise.all([active.sync(), other.sync()]);
  assert.deepEqual(list(other.added()), ['e3hs13gt', 'rb95z099', 'w9gedb7f']);
  assert.deepEqual(list(active.added()), ['fqgx1w8m']);
  assert.deepEqual(edge.rows.get('org_B')?.added.sort(), ['e3hs13gt', 'rb95z099', 'w9gedb7f']);
  assert.deepEqual(records.get('user_1:org_B')?.seen?.sort(), ['e3hs13gt', 'rb95z099', 'w9gedb7f']);
  assert.deepEqual(records.get('user_1:org_A')?.seen, ['fqgx1w8m']);
  assert.ok(edge.calls.every((call) => !call.includes('PUT') || owner(call.split(' ').pop()!) === call.split(' ')[0]), 'every add travels with its own organization');
});

test('measured (2026-12-09): the one-time seed of an organization leaves out what this Mac hid, so only an explicit add can save it', async () => {
  // Lo medido en la Mac: LFX, TechWeek y Maayataan son de org_01M7VM; TechWeek y Maayataan estaban en `workspaces.hidden`.
  const rows = new Map<string, { version: number; added: string[] }>([['org_B', { version: 1, added: [] }]]);
  const calls: string[] = [];
  const transport: AddedTransport = {
    async get() { calls.push('GET'); return { status: 200, body: structuredClone(rows.get('org_B')!) }; },
    async put(id) { calls.push(`PUT ${id}`); const r = rows.get('org_B')!; rows.set('org_B', { version: r.version + 1, added: [...r.added, id] }); return { status: 204 }; },
    async remove(id) { calls.push(`DELETE ${id}`); return { status: 204 }; },
    async seed(added) { calls.push(`SEED ${[...added].sort().join(',')}`); rows.set('org_B', { version: 2, added: [...added] }); return { status: 204 }; },
  };
  const records = new Map<string, AddedRecord>();
  const sync = createAddedSync({
    transport, store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => void records.set(k, structuredClone(r)) },
    scope: () => ({ person: 'user_1', organization: 'org_B' }),
    available: () => [{ id: 'rb95z099' }, { id: 'w9gedb7f' }, { id: 'e3hs13gt' }],
    shown: () => new Set(['rb95z099', 'w9gedb7f', 'e3hs13gt']),
    hidden: () => new Set(['w9gedb7f', 'e3hs13gt']),
    onChange: () => {}, schedule: () => {},
  });
  await sync.sync();
  assert.deepEqual(rows.get('org_B')?.added, ['rb95z099'], 'the seed is why the web shows LFX and not the other two');
  assert.equal(sync.add('w9gedb7f'), true);
  await sync.sync();
  assert.ok(calls.includes('PUT w9gedb7f'), 'a hidden id still travels when the person adds it');
  assert.deepEqual(rows.get('org_B')?.added.sort(), ['rb95z099', 'w9gedb7f']);
});

test('an add without a scope yet is not queued and says so, instead of looking saved', async () => {
  const records = new Map<string, AddedRecord>();
  let scope: AddedScope | null = null;
  const sync = createAddedSync({
    transport: perOrganization({ org_B: ['w9gedb7f'] }).transportOf('org_B'),
    store: { read: (k) => structuredClone(records.get(k) ?? null), write: (k, r) => void records.set(k, structuredClone(r)) },
    scope: () => scope,
    available: () => [{ id: 'w9gedb7f' }],
    shown: () => new Set(), hidden: () => new Set(), onChange: () => {}, schedule: () => {},
  });
  assert.equal(sync.add('w9gedb7f'), false);
  assert.equal(records.size, 0, 'nothing was written as if it had been saved');
  scope = { person: 'user_1', organization: 'org_B' };
  assert.equal(sync.add('w9gedb7f'), true);
});
