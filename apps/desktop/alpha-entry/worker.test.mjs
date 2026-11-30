import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';

const beta = { ENTRY_HOST: 'beta.danil.ai' };

test('serves assets and their CSP without copying account credentials to a service', async () => {
  const csp = "default-src 'self'; connect-src 'self' https://edge.danil.ai wss://connect.danil.ai";
  const reply = await worker.fetch(new Request('https://beta.danil.ai/'), {
    ...beta, TERMINUS_WEB: { fetch: async () => new Response('<html>Danil</html>', { headers: { 'Content-Security-Policy': csp } }) },
  });
  assert.equal(reply.headers.get('Content-Security-Policy'), csp);
  assert.equal(await reply.text(), '<html>Danil</html>');
});

test('installed paths redirect only on the configured host and preserve the query', async () => {
  const reply = await worker.fetch(new Request('https://beta.danil.ai/terminus/?w=engine'), beta);
  assert.equal(reply.status, 308);
  assert.equal(reply.headers.get('location'), 'https://beta.danil.ai/?w=engine');
  for (const url of ['https://evil.test/', 'http://beta.danil.ai/']) assert.equal((await worker.fetch(new Request(url), beta)).status, 404);
  assert.equal((await worker.fetch(new Request('https://beta.danil.ai/terminus', { method: 'POST' }), beta)).status, 405);
});

test('a deployment without its own host answers nothing, never another host', async () => {
  for (const env of [{}, { ENTRY_HOST: ' ' }]) {
    const reply = await worker.fetch(new Request('https://beta.danil.ai/'), env);
    assert.equal(reply.status, 404, JSON.stringify(env));
  }
});

test('an unavailable asset binding is visible and never falls back to an API', async () => {
  assert.equal((await worker.fetch(new Request('https://beta.danil.ai/'), beta)).status, 503);
  const response = await worker.fetch(new Request('https://beta.danil.ai/'), { ...beta, TERMINUS_WEB: { fetch: async () => { throw new Error('down'); } } });
  assert.equal(response.status, 503);
});

const multi = { ENTRY_HOST: 'beta.danil.ai, app.danil.ai' };
const assets = { TERMINUS_WEB: { fetch: async () => new Response('<html>Danil</html>') } };

test('a comma-separated ENTRY_HOST serves every listed host and nothing else', async () => {
  for (const url of ['https://beta.danil.ai/', 'https://app.danil.ai/', 'https://APP.danil.ai/']) {
    assert.equal((await worker.fetch(new Request(url), { ...multi, ...assets })).status, 200, url);
  }
  for (const url of ['https://evil.test/', 'https://danil.ai/', 'http://app.danil.ai/', 'http://beta.danil.ai/']) {
    assert.equal((await worker.fetch(new Request(url), { ...multi, ...assets })).status, 404, url);
  }
});

test('the installed-path redirect keeps the host the request came in on', async () => {
  for (const host of ['beta.danil.ai', 'app.danil.ai']) {
    const reply = await worker.fetch(new Request(`https://${host}/terminus/chats?w=engine`), multi);
    assert.equal(reply.status, 308);
    assert.equal(reply.headers.get('location'), `https://${host}/chats?w=engine`);
  }
});

test('an empty or malformed host list answers nothing on any host', async () => {
  const bad = ['', ',', ' , ,', 'beta.danil.ai app.danil.ai', 'beta.danil.ai,app.danil.ai:443', 'beta.danil.ai,app.danil.ai/x', 'beta.danil.ai,*.danil.ai', '*'];
  for (const ENTRY_HOST of bad) {
    for (const url of ['https://beta.danil.ai/', 'https://app.danil.ai/']) {
      assert.equal((await worker.fetch(new Request(url), { ENTRY_HOST, ...assets })).status, 404, `${JSON.stringify(ENTRY_HOST)} ${url}`);
    }
  }
});

const embedEnv = {
  ENTRY_HOST: 'embed.danil.ai',
  EMBED_FRAME_ANCESTORS: 'https://grupojrgc.bitrix24.mx https://bitrix24-preview.danil-ai.workers.dev',
};

test('embed deployment rewrites frame-ancestors on assets and serves strict /auth/embed-callback', async () => {
  const csp = "default-src 'self'; connect-src 'self' https://edge.danil.ai; frame-ancestors 'none'";
  const reply = await worker.fetch(new Request('https://embed.danil.ai/'), {
    ...embedEnv,
    TERMINUS_WEB: { fetch: async () => new Response('<html>Danil</html>', { headers: { 'Content-Security-Policy': csp } }) },
  });
  assert.equal(reply.status, 200);
  assert.equal(
    reply.headers.get('Content-Security-Policy'),
    "default-src 'self'; connect-src 'self' https://edge.danil.ai; frame-ancestors https://grupojrgc.bitrix24.mx https://bitrix24-preview.danil-ai.workers.dev",
  );

  const cbHtml = await worker.fetch(new Request('https://embed.danil.ai/auth/embed-callback?code=c&state=s'), embedEnv);
  assert.equal(cbHtml.status, 200);
  assert.match(cbHtml.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(cbHtml.headers.get('Cache-Control'), 'no-store');
  assert.equal(cbHtml.headers.get('Referrer-Policy'), 'no-referrer');

  const cbJs = await worker.fetch(new Request('https://embed.danil.ai/auth/embed-callback.js'), embedEnv);
  assert.equal(cbJs.status, 200);
  assert.match(cbJs.headers.get('Content-Type') ?? '', /javascript/);

  // Non-embed deployments (app.danil.ai / beta.danil.ai) never expose /auth/embed-callback.
  const denied = await worker.fetch(new Request('https://beta.danil.ai/auth/embed-callback'), { ...beta, ...assets });
  assert.equal(denied.status, 404);
});

test('embed deployment fails closed when EMBED_FRAME_ANCESTORS is malformed', async () => {
  for (const bad of ['', '   ', 'http://insecure.example', '*', 'https://*', 'https://*.com', 'https://grupojrgc.bitrix24.mx/path']) {
    const reply = await worker.fetch(new Request('https://embed.danil.ai/'), {
      ENTRY_HOST: 'embed.danil.ai',
      EMBED_FRAME_ANCESTORS: bad,
      ...assets,
    });
    assert.equal(reply.status, 503, JSON.stringify(bad));
  }
  const okWildcard = await worker.fetch(new Request('https://embed.danil.ai/'), {
    ENTRY_HOST: 'embed.danil.ai',
    EMBED_FRAME_ANCESTORS: 'https://bitrix24.danil.ai https://*.bitrix24.mx',
    TERMINUS_WEB: { fetch: async () => new Response('<html>Danil</html>', { headers: { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" } }) },
  });
  assert.equal(okWildcard.status, 200);
  assert.equal(okWildcard.headers.get('Content-Security-Policy'), "default-src 'self'; frame-ancestors https://bitrix24.danil.ai https://*.bitrix24.mx");
});
