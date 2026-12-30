import assert from 'node:assert/strict';
import test from 'node:test';
import { RelaySession, type SocketLike } from '../src/queries/relay.ts';
const turn = () => new Promise(resolve => setImmediate(resolve));
function setup(protocol = 'danil.machine-session.v1', lifetime?: number) {
  const sockets: Array<SocketLike & { protocol: string; protocols?: string[]; sent: string[]; closed: boolean }> = [];
  let tickets = 0;
  let revoked = false;
  const session = new RelaySession({ endpoint: 'wss://connect.danil.ai', computerId: 'm', getAdmission: async () => ({
    url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: `ticket-${++tickets}`, protocol: 'danil.machine-session.v1',
    ...(lifetime ? { session_expires_at: new Date(Date.now() + lifetime).toISOString() } : {}),
  }), onUnauthorized: () => { revoked = true; } }, (_url, protocols) => {
    const socket = { protocol, protocols, readyState: 1, onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as string[], closed: false, send(data: string) { this.sent.push(data); }, close() { this.closed = true; },
    };
    sockets.push(socket); return socket;
  });
  session.start();
  return { session, sockets, tickets: () => tickets, revoked: () => revoked };
}
test('4005 reconnects with a fresh ticket; revocation stops and requests a context refresh', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = setup(); t.after(() => app.session.close());
  await turn(); app.sockets[0].onopen?.({});
  app.sockets[0].onclose?.({ code: 4005, reason: 'session_expired' });
  t.mock.timers.tick(500); await turn();
  assert.equal(app.tickets(), 2);
  app.sockets[1].onopen?.({});
  app.sockets[1].onclose?.({ code: 4003 });
  t.mock.timers.tick(2000); await turn();
  assert.equal(app.tickets(), 2);
  assert.equal(app.revoked(), true);
});

test('during a ticket handover the old socket keeps answering, an answered call is not resent, and close() closes both', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const app = setup('danil.machine-session.v1', 1000); t.after(() => app.session.close());
  await turn(); app.sockets[0].onopen?.({});
  const answered = app.session.call('a', 'list_projects', 'w', null, {});
  const waiting = app.session.call('b', 'list_projects', 'w', null, {});
  t.mock.timers.tick(950); await turn();
  assert.equal(app.sockets.length, 2, 'the new ticket opens a second socket');
  // The relay answers on the old socket before the new one opens: the answer arrives.
  app.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'a', value: 1 }) });
  assert.deepEqual((await answered).value, 1);
  app.sockets[1].onopen?.({});
  assert.equal(app.sockets[0].closed, true);
  const resent = app.sockets[1].sent.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'call').map(frame => frame.id);
  assert.deepEqual(resent, ['b'], 'only the unanswered call moves to the new socket');
  app.sockets[1].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'b', value: 2 }) });
  assert.deepEqual((await waiting).value, 2);
});

for (const code of [4003, 4008]) test(`a ${code} on the live socket during a handover stops the session, cancels the pending socket and never promotes it`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const app = setup('danil.machine-session.v1', 1000); t.after(() => app.session.close());
  await turn(); app.sockets[0].onopen?.({});
  t.mock.timers.tick(950); await turn();
  assert.equal(app.sockets.length, 2, 'handover in progress');
  app.session.subscribe?.(0);
  app.sockets[0].onclose?.({ code });
  assert.equal(app.revoked(), true, 'asks to reread /v1/machines');
  assert.equal(app.sockets[1].closed, true, 'the pending socket is cancelled');
  app.sockets[1].onopen?.({});
  assert.equal(app.session.connected(), false, 'never promoted');
  const late = app.session.call('late', 'list_projects', 'w', null, {}).catch(error => error);
  t.mock.timers.tick(10_000); await turn();
  assert.equal(app.tickets(), 2, 'no new ticket after revocation');
  assert.equal(app.sockets.length, 2, 'no reconnection');
  assert.deepEqual(app.sockets[1].sent, [], 'the cancelled socket sends no subscribe nor call');
  assert.ok(app.sockets[0].sent.every(frame => JSON.parse(frame).id !== 'late'), 'a call after revocation does not go out');
  assert.equal((await late)?.code, 'app_unavailable');
});

test('new subscriptions, zero checkpoints and new runtimes admit their own first page and equal text', async t => {
  const app = setup(); t.after(() => app.session.close());
  const seen: { cursor: number | null; replay?: boolean; replayId?: string }[] = [];
  app.session.onEvents(page => seen.push(page));
  app.session.subscribe(null); await turn(); app.sockets[0].onopen?.({});
  const page = (cursor: number, runtime = 'runtime-one', gap = false) => app.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'events', runtime, cursor, gap, replay: false, events: [{ name: 'chat', payload: { text: 'same legitimate text' } }] }) });
  page(0); page(0); page(1);
  app.session.subscribe(1); page(1); page(2); page(0, 'runtime-two', true); page(1, 'runtime-two');
  assert.deepEqual(seen.map(item => item.cursor), [0, 1, 1, 2, 0, 1]);
  assert.equal(seen[2].replay, true); assert.notEqual(seen[0].replayId, seen[2].replayId);
});

test('unverifiable pages and gap or error facts are delivered without replacing the complete checkpoint', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = setup(); t.after(() => app.session.close());
  const seen: { gap?: boolean; error?: unknown }[] = []; app.session.onEvents(page => seen.push(page));
  app.session.subscribe(null); await turn(); app.sockets[0].onopen?.({});
  const page = (fields: object) => app.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'events', replay: false, events: [], ...fields }) });
  page({ cursor: 10, runtime: 'runtime-one' });
  page({ cursor: 9 }); page({ cursor: null, runtime: 'runtime-one' });
  page({ cursor: 9, runtime: 'runtime-one', gap: true }); page({ cursor: 9, runtime: 'runtime-one', gap: false, error: { code: 'io' } });
  page({ cursor: 10, runtime: 'runtime-one' });
  app.sockets[0].onclose?.({ code: 1006 }); t.mock.timers.tick(2000); await turn(); app.sockets[1].onopen?.({});
  const subscribe = app.sockets[1].sent.map(frame => JSON.parse(frame)).find(frame => frame.type === 'subscribe');
  assert.equal(seen.length, 5); assert.equal(subscribe.after, 10);
  assert.equal(seen[4].gap, false, 'a failed poll is not evidence that journal output was lost');
  assert.deepEqual(seen[4].error, { code: 'io' });
});

test('finite recovery paints one journal delivery and does not classify subsequent live output as replay', async t => {
  const app = setup(); t.after(() => app.session.close());
  const pages: import('../src/relay.ts').EventsPage[] = [];
  app.session.onEvents(page => pages.push(page)); app.session.subscribe(0);
  await turn(); app.sockets[0].onopen?.({});
  const send = (cursor: number, complete: boolean, events: number[]) => app.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'events', runtime: 'rt', cursor, replay: true,
    recovery: { id: 'server-epoch', through: 9, complete }, events: events.map(seq => ({ seq, name: 'chat', payload: { text: 'same content' } })) }) });
  send(3, false, [1, 2, 3]); send(6, false, []); assert.equal(pages.length, 0);
  send(9, true, [7, 8, 9]); assert.equal(pages.length, 1); assert.equal(pages[0].replay, true);
  assert.deepEqual(pages[0].events?.map(event => event.seq), [1, 2, 3, 7, 8, 9]);
  app.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'events', runtime: 'rt', cursor: 10, replay: false, events: [{ seq: 10, name: 'chat', payload: { text: 'same content' } }] }) });
  assert.equal(pages[1].replay, false); assert.equal(pages[1].events?.length, 1);
  const subscribe = app.sockets[0].sent.map(frame => JSON.parse(frame)).find(frame => frame.type === 'subscribe');
  assert.equal(subscribe.recovery, 1);
});

test('onClose fires once when a ticket session closes terminally (4001/4003/4008)', async t => {
  for (const code of [4001, 4003, 4008]) {
    const app = setup();
    t.after(() => app.session.close());
    let closed = 0;
    app.session.onClose(() => { closed += 1; });
    await turn();
    app.sockets[0].onopen?.({});
    app.sockets[0].onclose?.({ code });
    assert.equal(closed, 1, `onClose fires once on ${code}`);
    app.session.close();
    assert.equal(closed, 1, 'subsequent close() is idempotent');
  }
});

test('retry(admission) discards prefetched ticket when already connected and replaces a CONNECTING socket directly', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sockets: Array<SocketLike & { protocol: string; protocols?: string[]; sent: string[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    getAdmission: async () => {
      tickets += 1;
      return { url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: `ticket-${tickets}`, protocol: 'danil.machine-session.v1' };
    },
  }, (_url, protocols) => {
    const socket = {
      protocol: 'danil.machine-session.v1', protocols, readyState: 0,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as string[], closed: false,
      send(data: string) { this.sent.push(data); },
      close() { this.closed = true; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].readyState, 0);

  // While socket 0 is still CONNECTING, a wake admission replaces it directly rather than running a handover.
  assert.equal(session.retry({ url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: 'wake-ticket', protocol: 'danil.machine-session.v1' }), true);
  await turn();
  assert.equal(sockets[0].closed, true, 'pending CONNECTING socket is replaced immediately');
  assert.equal(sockets.length, 2);
  assert.deepEqual(sockets[1].protocols, ['danil.machine-session.v1', 'ticket.wake-ticket']);

  // Once connected, retry(admission) must NOT retain a stale ticket for a future reconnect.
  sockets[1].readyState = 1;
  sockets[1].onopen?.({});
  assert.equal(session.retry({ url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: 'stale-ticket', protocol: 'danil.machine-session.v1' }), true);
  sockets[1].onclose?.({ code: 1006 });
  t.mock.timers.tick(2000);
  await turn();
  assert.equal(sockets.length, 3);
  assert.equal(tickets, 2, 'reconnect requests a fresh ticket instead of reusing the discarded one');
  assert.deepEqual(sockets[2].protocols, ['danil.machine-session.v1', 'ticket.ticket-2']);
});

test('retry(admission) hands over an open offline-mirror socket (stopped/starting) and discards stale tickets once online', async t => {
  const sockets: Array<SocketLike & { protocol: string; protocols?: string[]; sent: string[]; closed: boolean }> = [];
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    getAdmission: async () => ({ url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: 'mirror-ticket', protocol: 'danil.machine-session.v1' }),
  }, (_url, protocols) => {
    const socket = {
      protocol: 'danil.machine-session.v1', protocols, readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as string[], closed: false,
      send(data: string) { this.sent.push(data); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'state', state: 'stopped' }) });
  assert.equal(session.state(), 'stopped');

  // Offline mirror socket is OPEN with state="stopped": a fresh wake admission MUST trigger handover.
  assert.equal(session.retry({ url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: 'wake-online', protocol: 'danil.machine-session.v1' }), true);
  await turn();
  assert.equal(sockets.length, 2, 'wake admission opens handover socket instead of being discarded');
  assert.deepEqual(sockets[1].protocols, ['danil.machine-session.v1', 'ticket.wake-online']);

  sockets[1].onopen?.({});
  assert.equal(sockets[0].closed, true, 'old offline-mirror socket closes after handover opens');
  sockets[1].onmessage?.({ data: JSON.stringify({ type: 'state', state: 'online' }) });
  assert.equal(session.state(), 'online');

  // Once online, a duplicate admission is discarded without opening another socket.
  assert.equal(session.retry({ url: 'wss://connect.danil.ai/v1/machines/m/session', ticket: 'duplicate-ticket', protocol: 'danil.machine-session.v1' }), true);
  await turn();
  assert.equal(sockets.length, 2, 'online session discards redundant admission');
});

test('workspace_forbidden renews admission once in-channel, coalesces concurrent calls, and retries each once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; protocols?: string[]; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    renewInChannel: () => true,
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, (_url, protocols) => {
    const socket = {
      protocol: 'danil.machine-session.v1', protocols, readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});
  assert.equal(tickets, 1);

  const first = session.call('c1', 'list_projects', 'ws_new', null, {});
  const second = session.call('c2', 'list_sessions', 'ws_new', null, {});
  assert.deepEqual(sockets[0].sent.filter(f => f.type === 'call').map(f => f.id), ['c1', 'c2']);

  // Both concurrent calls hit workspace_forbidden before engine execution.
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'c1', error: { code: 'workspace_forbidden' } }) });
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'c2', error: { code: 'workspace_forbidden' } }) });
  await turn();
  await turn();

  // Exactly one fresh ticket requested and sent over the same socket via `auth`.
  assert.equal(tickets, 2, 'concurrent workspace_forbidden calls coalesce into one ticket');
  assert.equal(sockets.length, 1, 'no reconnect when in-channel renewal is enabled');
  const auths = sockets[0].sent.filter(f => f.type === 'auth');
  assert.equal(auths.length, 1);
  assert.equal(auths[0].ticket, 'ticket-2');

  // Relay confirms refreshed admission -> both calls are resent once on the same socket.
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  await turn();
  await turn();

  assert.deepEqual(sockets[0].sent.filter(f => f.type === 'call').map(f => f.id), ['c1', 'c2', 'c1', 'c2']);
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'c1', value: ['p1'] }) });
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'c2', value: ['s1'] }) });
  assert.deepEqual((await first).value, ['p1']);
  assert.deepEqual((await second).value, ['s1']);
});

test('workspace_forbidden never loops when access is genuinely denied after one renewal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    renewInChannel: () => true,
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});

  const call = session.call('denied-1', 'list_projects', 'ws_other', null, {});
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'denied-1', error: { code: 'workspace_forbidden' } }) });
  await turn();
  await turn();
  assert.equal(tickets, 2);
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  await turn();
  await turn();
  assert.deepEqual(sockets[0].sent.filter(f => f.type === 'call').map(f => f.id), ['denied-1', 'denied-1']);

  // Second workspace_forbidden must reject immediately with zero further renewals or retries.
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'denied-1', error: { code: 'workspace_forbidden' } }) });
  await assert.rejects(call, (e: { code?: string }) => e.code === 'workspace_forbidden');
  await turn();
  assert.equal(tickets, 2, 'no second renewal');
  assert.equal(sockets[0].sent.filter(f => f.type === 'call').length, 2, 'no second retry');
});

test('workspace_forbidden falls back to single handover when in-channel renewal is unavailable without duplicating the call', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});

  const call = session.call('ho-1', 'list_projects', 'ws_new', null, {});
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'ho-1', error: { code: 'workspace_forbidden' } }) });
  await turn();
  await turn();
  assert.equal(tickets, 2);
  assert.equal(sockets.length, 2, 'handover socket opened');

  sockets[1].onopen?.({});
  await turn();
  await turn();
  assert.equal(sockets[0].closed, true);
  assert.deepEqual(sockets[1].sent.filter(f => f.type === 'call').map(f => f.id), ['ho-1'], 'resent exactly once on handover socket');
  sockets[1].onmessage?.({ data: JSON.stringify({ type: 'result', id: 'ho-1', value: 'ok' }) });
  assert.equal((await call).value, 'ok');
});

test('refreshAdmission() proactively renews open sessions in-channel so subsequent calls succeed immediately', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    renewInChannel: () => true,
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});
  assert.equal(tickets, 1);

  const refreshing = session.refreshAdmission();
  await turn();
  await turn();
  assert.equal(tickets, 2);
  const auths = sockets[0].sent.filter(f => f.type === 'auth');
  assert.equal(auths.length, 1);
  assert.equal(auths[0].ticket, 'ticket-2');

  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  assert.equal(await refreshing, true);
});

test('concurrent refreshAdmission() during in-flight periodic renewAdmission serializes auth, avoids stale ticket, and leaks no reopen timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  let releasePeriodicTicket: (() => void) | null = null;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    renewInChannel: () => true,
    getAdmission: async () => {
      const n = ++tickets;
      if (n === 2) {
        await new Promise<void>(resolve => { releasePeriodicTicket = resolve; });
      }
      return {
        url: 'wss://connect.danil.ai/v1/machines/m/session',
        ticket: `ticket-${n}`,
        protocol: 'danil.machine-session.v1',
        session_expires_at: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});
  assert.equal(tickets, 1);

  // Advance timer to trigger periodic renewAdmission (margin = 6s on 60s expiry -> fires at 54s).
  t.mock.timers.tick(55_000);
  await turn();
  assert.equal(tickets, 2, 'periodic renewal requested ticket-2');
  assert.ok(releasePeriodicTicket, 'periodic renewal is awaiting getAdmission');

  // While periodic renewal (ticket-2, minted BEFORE workspace change) is in flight,
  // caller requests refreshAdmission() explicitly.
  let refreshResolved: boolean | null = null;
  const refreshPromise = session.refreshAdmission().then(ok => {
    refreshResolved = ok;
    return ok;
  });
  // A second concurrent refreshAdmission() must coalesce with the queued one.
  const refreshPromise2 = session.refreshAdmission();
  await turn();
  assert.equal(tickets, 2, 'does not overlap a second getAdmission while periodic renewal is in flight');
  assert.equal(sockets[0].sent.filter(f => f.type === 'auth').length, 0);

  // Periodic ticket-2 arrives and sends { type: "auth", ticket: "ticket-2" }.
  releasePeriodicTicket!();
  await turn();
  await turn();
  assert.deepEqual(
    sockets[0].sent.filter(f => f.type === 'auth').map(f => f.ticket),
    ['ticket-2'],
    'only one auth frame in flight',
  );

  // Relay confirms periodic ticket-2: MUST NOT resolve refreshAdmission() with stale ticket-2;
  // instead it must immediately chain ticket-3.
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  await turn();
  await turn();
  assert.equal(refreshResolved, null, 'refreshAdmission() must not settle prematurely on stale periodic ticket-2');
  assert.equal(tickets, 3, 'chained fresh ticket-3 after periodic renewal completed');
  assert.deepEqual(
    sockets[0].sent.filter(f => f.type === 'auth').map(f => f.ticket),
    ['ticket-2', 'ticket-3'],
  );

  // Relay confirms fresh ticket-3: both explicit refresh callers resolve true.
  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  assert.equal(await refreshPromise, true);
  assert.equal(await refreshPromise2, true);

  // No leaked waiting timer triggers a spurious reopen after ADMISSION_RENEW_WAIT (10s).
  t.mock.timers.tick(15_000);
  await turn();
  assert.equal(sockets.length, 1, 'no spurious reopen from leaked timer');
});

test('concurrent refreshAdmission() calls share single-flight getAdmission and auth frame', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    renewInChannel: () => true,
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});
  assert.equal(tickets, 1);

  const p1 = session.refreshAdmission();
  const p2 = session.refreshAdmission();
  await turn();
  await turn();
  assert.equal(tickets, 2, 'single getAdmission call');
  assert.deepEqual(sockets[0].sent.filter(f => f.type === 'auth').map(f => f.ticket), ['ticket-2']);

  sockets[0].onmessage?.({ data: JSON.stringify({ type: 'auth', expires_at: new Date(Date.now() + 300_000).toISOString() }) });
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
});

test('refreshAdmission() always settles false if reopen fails or session pauses mid-handover', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets: Array<SocketLike & { protocol: string; sent: Record<string, unknown>[]; closed: boolean }> = [];
  let tickets = 0;
  const session = new RelaySession({
    endpoint: 'wss://connect.danil.ai',
    computerId: 'm',
    getAdmission: async () => ({
      url: 'wss://connect.danil.ai/v1/machines/m/session',
      ticket: `ticket-${++tickets}`,
      protocol: 'danil.machine-session.v1',
      session_expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
  }, () => {
    const socket = {
      protocol: 'danil.machine-session.v1', readyState: 1,
      onopen: null, onclose: null, onmessage: null, onerror: null,
      sent: [] as Record<string, unknown>[], closed: false,
      send(data: string) { this.sent.push(JSON.parse(data)); },
      close() { this.closed = true; this.readyState = 3; },
    };
    sockets.push(socket);
    return socket;
  });
  t.after(() => session.close());

  session.start();
  await turn();
  sockets[0].onopen?.({});

  const refreshing = session.refreshAdmission();
  await turn();
  assert.equal(sockets.length, 2, 'handover socket opened');
  // Pausing mid-handover must settle the refresh promise to false rather than hanging.
  session.pause();
  assert.equal(await refreshing, false);
});



