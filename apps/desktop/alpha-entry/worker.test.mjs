import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateDistWeb } from './check-dist.mjs';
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

function writeValidRootDist(dir, overrides = {}) {
  const html = overrides.html ?? '<!doctype html><html><head><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/web-1.css"><script type="module" src="/assets/web-1.js"></script></head><body></body></html>';
  const headers = overrides.headers ?? '/*\n  X-Content-Type-Options: nosniff\n';
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
  writeFileSync(join(dir, 'assets', 'web-1.css'), 'body{}');
  if (overrides.omitJs !== true) writeFileSync(join(dir, 'assets', 'web-1.js'), 'console.log(1);');
  if (overrides.omitHeaders !== true) writeFileSync(join(dir, '_headers'), headers);
  if (overrides.omitPhone !== true) {
    mkdirSync(join(dir, 'm'), { recursive: true });
    writeFileSync(join(dir, 'm', 'index.html'), '<!doctype html><html></html>');
  }
  if (overrides.withTerminusDir === true) mkdirSync(join(dir, 'terminus'), { recursive: true });
}

test('validateDistWeb accepts a valid root-base dist-web with /m/ and matching assets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'danil-dist-check-'));
  try {
    writeValidRootDist(dir);
    const result = validateDistWeb(dir);
    assert.equal(result.ok, true);
    assert.deepEqual(result.checkedAssets, ['/favicon.svg', '/assets/web-1.css', '/assets/web-1.js']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validateDistWeb rejects /terminus/ base builds (html refs or terminus/ directory)', () => {
  for (const variant of [
    { name: 'terminus refs in index.html', overrides: { html: '<script type="module" src="/terminus/assets/web-1.js"></script>' }, pattern: /\/terminus\// },
    { name: 'terminus subdirectory', overrides: { withTerminusDir: true }, pattern: /terminus\// },
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'danil-dist-check-'));
    try {
      writeValidRootDist(dir, variant.overrides);
      assert.throws(() => validateDistWeb(dir), variant.pattern, variant.name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('validateDistWeb rejects missing referenced assets, wrong _headers rule, and missing /m/ bundle', () => {
  for (const variant of [
    { name: 'missing js asset on disk', overrides: { omitJs: true }, pattern: /missing referenced asset \/assets\/web-1\.js/ },
    { name: 'headers targeting /terminus/*', overrides: { headers: '/terminus/*\n  X-Content-Type-Options: nosniff\n' }, pattern: /_headers targets \/terminus\/\*/ },
    { name: 'missing /m/index.html', overrides: { omitPhone: true }, pattern: /missing mobile bundle/ },
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'danil-dist-check-'));
    try {
      writeValidRootDist(dir, variant.overrides);
      assert.throws(() => validateDistWeb(dir), variant.pattern, variant.name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
