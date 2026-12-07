import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contactDisplayName, contactSubIdentifier, conversationLabels, createInbox, matchesFilter, needsHuman } from '../src/inbox.ts';
import { connectionOf, createChannels } from '../src/channels.ts';
import { FEATURES, contextKey, decodeSelection, emptySelection, encodeSelection, toggleFeature } from '../src/customization.ts';

const session = { getToken: async () => 'user-token', unauthorized: async () => true };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
test('reads explicit account pages and rejects a response from another account', async () => {
  const requests: string[] = [];
  const api = createInbox(session, async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.method, undefined);
    assert.equal((init?.headers as Record<string,string>).Authorization, 'Bearer user-token');
    return response({ conversations: [{ id: 11, account_id: 2, ai_assistance: true }], hasMore: false });
  });
  assert.equal((await api.conversations(2, 30)).rows[0].account_id, 2);
  assert.match(requests[0], /account_id=2&limit=30&offset=30/);
  await assert.rejects(api.conversations(1), /invalid_scope/);
});
test('validates canonical account IDs and rejects conversation substitution', async () => {
  const api = createInbox(session, async url => String(url) === '/terminus/alpha-api/auth/profile' ? response({ user: { accounts: [{ id: 3, name: 'Account' }] } }) : response({ messages: [{ id: 8, conversation_id: 99, direction: 'outbound' }], hasMore: false }));
  assert.deepEqual(await api.accounts(), [{ id: 3, name: 'Account' }]);
  await assert.rejects(api.messages(3,7), /invalid_scope/);
  await assert.rejects(api.conversations(Number.NaN), /invalid_response/);
});
test('keeps the list fields Appv2 already sends and the account totals for the filters', async () => {
  const api = createInbox(session, async () => response({
    hasMore: true, total_assistance: 4, total_ai_disabled: 2,
    conversations: [{ id: 5, account_id: 2, ai_assistance: false, contact_name: '', active_provider: 'whatsapp_cloud', contact_phone: '5219991234567', last_message_at: '2026-10-29T15:42:00Z', assistance_requested_at: '2026-10-29T15:00:00Z', assistance_state: 'active', assist_status: { reason_code: 'loop' }, contact_ai_blocked: true, last_message_direction: 'inbound', last_message_sender_type: 'contact' }],
  }));
  const page = await api.conversations(2);
  assert.deepEqual(page.counts, { assistance: 4, aiDisabled: 2 });
  const row = page.rows[0];
  assert.equal(row.last_message_at, '2026-10-29T15:42:00Z');
  assert.equal(row.assist_reason, 'loop');
  assert.equal(row.contact_ai_blocked, true);
  assert.equal(contactDisplayName(row, 'Contacto'), '+521 999 123 4567');
  assert.deepEqual(conversationLabels(row), ['ai_paused_loop', 'human_required']);
});
test('labels and filters follow Appv2', () => {
  const base = { id: 1, account_id: 1, contact_name: 'Ana', channel_name: 'WhatsApp', last_message: '', ai_assistance: true, unread_count: 0 };
  assert.deepEqual(conversationLabels(base), []);
  assert.deepEqual(conversationLabels({ ...base, ai_assistance: false }), ['ai_off']);
  const answered = { ...base, assistance_state: 'abandoned', assistance_requested_at: 'x', last_message_direction: 'outbound', last_message_sender_type: 'human-agent' };
  assert.equal(needsHuman(answered), false);
  assert.equal(matchesFilter(answered, 'assistance'), true);
  assert.equal(matchesFilter({ ...base, ai_assistance: false, contact_ai_blocked: true }, 'ai_disabled'), false);
  assert.equal(matchesFilter({ ...base, ai_assistance: false, contact_ai_blocked: true }, 'ai_blocked'), true);
  assert.equal(contactSubIdentifier({ ...base, active_provider: 'web', contact_handle: '1329' }), null);
  assert.equal(contactSubIdentifier({ ...base, active_provider: 'messenger', contact_handle: '42' }), 'PSID 42');
  assert.equal(contactSubIdentifier({ ...base, active_provider: 'instagram', contact_handle: 'ana.mx' }), '@ana.mx');
});

// Merged from channels.test.ts
{
const session = (refresh = true) => ({ getToken: async () => 'jwt', unauthorized: async () => refresh });

test('connection follows the Appv2 credential contract, never the AI toggle', () => {
  assert.equal(connectionOf({ connection_status: 'active' }), 'connected');
  assert.equal(connectionOf({ connection_status: 'webhook_pending' }), 'connecting');
  assert.equal(connectionOf({ connection_status: 'revoked' }), 'disconnected');
  assert.equal(connectionOf({ connection_status: 'future_state' }), 'connected');
  assert.equal(connectionOf({ connected: false }), 'disconnected');
  assert.equal(connectionOf({}), 'untracked');
});

test('list keeps only public fields, hides archived/deleted and retries one 401', async () => {
  const calls: string[] = [];
  let first = true;
  const request = (async (url: string) => {
    calls.push(url);
    if (first) { first = false; return new Response('', { status: 401 }); }
    return Response.json({ channels: [
      { id: 1, account_id: 7, name: 'Ventas', provider: 'whatsapp', identity: '+52 55', active: true, connection_status: 'active', token: 'SECRET' },
      { id: 2, name: null, provider: 'web', active: false, archived: true },
      { id: 3, name: 'Old', provider: 'instagram', active: true, deleted: true },
    ] });
  }) as typeof fetch;
  const rows = await createChannels(session(), request).list();
  assert.deepEqual(calls, ['/terminus/alpha-api/api/channels', '/terminus/alpha-api/api/channels']);
  assert.deepEqual(rows, [{ id: 1, account_id: 7, name: 'Ventas', provider: 'whatsapp', identity: '+52 55', active: true, connection: 'connected' }]);
  assert.equal(JSON.stringify(rows).includes('SECRET'), false);
});

test('denied and malformed answers fail instead of looking empty', async () => {
  await assert.rejects(createChannels(session(false), (async () => new Response('', { status: 403 })) as typeof fetch).list(), /HTTP 403/);
  await assert.rejects(createChannels(session(), (async () => Response.json({ items: [] })) as typeof fetch).list(), /invalid_response/);
  await assert.rejects(createChannels(session(), (async () => Response.json({ channels: [{ id: 'x', active: true }] })) as typeof fetch).list(), /invalid_response/);
});
}

// Merged from customization.test.ts
{
test('preferences start empty, opt in explicitly and retain only unique eligible IDs in canonical order', () => {
  let state = emptySelection();
  assert.deepEqual(state.enabled, []);
  state = toggleFeature(toggleFeature(state, 'broadcasts'), 'inbox');
  assert.deepEqual(state.enabled, ['inbox', 'broadcasts']);
  assert.equal(toggleFeature(state, 'contacts'), state);
  assert.equal(toggleFeature(state, '__proto__'), state);
  assert.deepEqual(decodeSelection(encodeSelection(state)).enabled, state.enabled);
  assert.deepEqual(toggleFeature(state, 'inbox').enabled, ['broadcasts']);
  assert.deepEqual(decodeSelection('{"version":1,"enabled":["inbox","inbox"]}').enabled, []);
});

test('future preferences never enable features or get rewritten by this version', () => {
  for (const raw of ['{"version":2,"enabled":["inbox"]}', '{"enabled":["inbox"]}', ' '.repeat(4097)]) {
    const state = decodeSelection(raw);
    assert.deepEqual(state.enabled, []);
    assert.equal(toggleFeature(state, 'inbox'), state);
    assert.equal(encodeSelection(state), null);
  }
});

test('corruption cannot enable arbitrary features or change unrelated preferences', () => {
  for (const raw of ['null', '[]', 'false', '{broken', '{"version":1,"enabled":{}}', '{"version":1,"enabled":["contacts"]}', '{"version":1,"enabled":["inbox",4]}', JSON.stringify({version:1,enabled:Array(9).fill('inbox')})]) assert.deepEqual(decodeSelection(raw).enabled, []);
});

test('identity, workspace and space are explicit, collision-free and bounded', () => {
  const scope={user:'u',workspace:'w',space:'s'};
  const key=contextKey(scope);
  assert.ok(key);
  for (const change of [{user:'other'},{workspace:'other'},{space:'other'}]) assert.notEqual(contextKey({...scope,...change}),key);
  assert.notEqual(contextKey({user:'a/b',workspace:'c',space:'d'}),contextKey({user:'a',workspace:'b/c',space:'d'}));
  for (const user of [null,undefined,'',' ','u\n','x'.repeat(257)]) assert.equal(contextKey({...scope,user}),null);
});

}
