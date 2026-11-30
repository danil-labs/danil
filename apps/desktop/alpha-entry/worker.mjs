export { DesktopCodeStore } from './desktop-code-store.mjs';
import { upstreamSignal } from './transport.mjs';
import { dependencyProblem, logDependency } from './dependency-error.mjs';

const json = (error, status) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

/** `ENTRY_HOST` is a comma-separated host list; one malformed token empties it (fail closed). */
const entryHosts = (raw) => {
  const hosts = (raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return hosts.length > 0 && hosts.every((h) => /^[a-z0-9.-]+$/.test(h)) ? new Set(hosts) : new Set();
};

/**
 * `EMBED_FRAME_ANCESTORS` (solo en el Worker `danil-embed`, ausente en `danil-web-beta`):
 * lista separada por espacios de orígenes HTTPS exactos o subdominios acotados (`https://*.dominio.tld`)
 * autorizados a embeber la app en `<iframe>` (CRMs como Bitrix24). Nunca admite `*` ni `https://*`.
 * Si está definida pero vacía o malformada, falla cerrado (`null` -> 503).
 */
const WILDCARD_HOST_RE = /^https:\/\/\*\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i;
const embedAncestors = (raw) => {
  if (raw === undefined) return { enabled: false, origins: [] };
  const parts = String(raw).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { enabled: true, origins: null };
  const normalized = [];
  for (const part of parts) {
    if (part.includes('*')) {
      const m = WILDCARD_HOST_RE.exec(part);
      if (!m) return { enabled: true, origins: null };
      normalized.push(`https://*.${m[1].toLowerCase()}`);
      continue;
    }
    let parsed;
    try { parsed = new URL(part); } catch { return { enabled: true, origins: null }; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      return { enabled: true, origins: null };
    }
    normalized.push(parsed.origin);
  }
  return { enabled: true, origins: [...new Set(normalized)] };
};

const EMBED_CALLBACK_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Danil</title>
</head>
<body>
<p id="status">Completando inicio de sesión…</p>
<script src="/auth/embed-callback.js"></script>
</body>
</html>`;

const EMBED_CALLBACK_JS = `(function () {
  var params = new URLSearchParams(window.location.search);
  var payload = {
    type: 'danil:embed-auth',
    code: params.get('code') || '',
    state: params.get('state') || '',
    error: params.get('error') || ''
  };
  var el = document.getElementById('status');
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, window.location.origin);
      if (el) el.textContent = 'Sesión iniciada. Puedes cerrar esta ventana.';
      window.close();
      return;
    }
  } catch (e) {}
  if (el) el.textContent = 'No se pudo comunicar con la ventana de Danil. Cierra esta ventana e inténtalo de nuevo.';
})();`;

const embedCallbackResponse = (pathname) => {
  const isJs = pathname === '/auth/embed-callback.js';
  return new Response(isJs ? EMBED_CALLBACK_JS : EMBED_CALLBACK_HTML, {
    status: 200,
    headers: {
      'Content-Type': isJs ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
};

const withEmbedFrameAncestors = (response, origins) => {
  const csp = response.headers.get('Content-Security-Policy');
  const directive = `frame-ancestors ${origins.join(' ')}`;
  const nextCsp = csp
    ? /frame-ancestors\s+[^;]+/i.test(csp)
      ? csp.replace(/frame-ancestors\s+[^;]+/i, directive)
      : `${csp}; ${directive}`
    : directive;
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', nextCsp);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

/** Assets only: every service request is made directly to the configured edge. */
export default {
  async fetch(request, env) {
    const hosts = entryHosts(env.ENTRY_HOST);
    const url = new URL(request.url);
    // Sin hosts configurados (o malformados) no hay despliegue que atender: nunca un host por omisión.
    if (hosts.size === 0 || !hosts.has(url.hostname.toLowerCase()) || url.protocol !== 'https:') return json('not_found', 404);
    const embed = embedAncestors(env.EMBED_FRAME_ANCESTORS);
    if (embed.enabled && embed.origins === null) return dependencyProblem('invalid_embed_ancestors');
    if (url.pathname === '/terminus' || url.pathname.startsWith('/terminus/')) {
      if (!['GET', 'HEAD'].includes(request.method)) return json('method_not_allowed', 405);
      url.pathname = url.pathname.slice('/terminus'.length) || '/';
      return new Response(null, { status: 308, headers: { Location: url.href, 'Cache-Control': 'no-store' } });
    }
    if (embed.enabled && (url.pathname === '/auth/embed-callback' || url.pathname === '/auth/embed-callback.js')) {
      if (!['GET', 'HEAD'].includes(request.method)) return json('method_not_allowed', 405);
      return embedCallbackResponse(url.pathname);
    }
    if (/^\/(alpha-api|v1)(\/|$)/.test(url.pathname) || /^\/auth\//.test(url.pathname)) return json('not_found', 404);
    if (!['GET', 'HEAD'].includes(request.method)) return json('method_not_allowed', 405);
    if (!env.TERMINUS_WEB) return dependencyProblem('assets_unavailable');
    try {
      const response = await env.TERMINUS_WEB.fetch(new Request(request, { signal: upstreamSignal(env, request.signal) }));
      return embed.enabled ? withEmbedFrameAncestors(response, embed.origins) : response;
    } catch (error) {
      logDependency('assets_fetch', error);
      return dependencyProblem('assets_unavailable');
    }
  },
};
