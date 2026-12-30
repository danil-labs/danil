import assert from 'node:assert/strict';
import test from 'node:test';
import idl from "jsdom/lib/generated/idl/utils.js";
import { relay } from '../helpers/fake-relay.mjs';
import { boot } from '../helpers/jsdom-app.mjs';
import { RESPONSES } from '../helpers/mount-guard.mjs';

const origin = new URL(process.env.DANIL_WEB_API_ORIGIN).origin;
const webBase = (process.env.DANIL_WEB_BASE ?? '/terminus/').replace(/^\/+|\/+$/g, '');
const returnTo = webBase ? `http://localhost/${webBase}/` : 'http://localhost/';
async function until(read) {
  const deadline = Date.now() + 8000;
  while (!read()) {
    if (Date.now() > deadline) throw new Error('Window condition timed out');
    await new Promise(resolve => setTimeout(resolve, 15));
  }
}

import { installSessionsEdge } from '../helpers/web-sessions-edge.mjs';

installSessionsEdge();

async function open(t, ...args) {
  const app = await boot(...args);
  t.after(() => app.w.dispatchEvent(new app.w.Event('pagehide')));
  return app;
}

test('identity and workspaces mount the real window without any compute or relay request', async t => {
  const calls = [];
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(url.pathname);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    assert.equal(url.origin, origin);
    assert.equal(init.credentials, 'include');
    assert.equal(new Headers(init.headers).has('authorization'), false);
    if (url.pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }, { id: '12', org: 'org_A', name: 'Beta', role: 'owner' }], next_cursor: null });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const sockets = [];
  const app = await open(t, 'listo', 'edge-window-no-compute', {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = class { constructor(url) { sockets.push(url); throw new Error('No relay is approved'); } };
    globalThis.WebSocket = w.WebSocket;
  } });
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  await until(() => app.w.document.querySelector('[data-danil-foot]'));
  assert.ok(app.w.document.querySelector('[data-machines-unavailable]'));
  assert.ok(calls.every(path => [
    '/v1/identity/me', '/v1/workspaces', '/v1/capabilities', '/v1/identity/organizations', '/v1/machines',
    '/v1/identity/sessions/catalog', '/v1/workspaces/preferences', '/v1/credits/balance', '/v1/extensions/resolved',
  ].includes(path)), calls.join(', '));
  assert.deepEqual(sockets, []);
  assert.deepEqual(app.failures, []);
});

test('the window mounts against an edge that has no /v1/compute and announces machines, and talks only /v1/machines', async t => {
  const calls = [];
  const fake = relay();
  const MACHINE = { machine_id: 'm1', name: 'Danil', state: 'running', connection: 'connected' };
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname.startsWith('/v1/compute')) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: ['machines', 'machines.start', 'machines.session', 'workspaces'].map(name => ({ name, version: 1, status: 'available' })) });
    if (url.pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/machines') return Response.json({ items: [MACHINE], next_cursor: null });
    if (url.pathname === '/v1/machines/m1/tickets') return Response.json({ ticket: 'one-use', url: 'wss://connect.danil.ai/v1/machines/m1/session', expires_at: '2099-01-01T00:00:00Z' });
    if (url.pathname === '/v1/identity/organizations') return new Response(null, { status: 404 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'edge-machines-mvp-v1', {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = fake.Socket;
    globalThis.WebSocket = fake.Socket;
  } });
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  await until(() => fake.calls.some(c => c.command === 'workspaces_startup' || c.command === 'list_workspaces'));
  assert.ok(calls.includes('GET /v1/machines'));
  assert.ok(calls.includes('POST /v1/machines/m1/tickets'));
  assert.ok(!calls.some(path => path.includes('/v1/compute')), calls.join(', '));
  assert.equal(app.w.document.querySelector('[data-machines-unavailable]'), null);
  assert.deepEqual(app.failures, []);
});


test('machines 404 shows the cloud as unavailable, retries by itself and never falls back to «This computer»', async t => {
  const calls = [];
  const fake = relay();
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: ['machines', 'machines.start', 'machines.session', 'workspaces'].map(name => ({ name, version: 1, status: 'available' })) });
    if (url.pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    if (url.pathname === '/v1/machines') return new Response(null, { status: 404 });
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'machines-404', {}, undefined, {}, { web: true, beforeImport(w) { w.WebSocket = fake.Socket; globalThis.WebSocket = fake.Socket; } });
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  await until(() => app.w.document.querySelector('[data-machines-unavailable]'));
  await until(() => calls.filter(call => call === 'GET /v1/machines').length >= 2);
  const notice = app.w.document.querySelector('[data-machines-unavailable]').textContent;
  assert.ok(!/This computer|Este equipo|Este Mac|This Mac/.test(app.w.document.body.textContent), `the window names a local computer: ${app.w.document.body.textContent}`);
  assert.match(notice, /Machines unavailable|Máquinas no disponibles/);
  assert.deepEqual(app.failures, []);
});

test('a 403 from identity on the first mount keeps loading and retries by itself until the profile arrives', async t => {
  const calls = [];
  let meCalls = 0;
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') {
      meCalls++;
      if (meCalls === 1) return new Response(JSON.stringify({ code: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/problem+json' } });
      return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    }
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'first-mount-403', {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = class { constructor() { throw new Error('No relay is approved'); } };
    globalThis.WebSocket = w.WebSocket;
  } });
  const gate = () => app.w.document.querySelector('[data-web-gate]');
  await until(() => meCalls >= 1);
  assert.equal(gate(), null, 'no blocking screen while identity is retried');
  assert.equal(app.w.document.querySelector('[data-web-auth]'), null, 'no sign-in while the session is checked');
  assert.equal(app.w.document.querySelector('[role="alert"]'), null, 'no fatal access error on the first mount');
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  assert.ok(meCalls >= 2, 'identity was read again without the person asking');
  assert.equal(gate(), null);
  assert.ok(calls.includes('GET /v1/identity/me'));
  assert.deepEqual(app.failures, []);
});

for (const status of [401, 403, 503]) test(`identity HTTP ${status} stays distinct before mounting a machine`, async t => {
  const calls = [];
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(url.pathname);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    assert.equal(url.pathname, '/v1/identity/me');
    assert.equal(init.credentials, 'include');
    return new Response(null, { status });
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', `window-denied-${status}`, {}, undefined, { 'danil.web.previous.11.tasks': 'private' }, { web: true });
  const selector = status === 401 ? 'a[href*="/v1/identity/login"]' : '[data-web-loading]';
  await until(() => app.w.document.querySelector(selector));
  assert.equal(app.w.document.querySelector('[data-sidebar-header]'), null);
  assert.ok(calls.includes('/v1/capabilities'));
  assert.ok(calls.includes('/v1/identity/me'));
  assert.equal(app.w.localStorage.getItem('danil.web.previous.11.tasks'), status === 401 ? null : 'private');
  // identity contesta dos veces antes de dar la sesión por terminada.
  if (status === 401) assert.deepEqual([...calls].sort(), ['/v1/capabilities', '/v1/identity/me', '/v1/identity/me']);
  else {
    // 403/503 en el primer montaje no son fatales: sigue la carga y se reintenta solo.
    assert.equal(app.w.document.querySelector('[role="alert"]'), null);
    assert.equal(app.w.document.querySelector('[data-web-gate]'), null);
    assert.equal(app.w.document.querySelector('[data-web-auth]'), null);
    assert.equal(app.w.document.querySelector('a[href*="/login"]'), null);
    await until(() => calls.filter(path => path === '/v1/identity/me').length >= 2);
  }
  assert.deepEqual(app.failures, []);
});

test('a window without a session shows the sign-in screen and its button goes to /v1/identity/login', async t => {
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return new Response(null, { status: 401 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'window-original-signin', {}, undefined, {}, { web: true });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-auth="workos"]'));
  const screen = doc.querySelector('[data-web-auth="workos"]');
  assert.equal(screen.querySelector('h1').getAttribute('aria-label'), 'Danil');
  // Solo marca y botón: crear cuenta y recuperar el acceso están en AuthKit.
  assert.ok(!screen.textContent.includes('Microsoft'), screen.textContent);
  // El ejemplo es una ilustración: nada suyo recibe el foco ni llega al lector de pantalla.
  assert.ok(screen.querySelector('[data-entry-example]').hasAttribute('inert'));
  // P6: cualquiera puede darse de alta; nada de pedir acceso.
  assert.equal(screen.querySelector('[data-access-request]'), null);
  assert.ok(!screen.textContent.includes('Solicitar acceso'), screen.textContent);
  assert.ok(!screen.textContent.includes('hola@danil.ai'), screen.textContent);
  assert.equal(screen.querySelector('[aria-busy]'), null);
  const go = [...screen.querySelectorAll('a')].find(a => a.textContent === 'Iniciar sesión');
  assert.ok(go, 'the «Iniciar sesión» button');
  const target = new URL(go.href);
  assert.equal(`${target.origin}${target.pathname}`, `${origin}/v1/identity/login`);
  assert.equal(new URL(target.searchParams.get('return_to')).origin, app.w.location.origin);
  // Nothing of the minimal platform entry is left on the way in.
  assert.equal(doc.querySelector('[data-web-gate]'), null);
  assert.equal(doc.querySelector('[data-platform-session]'), null);
  assert.equal(doc.querySelector('[data-sidebar-header]'), null);
  assert.deepEqual(app.failures, []);
});

test('an authenticated session with no workspaces mounts the window without the plan empty state or compute', async t => {
  const calls = [];
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(url.pathname);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [], next_cursor: null });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'empty-cloud-workspaces', {}, undefined, {}, { web: true });
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  assert.equal(app.w.document.querySelector('[data-web-gate]'), null);
  assert.ok(!app.w.document.body.textContent.includes('No tienes nada'));
  assert.ok(!calls.some(path => path.startsWith('/v1/compute')));
  assert.deepEqual(app.failures, []);
});

// P2 de la revisión: la espera del primer montaje tiene salida, y agotada deja «Reintentar» y «Cerrar sesión».
for (const end of ['sign out', 'exhausted']) test(`identity retried on the first mount offers a way out (${end})`, async t => {
  const realTimeout = globalThis.setTimeout;
  // Los ocho reintentos tardan unos dos minutos: aquí cada espera larga dura un instante.
  if (end === 'exhausted') globalThis.setTimeout = (run, ms, ...rest) => realTimeout(run, ms >= 1000 ? 5 : ms, ...rest);
  t.after(() => { globalThis.setTimeout = realTimeout; });
  let meCalls = 0;
  const calls = [];
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') { meCalls++; return new Response(JSON.stringify({ code: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/problem+json' } }); }
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/identity/logout') return new Response(null, { status: 204 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', `first-mount-way-out-${end.length}`, {}, undefined, {}, { web: true });
  const doc = app.w.document;
  if (end === 'sign out') {
    await until(() => doc.querySelector('[data-web-loading] [data-web-sign-out]'));
    assert.equal(doc.querySelector('[data-web-auth]'), null);
    doc.querySelector('[data-web-loading] [data-web-sign-out]').click();
    await until(() => doc.querySelector('a[href*="/v1/identity/login"]'));
    assert.ok(calls.includes('POST /v1/identity/logout'));
  } else {
    await until(() => doc.querySelector('[data-web-gate] [role="alert"]'));
    assert.ok(meCalls >= 8, 'every first-mount attempt, then the error');
    assert.ok([...doc.querySelectorAll('[data-web-gate] button')].some(b => /Reintentar|Retry/.test(b.textContent)), 'retry is offered');
    assert.ok(doc.querySelector('[data-web-gate] [data-web-sign-out]'), 'sign out is offered');
  }
  assert.deepEqual(app.failures, []);
});

test('sign out stays active and stable through the retries, and a click during a read cancels and signs out', async t => {
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) => realTimeout(run, ms >= 1000 ? 150 : ms, ...rest);
  t.after(() => { globalThis.setTimeout = realTimeout; });
  let meCalls = 0;
  let hold = false;
  let release;
  const calls = [];
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') {
      meCalls++;
      if (hold) await new Promise(resolve => { release = resolve; });
      return hold ? Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] })
        : new Response(JSON.stringify({ code: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/problem+json' } });
    }
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/identity/logout') return new Response(null, { status: 204 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'loading-sign-out-stable', {}, undefined, {}, { web: true });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-loading] [data-web-sign-out]'));
  const screen = doc.querySelector('[data-web-loading]');
  const button = screen.querySelector('[data-web-sign-out]');
  const seen = meCalls;
  await until(() => meCalls >= seen + 2);
  assert.equal(doc.querySelector('[data-web-loading]'), screen, 'the loading screen is not painted again on each retry');
  assert.equal(screen.querySelector('[data-web-sign-out]'), button, 'the same button keeps its place and focus');
  assert.equal(button.disabled, false, 'sign out stays active during the retries');
  assert.equal(screen.getAttribute('aria-busy'), 'true');
  hold = true;
  await until(() => release);
  assert.equal(button.disabled, false, 'still active while a read is in flight');
  button.click();
  await until(() => doc.querySelector('a[href*="/v1/identity/login"]'));
  assert.ok(calls.includes('POST /v1/identity/logout'));
  const after = meCalls;
  release();
  await new Promise(resolve => realTimeout(resolve, 400));
  assert.equal(doc.querySelector('[data-sidebar-header]'), null, 'the late identity reply does not mount the window');
  assert.equal(meCalls, after, 'no retry after signing out');
  assert.ok(doc.querySelector('a[href*="/v1/identity/login"]'));
  assert.deepEqual(app.failures, []);
});

// P1: identity crea la organización Free al darse de alta y workspaces la tiene ~40 s después.
// P5: con sesión válida, mientras se comprueba se ve la carga y nunca la entrada.
test('a valid session shows only the loading screen while it is checked and then the window, never the sign-in', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') { await held; return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] }); }
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  let signIn = 0;
  const app = await open(t, 'listo', 'valid-session-loading', {}, undefined, {}, { web: true, beforeImport(w) {
    new w.MutationObserver(() => { if (w.document.querySelector('[data-web-auth]')) signIn++; }).observe(w.document, { childList: true, subtree: true });
  } });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-loading]'));
  assert.equal(doc.querySelector('[data-web-auth]'), null);
  assert.equal(doc.querySelector('a[href*="/v1/identity/login"]'), null, 'no sign-in button while loading');
  assert.equal(doc.querySelector('[data-web-loading] button, [data-web-loading] a'), null);
  release();
  await until(() => doc.querySelector('[data-sidebar-header]'));
  assert.equal(doc.querySelector('[data-web-loading]'), null);
  assert.equal(signIn, 0, 'the sign-in screen never painted');
  assert.deepEqual(app.failures, []);
});

test('a sign-in return error stays visible with its button active while the session is checked', async t => {
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return new Promise(() => {});
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'return-error', {}, undefined, {}, { web: true, beforeImport(w) { w.history.replaceState(null, '', '/?error=callback_failed'); } });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-auth="workos"] [role="alert"]'));
  assert.ok(doc.querySelector('[data-web-auth="workos"] a[href*="/v1/identity/login"]'), 'the button stays active');
  assert.equal(doc.querySelector('[data-web-loading]'), null);
});

test('an add-workspace link signs in with an exact return_to and waits in the tab', async t => {
  const fetcher = async input => new Response(null, { status: new URL(String(input)).pathname === '/v1/identity/me' ? 401 : 404 });
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const search = 'add_workspace=42&org=org_acme&workspace=ws_1';
  const app = await open(t, 'listo', 'add-link-signin', {}, undefined, {}, { web: true, beforeImport(w) { w.history.replaceState(null, '', `/?${search}`); } });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-auth="workos"]'));
  const go = [...doc.querySelectorAll('[data-web-auth="workos"] a')].find(a => a.textContent === 'Iniciar sesión');
  assert.equal(new URL(go.href).searchParams.get('return_to'), returnTo, 'identity only accepts its exact return URLs');
  assert.equal(new URL(go.href).searchParams.get('organization_id'), 'org_acme');
  go.addEventListener('click', event => event.preventDefault());
  go.click();
  assert.equal(app.w.sessionStorage.getItem('danil.web.add-link'), search);
});

test('signing out forgets the add-workspace link: the next person in the tab does not inherit it', async t => {
  const fetcher = async input => {
    const { pathname } = new URL(String(input));
    if (pathname === '/v1/identity/me') return new Response(null, { status: 503 });
    if (pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    return new Response(null, { status: pathname === '/v1/identity/logout' ? 204 : 404 });
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'add-link-signout', {}, undefined, {}, { web: true, beforeImport(w) { w.history.replaceState(null, '', '/?add_workspace=42&org=org_acme'); } });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-sign-out]'));
  doc.querySelector('[data-web-sign-out]').click();
  await until(() => doc.querySelector('[data-web-auth="workos"]'));
  const go = [...doc.querySelectorAll('[data-web-auth="workos"] a')].find(a => a.textContent === 'Iniciar sesión');
  assert.equal(new URL(go.href).searchParams.get('organization_id'), null);
  go.addEventListener('click', event => event.preventDefault());
  go.click();
  assert.equal(app.w.sessionStorage.getItem('danil.web.add-link'), null);
});

test('remembered WorkOS organization is forwarded on login, offers an escape hatch, and clears on sign-in error', async t => {
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return new Response(null, { status: 401 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;

  const app = await open(t, 'listo', 'remembered-login-org', {}, undefined, {
    'danil.login.last-org': 'org_danil',
    'danil.web.previous.11.tasks': 'private',
  }, { web: true });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-web-auth="workos"]'));
  const screen = doc.querySelector('[data-web-auth="workos"]');
  assert.equal(app.w.localStorage.getItem('danil.web.previous.11.tasks'), null, 'session caches still clear on 401');
  assert.equal(app.w.localStorage.getItem('danil.login.last-org'), 'org_danil', 'login org hint survives 401 cache wipe');

  const go = [...screen.querySelectorAll('a')].find(a => a.textContent === 'Iniciar sesión');
  assert.ok(go, 'primary login button exists');
  assert.equal(new URL(go.href).searchParams.get('organization_id'), 'org_danil', 'primary login forwards remembered WorkOS org');

  const other = screen.querySelector('[data-web-auth-other-org]');
  assert.ok(other, 'escape hatch to choose another organization is visible');
  assert.equal(new URL(other.href).searchParams.get('organization_id'), null, 'other organization omits organization_id');
  other.addEventListener('click', (event) => event.preventDefault());
  other.click();
  assert.equal(app.w.localStorage.getItem('danil.login.last-org'), null, 'clicking other organization forgets the remembered org');

  // If the sign-in callback returns with ?error=, any stale remembered org is cleared so login cannot loop.
  const errored = await open(t, 'listo', 'remembered-login-org-error', {}, undefined, {
    'danil.login.last-org': 'org_revoked',
  }, { web: true, beforeImport(w) { w.history.replaceState(null, '', '/?error=access_required'); } });
  const edoc = errored.w.document;
  await until(() => edoc.querySelector('[data-web-auth="workos"] [role="alert"]'));
  assert.equal(errored.w.localStorage.getItem('danil.login.last-org'), null, 'sign-in error clears stale org hint');
  const retry = [...edoc.querySelectorAll('[data-web-auth="workos"] a')].find(a => a.textContent === 'Iniciar sesión');
  assert.equal(new URL(retry.href).searchParams.get('organization_id'), null, 'retry after error omits stale organization_id');
  assert.equal(edoc.querySelector('[data-web-auth-other-org]'), null, 'no other-org button when hint is cleared');

  // Voluntary sign-out clears the remembered org so another user on the same browser does not inherit it.
  const logoutFetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return new Response(null, { status: 503 });
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/identity/logout') {
      assert.equal(new Headers(init?.headers).get('X-CSRF-Token'), 'bound');
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  logoutFetcher.__jsdomApp = true; globalThis.fetch = logoutFetcher;
  const signedOutApp = await open(t, 'listo', 'remembered-login-org-voluntary-signout', {}, undefined, {
    'danil.login.last-org': 'org_danil',
  }, { web: true });
  const sdoc = signedOutApp.w.document;
  await until(() => sdoc.querySelector('[data-web-loading] [data-web-sign-out]'));
  sdoc.querySelector('[data-web-loading] [data-web-sign-out]').click();
  await until(() => sdoc.querySelector('[data-web-auth="workos"] a[href*="/v1/identity/login"]'));
  assert.equal(signedOutApp.w.localStorage.getItem('danil.login.last-org'), null, 'voluntary sign-out forgets the remembered organization');
  const freshLogin = [...sdoc.querySelectorAll('[data-web-auth="workos"] a')].find(a => a.textContent === 'Iniciar sesión');
  assert.equal(new URL(freshLogin.href).searchParams.get('organization_id'), null, 'after voluntary sign-out login omits organization_id');
  assert.equal(sdoc.querySelector('[data-web-auth-other-org]'), null, 'no other-org escape hatch after voluntary sign-out');
});

for (const end of ['logout', '401']) test(`${end} revokes the mounted person's cached workspaces`, async t => {
  const calls = [];
  let expired = false;
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(url.pathname);
    if (['/v1/capabilities', '/v1/identity/organizations', '/v1/machines'].includes(url.pathname)) return new Response(null, { status: 404 });
    if (url.pathname === '/v1/identity/me') return expired ? new Response(null, { status: 401 }) : Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/identity/logout') { assert.equal(new Headers(init.headers).get('X-CSRF-Token'), 'bound'); return new Response(null, { status: 204 }); }
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await open(t, 'listo', `cache-${end}`, {}, undefined, {
    'danil.web.user_A.11.tasks': 'private', 'danil.web.user_A.12.tasks': 'other workspace',
    'danil.web.user_B.11.tasks': 'another person',
  }, { web: true });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-sidebar-header]'));
  if (end === 'logout') {
    doc.querySelector('[data-profile-menu] button').click();
    await until(() => doc.querySelector('[data-sign-out]'));
    doc.querySelector('[data-sign-out]').click();
  } else {
    expired = true;
    // Otra pestaña cerró la sesión: esta lo confirma con identity y se cierra.
    const otherTab = new app.w.BroadcastChannel('danil.web.session');
    otherTab.postMessage('ended');
    otherTab.close();
  }
  await until(() => doc.querySelector('a[href*="/v1/identity/login"]'));
  assert.equal(doc.querySelector('[data-sidebar-header]'), null);
  assert.equal(app.w.localStorage.getItem('danil.web.user_A.11.tasks'), null);
  assert.equal(app.w.localStorage.getItem('danil.web.user_A.12.tasks'), null);
  // La cookie es de todas las cuentas del navegador: al terminar, no queda lo de ninguna.
  assert.equal(app.w.localStorage.getItem('danil.web.user_B.11.tasks'), null);
  assert.ok(!calls.some(path => path.startsWith('/v1/compute')));
  assert.deepEqual(app.failures, []);
});

test('automatic material failure stays local and recovers through the beta machine-session window', async t => {
  const { engine } = await import('../helpers/fake-relay.mjs');
  const table = { ...engine, list_sources: undefined };
  const fake = relay({ table });
  const fetcher = async input => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    if (url.pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: ['machines', 'machines.session', 'workspaces'].map(name => ({ name, version: 1, status: 'available' })) });
    if (url.pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'Operator', workspace: '11', organizations: [] });
    if (url.pathname === '/v1/workspaces') return Response.json({ items: [{ id: '11', org: 'org_A', name: 'Alpha', role: 'owner' }], next_cursor: null });
    if (url.pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (url.pathname === '/v1/machines') return Response.json({ items: [{ machine_id: 'm1', name: 'Danil', state: 'running', connection: 'connected' }], next_cursor: null });
    if (url.pathname === '/v1/machines/m1/tickets') return Response.json({ ticket: 'one-use', url: 'wss://connect.danil.ai/v1/machines/m1/session', expires_at: '2099-01-01T00:00:00Z' });
    if (url.pathname === '/v1/identity/organizations') return new Response(null, { status: 404 });
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'beta-automatic-material', {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = fake.Socket;
    globalThis.WebSocket = fake.Socket;
  } });
  await until(() => app.w.document.querySelector('[data-sidebar-header]'));
  await until(() => fake.calls.some(call => call.command === 'list_sources'));
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(app.w.document.querySelector('[data-toast-error]'), null);
  assert.equal(app.w.document.querySelector('[data-read-status]'), null);
  table.list_sources = [];
  const before = fake.calls.filter(call => call.command === 'list_sources').length;
  app.w.dispatchEvent(new app.w.CustomEvent('harness:sources'));
  await until(() => fake.calls.filter(call => call.command === 'list_sources').length > before);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(app.w.document.querySelector('[data-toast-error]'), null);
  assert.equal(app.w.document.querySelector('[data-read-status]'), null);
  assert.deepEqual(app.failures, []);
});


for (const end of ['pagehide', '401']) test(`${end} during startup cannot mount a late identity snapshot`, async t => {
  let resolveProfile;
  const pending = new Promise(resolve => { resolveProfile = resolve; });
  const calls = [];
  const signals = [];
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'http://localhost' && url.pathname.includes('/assets/')) return new Response('');
    calls.push(url.pathname); signals.push(init.signal);
    if (url.pathname === '/v1/identity/me') return pending;
    if (url.pathname === '/v1/capabilities') return end === '401' ? new Response(null, { status: 401 }) : Response.json({ items: [] });
    throw new Error(`Unexpected late startup request ${url.pathname}`);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', `late-startup-${end}`, {}, undefined, {}, { web: true });
  if (end === 'pagehide') app.w.dispatchEvent(new app.w.Event('pagehide'));
  // El 401 de otra ruta no basta: identity lo confirma con dos respuestas.
  resolveProfile(end === '401' ? new Response(null, { status: 401 }) : Response.json({ id: 'user_A', name: 'A', workspace: '11', organizations: [] }));
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(signals.every(signal => signal.aborted));
  assert.deepEqual([...calls].sort(), end === '401' ? ['/v1/capabilities', '/v1/identity/me', '/v1/identity/me'] : ['/v1/capabilities', '/v1/identity/me']);
  assert.equal(app.w.document.querySelector('[data-sidebar-header]'), null);
  assert.deepEqual(app.failures, []);
});

function captureLogin(w, logins) {
  // JSDOM cannot navigate off-page. Capture the URL at its navigation boundary.
  const implementation = idl.implForWrapper(w.location);
  implementation._locationObjectNavigate = url => logins.push({
    path: '/' + url.path.join('/'),
    params: Object.fromEntries(new URLSearchParams(url.query)),
  });
}

for (const scenario of ['one account with two organizations', 'two accounts', 'return to the picker']) test(`the flat workspace picker opens for ${scenario}`, async t => {
  const single = scenario === 'one account with two organizations';
  const returning = scenario === 'return to the picker';
  const logins = [];
  const writes = [];
  const dirs = [
    { session_id: 's1', sub: 'user_A', email: 'a@example.test', contexts: [
      { context_id: 'c1', org: 'org_A', org_name: 'Danil', workspaces: [{ account_id: '41', engine_workspace_id: 'engine41', name: 'Catálogo' }] },
      { context_id: 'c2', org: 'org_B', org_name: 'Azul', workspaces: [{ account_id: '42', engine_workspace_id: 'engine42', name: 'Entregas' }] },
    ] },
    { session_id: 's2', sub: 'user_B', email: 'b@example.test', contexts: [
      { context_id: 'c3', org: 'org_C', org_name: 'Danil', workspaces: [{ account_id: '43', engine_workspace_id: 'engine43', name: 'Catálogo' }] },
    ] },
  ];
  if (single) dirs.pop();
  const fetcher = async (input, init) => {
    const { pathname } = new URL(String(input));
    if (init?.method && init.method !== 'GET') writes.push(pathname);
    if (pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'QA', workspace: null, active_organization_id: null, organizations: [] });
    if (pathname === '/v1/identity/sessions') return Response.json({ items: dirs });
    if (pathname === '/v1/identity/sessions/catalog') return Response.json({ version: 1, items: dirs });
    if (pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: [{ name: 'workspaces', version: 1, status: 'available' }] });
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  const app = await open(t, 'listo', 'web-flat-picker-' + scenario.replaceAll(' ', '-'), {}, undefined, {}, { web: true, beforeImport(w) {
    captureLogin(w, logins);
    if (returning) w.sessionStorage.setItem('danil.web.resume-add-workspace', '1');
  } });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-add-workspace]'));
  if (!returning) {
    doc.querySelector('[data-add-workspace]').click();
    await until(() => doc.querySelector('[data-add-danil-step]'));
    assert.equal(doc.querySelector('[data-web-workspace-picker]'), null);
    doc.querySelector('[data-add-danil-step]').click();
  }
  await until(() => doc.querySelectorAll('[data-picker-workspace]').length === (single ? 2 : 3));
  assert.deepEqual([...doc.querySelectorAll('[data-web-workspace-picker] section > p')].map(w => w.textContent),
    single ? ['Danil', 'Azul'] : ['Danil · a@example.test', 'Azul', 'Danil · b@example.test']);
  assert.match(doc.querySelector('[data-picker-account]').textContent, /Agregar otro workspace/);
  assert.doesNotMatch(doc.querySelector('[data-web-workspace-picker]').textContent, /engine4|org_|WorkOS|Elige una organización/);
  assert.deepEqual(writes, []);
  if (single) dirs[0].contexts.pop(); else dirs.pop();
  doc.querySelectorAll('[data-picker-workspace]')[single ? 1 : 2].click();
  await until(() => doc.querySelectorAll('[data-picker-workspace]').length === (single ? 1 : 2));
  assert.ok(doc.querySelector('[data-web-workspace-picker] [role="alert"]'));
  assert.deepEqual(writes, [], 'revocation before selection prevents any write');
  doc.querySelector('[data-picker-account]').click();
  assert.deepEqual(logins, [{ path: '/v1/identity/login', params: { return_to: returnTo, mode: 'add' } }]);
  assert.equal(app.w.sessionStorage.getItem('danil.web.resume-add-workspace'), '1');
});

for (const redirect of [false, true]) test(`the picker ${redirect ? 'redirects without refetching when authentication is required' : 'keeps rows during refetch and refreshes sessions after silent admission'}`, async t => {
  const logins = [];
  let catalogReads = 0;
  let sessionReads = 0;
  let releaseCatalog;
  let holdCatalog;
  t.after(() => releaseCatalog?.());
  let admitted = false;
  const writes = [];
  const contexts = () => [
    { context_id: 'c1', org: 'org_A', org_name: 'Danil', workspaces: [{ account_id: '41', engine_workspace_id: 'engine41', name: 'Catálogo' }], catalog_state: 'listed' },
    admitted
      ? { context_id: 'c2', org: 'org_B', org_name: 'Azul', workspaces: [{ account_id: '42', engine_workspace_id: 'engine42', name: 'Entregas' }], catalog_state: 'listed' }
      : { context_id: null, org: 'org_B', org_name: 'Azul', workspaces: null, admission_required: true, catalog_state: 'listed' },
    { context_id: null, org: 'org_C', org_name: 'Cero', workspaces: null, admission_required: true, catalog_state: 'empty' },
  ];
  const fetcher = async (input, init) => {
    const { pathname } = new URL(String(input));
    const requested = new Headers(init?.headers).get('X-Danil-Session');
    const org = contexts().find(c => c.context_id === requested)?.org;
    const headers = org ? { 'X-Danil-Session-Applied': requested, 'X-Danil-Session-Applied-Org': org } : {};
    if (pathname.includes('/assets/')) return new Response('');
    if (init?.method && init.method !== 'GET') writes.push(`${init.method} ${pathname} ${String(init.body ?? '')}`);
    if (pathname === '/v1/capabilities') return new Response(null, { status: 404 });
    if (pathname === '/v1/identity/me') return Response.json({ id: 'user_A', name: 'QA', workspace: null, active_organization_id: null, organizations: [] }, { headers });
    if (pathname === '/v1/identity/organizations') return new Response(null, { status: 404 });
    if (pathname === '/v1/identity/sessions') {
      sessionReads++;
      return Response.json({ version: 1, default_context: 'c1', items: [{ session_id: 's1', sub: 'user_A', email: 'a@example.test', contexts: contexts().filter(c => c.context_id) }] });
    }
    if (pathname === '/v1/identity/sessions/catalog') {
      catalogReads++;
      await holdCatalog;
      return Response.json({ version: 1, items: [{ session_id: 's1', sub: 'user_A', email: 'a@example.test', contexts: contexts() }] });
    }
    if (pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (pathname === '/v1/identity/contexts') {
      if (redirect) return Response.json({ code: 'organization_auth_required' }, { status: 409, headers: { 'Content-Type': 'application/problem+json' } });
      admitted = true;
      return Response.json({ context_id: 'c2', org: 'org_B' });
    }
    if (pathname === '/v1/workspaces') return Response.json({ items: [], next_cursor: null }, { headers });
    if (pathname === '/v1/workspaces/preferences') return Response.json({ version: 1, added: requested === 'c2' ? ['engine42'] : ['engine41'] }, { headers });
    if (pathname === '/v1/machines') return Response.json({ items: [], next_cursor: null }, { headers });
    throw new Error(`Unexpected request ${pathname}`);
  };
  globalThis.fetch = Object.assign(fetcher, { __jsdomApp: true, __sessions: true });
  const app = await open(t, 'listo', redirect ? 'web-picker-redirect' : 'web-picker-admission', {}, undefined, {}, { web: true, beforeImport: w => captureLogin(w, logins) });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-add-workspace]'));
  doc.querySelector('[data-add-workspace]').click();
  await until(() => doc.querySelector('[data-add-danil-step]'));
  holdCatalog = new Promise(resolve => { releaseCatalog = resolve; });
  doc.querySelector('[data-add-danil-step]').click();
  await until(() => doc.querySelector('[data-web-workspace-picker]'));
  const panel = doc.querySelector('[data-web-workspace-picker]');
  assert.ok(panel.querySelector('[role="status"].animate-pulse'));
  releaseCatalog();
  const pending = () => panel.querySelector('[data-picker-organization="org_B"]');
  await until(pending);
  assert.equal(panel.querySelectorAll('[data-picker-workspace]').length, 1);
  assert.match(pending().textContent, /Azul.*Habilitar para ver sus workspaces/);
  assert.equal(panel.querySelector('[data-picker-organization="org_C"]'), null);
  assert.doesNotMatch(panel.textContent, /Cero/);
  const beforeFocus = catalogReads;
  holdCatalog = new Promise(resolve => { releaseCatalog = resolve; });
  app.w.dispatchEvent(new app.w.Event('focus'));
  await until(() => catalogReads > beforeFocus);
  assert.equal(panel.querySelectorAll('[data-picker-workspace]').length, 1);
  assert.equal(panel.querySelector('[role="status"]'), null);
  releaseCatalog();
  // Wait for the new catalog response to render before taking the baseline for admission.
  const originalRow = panel.querySelector('[data-picker-workspace]');
  await until(() => panel.querySelector('[data-picker-workspace]') !== originalRow);

  const beforeAdmission = { catalogReads, sessionReads };
  holdCatalog = new Promise(resolve => { releaseCatalog = resolve; });
  pending().click();
  assert.equal(pending().disabled, true);
  assert.match(pending().textContent, /Abriendo acceso…/);
  if (redirect) {
    await until(() => logins.length);
    assert.deepEqual(logins, [{ path: '/v1/identity/login', params: { return_to: returnTo, organization_id: 'org_B', mode: 'add' } }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(catalogReads, beforeAdmission.catalogReads);
    assert.equal(sessionReads, beforeAdmission.sessionReads);
    assert.equal(app.w.sessionStorage.getItem('danil.web.resume-add-workspace'), '1');
    assert.deepEqual(app.failures, []);
    return;
  }
  await until(() => catalogReads > beforeAdmission.catalogReads && sessionReads > beforeAdmission.sessionReads);
  assert.equal(panel.querySelectorAll('[data-picker-workspace]').length, 1);
  assert.equal(panel.querySelector('[role="status"]'), null);
  releaseCatalog();
  await until(() => panel.querySelectorAll('[data-picker-workspace]').length === 2 && !pending());
  assert.deepEqual(writes.filter(w => w.startsWith('POST /v1/identity/contexts')), ['POST /v1/identity/contexts {"organization":"org_B","session_id":"s1"}']);
  assert.deepEqual([...panel.querySelectorAll('[data-picker-workspace]')].map(w => w.dataset.pickerOrg), ['org_A', 'org_B']);
  await until(() => doc.querySelector('[data-workspace-tile="engine42"][data-workspace-context="c2"]'));
  assert.deepEqual(app.failures, []);
});

test('the workspace tooltip is suppressed while the add menu is open and returns on hover after closing', async t => {
  const fetcher = async input => {
    const { pathname } = new URL(String(input));
    if (pathname === '/v1/identity/me') {
      // Sin `welcome_seen_at` se abre la bienvenida, toma el foco y cierra el menú.
      return Response.json({ id: 'user_A', workspace: '41', welcome_seen_at: '2026-11-01T00:00:00Z', organizations: [{ id: 'org_A', name: 'Danil' }] });
    }
    if (pathname === '/v1/workspaces') {
      return Response.json({ items: [{ id: '41', org: 'org_A', name: 'Catálogo' }], next_cursor: null });
    }
    return new Response(null, { status: 404 });
  };
  globalThis.fetch = Object.assign(fetcher, { __jsdomApp: true });
  const { w, failures } = await open(t, 'listo', 'web-picker-tooltip', {}, undefined, {}, { web: true });
  const doc = w.document;
  const add = () => doc.querySelector('[data-add-workspace]');
  const tile = () => doc.querySelector('[data-workspace-tile="41"]');
  const tooltip = () => doc.querySelector('[data-organization-tooltip]');
  const pointer = (event) => tile().dispatchEvent(new w.PointerEvent(event, { pointerType: 'mouse' }));

  await until(() => add() && tile());
  add().click();
  await until(() => add().getAttribute('aria-expanded') === 'true' && doc.querySelector('[data-add-danil-step]'));
  pointer('pointerenter');
  // Allow the tooltip's 180 ms hover delay to expire while the menu stays open.
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(add().getAttribute('aria-expanded'), 'true');
  assert.equal(tooltip(), null, 'hover must not mount a tooltip over the open add menu');
  pointer('pointerleave');

  add().click();
  await until(() => add().getAttribute('aria-expanded') === 'false');
  pointer('pointerenter');
  await until(tooltip);
  assert.match(tooltip().textContent, /Saldo/);
  pointer('pointerleave');
  assert.deepEqual(failures, []);
});

test('Desk adds a catalog workspace with the organization machine offline', async t => {
  const context = 'desk_danil';
  const target = 'engine42';
  const catalogReads = [];
  const added = new Set();
  const app = await open(t, 'listo', 'desk-catalog-offline', {
    ...RESPONSES,
    danil_session_status: {
      state: 'connected', default_context: context,
      sessions: [{ family: 's1', email: 'a@example.test', contexts: [
        { context_id: context, org: 'org_A', org_name: 'Danil', plan: 'enterprise' },
      ] }],
    },
    danil_edge_fetch: ({ method, path, context: requested }) => {
      // Sin `welcome_seen_at` se abre la bienvenida, toma el foco y cierra el menú.
      if (path === '/v1/identity/me') return { status: 200, body: { id: 'user_A', welcome_seen_at: '2026-11-01T00:00:00Z' } };
      if (path === '/v1/capabilities') return { status: 200, body: { contract: 'mvp-v1', items: [{ name: 'machines', version: 1, status: 'available' }] } };
      if (path === '/v1/machines' && requested === context) return { status: 200, body: { items: [
        { machine_id: 'offline', kind: 'organization', organization_id: 'org_A', name: 'Danil', state: 'stopped' },
      ] } };
      if (path === '/v1/workspaces') {
        catalogReads.push(requested);
        return { status: 200, body: { items: [
          { id: '42', org: 'org_A', engine_workspace_id: target, name: 'Entregas' },
          { id: '43', org: 'org_B', engine_workspace_id: 'engine43', name: 'Otra organización' },
        ] } };
      }
      if (path === '/v1/workspaces/preferences') return { status: 200, body: { added: [...added], version: 1 } };
      if (method === 'PUT' && path === `/v1/workspaces/preferences/added/${target}`) {
        assert.equal(requested, context);
        added.add(target);
        return { status: 204 };
      }
      return { status: 404 };
    },
    list_workspaces: (_args, options) => {
      assert.equal(new Headers(options?.headers).get('x-danil-machine'), null);
      return RESPONSES.list_workspaces;
    },
  });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-add-workspace]'));
  doc.querySelector('[data-add-workspace]').click();
  await until(() => doc.querySelector('[data-add-danil-step]'));
  doc.querySelector('[data-add-danil-step]').click();
  const row = () => doc.querySelector(`[data-add-danil="${target}"]`);
  await until(row);
  assert.ok(catalogReads.includes(context));
  assert.match(row().textContent, /Entregas/);
  assert.doesNotMatch(doc.querySelector('[data-danil-workspaces]').textContent, /Otra organización|no responde/);
  row().click();
  await until(() => added.has(target) && doc.querySelector(`[data-workspace-tile="${target}"][aria-current="true"]`));
});

test('web adds a catalog workspace with the organization machine offline', async t => {
  const context = 'web_danil';
  const target = 'engine42';
  const added = new Set();
  const organization = { context_id: context, org: 'org_A', org_name: 'Danil', plan: 'enterprise' };
  const session = { session_id: 's1', sub: 'user_A', email: 'a@example.test', contexts: [organization] };
  const fetcher = async (input, init) => {
    const { pathname } = new URL(String(input));
    const requested = new Headers(init?.headers).get('X-Danil-Session');
    const headers = { 'X-Danil-Session-Applied': context, 'X-Danil-Session-Applied-Org': 'org_A' };
    if (pathname === '/v1/identity/sessions') return Response.json({ version: 1, items: [session], default_context: context });
    if (pathname === '/v1/identity/sessions/catalog') return Response.json({ version: 1, items: [{ ...session, contexts: [
      { ...organization, catalog_state: 'listed', workspaces: [{ account_id: '42', engine_workspace_id: target, name: 'Entregas' }] },
    ] }] });
    if (pathname === '/v1/identity/me') return Response.json({ id: 'user_A', organizations: [] }, { headers });
    if (pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
    if (pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: ['machines', 'workspaces'].map(name => ({ name, version: 1, status: 'available' })) });
    if (pathname === '/v1/machines') return Response.json({ items: [
      { machine_id: 'offline', kind: 'organization', organization_id: 'org_A', name: 'Danil', state: 'stopped' },
    ] }, { headers });
    if (pathname === '/v1/workspaces') return Response.json({ items: [] }, { headers });
    if (pathname === '/v1/workspaces/preferences') return Response.json({ version: 1, added: [...added] }, { headers });
    if (init?.method === 'PUT' && pathname === `/v1/workspaces/preferences/added/${target}`) {
      assert.equal(requested, context);
      added.add(target);
      return new Response(null, { status: 204, headers });
    }
    return new Response(null, { status: 404 });
  };
  globalThis.fetch = Object.assign(fetcher, { __jsdomApp: true, __sessions: true });
  const app = await open(t, 'listo', 'web-catalog-offline', {}, undefined, {}, { web: true });
  const doc = app.w.document;
  await until(() => doc.querySelector('[data-add-workspace]'));
  doc.querySelector('[data-add-workspace]').click();
  await until(() => doc.querySelector('[data-add-danil-step]'));
  doc.querySelector('[data-add-danil-step]').click();
  const row = () => doc.querySelector('[data-picker-workspace]');
  await until(row);
  assert.match(row().textContent, /Entregas.*Agregar/);
  assert.equal(doc.querySelector('[data-web-workspace-picker] [role="alert"]'), null);
  row().click();
  await until(() => added.has(target) && doc.querySelector(`[data-workspace-tile="${target}"][aria-current="true"]`));
});

test('web Free without a plan mounts the real app with the plans dialog inside data-surface; sending reopens it and keeps the draft; a pending team org suppresses it', async t => {
  for (const scenario of ['pending-team', 'free-only']) {
    const context = 'web_free';
    const personal = { context_id: context, org: 'org_personal', org_name: 'Personal', plan: 'free', personal: true };
    const session = { session_id: 's1', sub: 'user_A', email: 'a@example.test', contexts: [personal] };
    const catalogContexts = scenario === 'pending-team'
      ? [
          { ...personal, admission_required: false, catalog_state: 'empty', workspaces: null },
          { context_id: null, org: 'org_team', org_name: 'Danil', admission_required: true, plan: 'team', catalog_state: 'listed', workspaces: null },
        ]
      : [{ ...personal, admission_required: false, catalog_state: 'empty', workspaces: null }];
    let catalogReads = 0;
    const fetcher = async (input) => {
      const { pathname } = new URL(String(input));
      const headers = { 'X-Danil-Session-Applied': context, 'X-Danil-Session-Applied-Org': 'org_personal' };
      if (pathname === '/v1/identity/sessions') return Response.json({ version: 1, items: [session], default_context: context });
      if (pathname === '/v1/identity/sessions/catalog') {
        catalogReads++;
        return Response.json({ version: 1, items: [{ ...session, contexts: catalogContexts }] });
      }
      if (pathname === '/v1/identity/me') return Response.json({ id: 'user_A', organizations: [] }, { headers });
      if (pathname === '/v1/identity/csrf') return Response.json({ csrf_token: 'bound' });
      if (pathname === '/v1/capabilities') return Response.json({ contract: 'mvp-v1', items: ['machines', 'workspaces'].map(name => ({ name, version: 1, status: 'available' })) });
      if (pathname === '/v1/machines') return Response.json({ items: [] }, { headers });
      if (pathname === '/v1/workspaces') return Response.json({ items: [] }, { headers });
      if (pathname === '/v1/workspaces/preferences') return Response.json({ version: 1, added: [] }, { headers });
      return new Response(null, { status: 404 });
    };
    globalThis.fetch = Object.assign(fetcher, { __jsdomApp: true, __sessions: true });
    const app = await open(t, 'listo', `web-free-plans-${scenario}`, {}, undefined, {}, { web: true });
    const doc = app.w.document;
    await until(() => catalogReads > 0 && doc.querySelector('[data-add-workspace]'));
    if (scenario === 'free-only') {
      await until(() => doc.querySelector('[data-surface] [data-free-plans]'));
      const railAdd = doc.querySelector('[data-add-workspace]');
      const surface = doc.querySelector('[data-surface]');
      const plans = doc.querySelector('[data-free-plans]');
      assert.equal(doc.querySelector('[data-free-empty]'), null, 'the dedicated Desk download screen is gone');
      assert.equal(surface.contains(plans), true, 'the plans dialog lives inside data-surface');
      assert.equal(surface.contains(railAdd), false, 'WorkspaceColumn stays outside data-surface');
      assert.ok(surface.querySelector('[data-conversacion]'), 'the real app is mounted under the dialog');
      assert.match(plans.querySelector('[data-free-plans-choose="pro"]').getAttribute('href'), /billing\?create=1(?:&account=[^&]+)?&plan=pro$/);
      assert.match(plans.querySelector('[data-free-plans-choose="team"]').getAttribute('href'), /billing\?create=1(?:&account=[^&]+)?&plan=team$/);
      assert.match(plans.querySelector('[data-free-plans-download]').textContent, /Descargar Danil Desktop/);
      plans.querySelector('[data-free-plans-close]').click();
      await until(() => !doc.querySelector('[data-free-plans]'));
      const field = doc.querySelector('[data-conversacion] textarea');
      assert.ok(field && !field.disabled, 'the composer accepts a draft after closing the plans');
      field.value = 'Hola Danil';
      field.dispatchEvent(new app.w.InputEvent('input', { bubbles: true }));
      field.dispatchEvent(new app.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => doc.querySelector('[data-free-plans] [data-free-plans-lead="draft"]'));
      assert.equal(doc.querySelector('[data-conversacion] textarea').value, 'Hola Danil', 'the draft survives the blocked send');
    } else {
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(doc.querySelector('[data-free-plans]'), null, 'pending team org must suppress the Free plans dialog');
    }
  }
});
