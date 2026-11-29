export { DesktopCodeStore } from './desktop-code-store.mjs';
import { upstreamSignal } from './transport.mjs';
import { dependencyProblem, logDependency } from './dependency-error.mjs';

const json = (error, status) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

/** `ENTRY_HOST` is a comma-separated host list; one malformed token empties it (fail closed). */
const entryHosts = (raw) => {
  const hosts = (raw ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return hosts.length > 0 && hosts.every((h) => /^[a-z0-9.-]+$/.test(h)) ? new Set(hosts) : new Set();
};

/** Assets only: every service request is made directly to the configured edge. */
export default {
  async fetch(request, env) {
    const hosts = entryHosts(env.ENTRY_HOST);
    const url = new URL(request.url);
    // Sin hosts configurados (o malformados) no hay despliegue que atender: nunca un host por omisión.
    if (hosts.size === 0 || !hosts.has(url.hostname.toLowerCase()) || url.protocol !== 'https:') return json('not_found', 404);
    if (url.pathname === '/terminus' || url.pathname.startsWith('/terminus/')) {
      if (!['GET', 'HEAD'].includes(request.method)) return json('method_not_allowed', 405);
      url.pathname = url.pathname.slice('/terminus'.length) || '/';
      return new Response(null, { status: 308, headers: { Location: url.href, 'Cache-Control': 'no-store' } });
    }
    if (/^\/(alpha-api|v1)(\/|$)/.test(url.pathname) || /^\/auth\//.test(url.pathname)) return json('not_found', 404);
    if (!['GET', 'HEAD'].includes(request.method)) return json('method_not_allowed', 405);
    if (!env.TERMINUS_WEB) return dependencyProblem('assets_unavailable');
    try {
      return await env.TERMINUS_WEB.fetch(new Request(request, { signal: upstreamSignal(env, request.signal) }));
    } catch (error) {
      logDependency('assets_fetch', error);
      return dependencyProblem('assets_unavailable');
    }
  },
};
