import { creditsBalanceReads } from "../../../../packages/platform-client/src/treasury.ts";
import { createDanilQueryClient } from "../../../../packages/platform-client/src/queries.ts";
import { activeGroupCredits } from "../../src/web/active-group-credits.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { platformSession, PlatformSessionError } from "../../../../packages/session/src/platform-session.ts";
import { webSessionDeployment } from "../../../../packages/session/src/session-config.ts";
import { buildIdOfHtml, offersBuild, WEB_BUILD_META } from "../../../../packages/session/src/build-id.ts";
import { webBuildId } from "../../scripts/web-build-id.mjs";
import { capabilityList } from "../../../../packages/platform-client/src/capabilities.ts";
import { readCapabilities, supports } from "../../src/web/service-capabilities.ts";
import { createWebEventQueue } from "../../../../packages/features/machines/src/model/web-event-queue.ts";
import { phoneRoute } from "../../src/web/phone.ts";
import { PHONE_QUERY, WEB_LAYOUT_KEY } from "../../../../packages/ui/src/index.ts";
import { readFileSync } from "node:fs";

{
{

test("deployment rejects missing or invalid HTTPS origins and invalid timeouts", () => {
  for (const origin of [undefined, "", "   ", "not-a-url", "//edge.test", "http://api.danil.ai",
    "http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787", "ftp://edge.test",
    "https://edge.test/path", "https://edge.test/?query=1", "https://edge.test/#fragment",
    "https://edge.test:invalid", "https://[invalid]",
    "https://user:password@edge.test", "https:edge.test", "https:/edge.test",
    "https://edge.test/path/..", "https://edge.test\\", "https://edge.test\n"]) {
    assert.throws(() => webSessionDeployment({ DANIL_WEB_API_ORIGIN: origin }),
      /DANIL_WEB_API_ORIGIN.*required.*HTTPS origin/);
  }
  for (const timeout of ["0", "60001", "1.5", "NaN"]) {
    assert.throws(() => webSessionDeployment({ DANIL_WEB_API_ORIGIN: "https://edge.test", DANIL_WEB_API_TIMEOUT_MS: timeout }),
      /Invalid DANIL_WEB_API_TIMEOUT_MS/);
  }
});

test("cookie session reads profile and all workspace pages, selects with CSRF and logs out", async () => {
  const calls: Request[] = [];
  const request: typeof fetch = async (input, init) => {
    const r = new Request(input, init);
    calls.push(r);
    assert.equal(r.credentials, "include");
    assert.equal(r.cache, "no-store");
    assert.equal(r.redirect, "error");
    assert.equal(r.headers.has("authorization"), false);
    assert.equal(r.headers.has("x-danil-workspace"), false);
    const url = new URL(r.url);
    assert.equal(url.origin, "https://api.danil.ai");
    if (url.pathname.endsWith("/me")) return Response.json({ id: "user_A", name: "A", workspace: "11", organizations: [] });
    if (url.pathname.endsWith("/csrf")) return Response.json({ csrf_token: "bound-to-session" });
    if (url.pathname.endsWith("/logout")) {
      assert.equal(r.headers.get("x-csrf-token"), "bound-to-session");
      return new Response(null, { status: 204 });
    }
    assert.equal(url.pathname, "/v1/workspaces");
    return Response.json({ items: [{ id: url.search ? "9007199254740993" : "11", org: "org_A", name: "Workspace", role: "owner" }], next_cursor: url.search ? null : "opaque+/=" });
  };
  const api = platformSession({ origin: "https://api.danil.ai", timeoutMs: 1000 }, request);
  assert.equal(new URL(api.loginUrl("https://app.danil.ai/")).searchParams.get("return_to"), "https://app.danil.ai/");
  const returnTo = "https://app.danil.ai/";
  assert.deepEqual(Object.fromEntries(new URL(api.loginUrl(returnTo, "org_A")).searchParams), {
    return_to: returnTo, organization_id: "org_A",
  });
  assert.deepEqual(Object.fromEntries(new URL(api.loginUrl(returnTo, "org_A", "select_account")).searchParams), {
    return_to: returnTo, organization_id: "org_A", prompt: "select_account",
  });
  assert.deepEqual(Object.fromEntries(new URL(api.loginUrl(returnTo, "org_A", undefined, "add")).searchParams), {
    return_to: returnTo, organization_id: "org_A", mode: "add",
  });
  assert.deepEqual(Object.fromEntries(new URL(api.loginUrl(returnTo, undefined, undefined, "add")).searchParams), {
    return_to: returnTo, mode: "add",
  });
  assert.equal((await api.me()).id, "user_A");
  assert.deepEqual((await api.workspaces()).map(w => w.id), ["11", "9007199254740993"]);
  await api.logout();
  assert.equal(calls.filter(r => r.method === "POST").length, 1);
});

test("credits use the authenticated organization even without a workspace", async () => {
  const paths: string[] = [];
  let balanceOrg = "org_A";
  const api = platformSession({ origin: "https://edge.test", timeoutMs: 1000 }, async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    paths.push(path);
    assert.equal(request.method, "GET");
    assert.equal(request.credentials, "include");
    assert.equal(request.headers.has("x-danil-workspace"), false);
    if (path === "/v1/identity/me") return Response.json({
      id: "user_A", name: "A", workspace: null, organizations: [], active_organization_id: "org_A",
    });
    assert.equal(path, "/v1/credits/balance");
    return Response.json({ organization_id: balanceOrg, available: { currency: "MXN", amount_micro: "1000000000" } });
  });
  const profile = await api.me();
  const signal = new AbortController().signal;
  assert.equal(await api.creditsBalance(profile.active_organization_id, signal), 1000);
  balanceOrg = "org_B";
  assert.equal(await api.creditsBalance(profile.active_organization_id, signal), null);
  assert.equal(await api.creditsBalance(null, signal), null);
  assert.deepEqual(paths, ["/v1/identity/me", "/v1/credits/balance", "/v1/credits/balance"]);
});

test("invalid bodies, repeated cursors and expired requests fail without partial success", async () => {
  const options = { origin: "https://api.danil.ai", timeoutMs: 10 };
  await assert.rejects(platformSession(options, async () => Response.json({ access_token: "must-not-be-a-profile" })).me());
  await assert.rejects(platformSession(options, async () => Response.json({ items: [], next_cursor: "loop" })).workspaces());
  const api = platformSession(options, async (_input, init) => new Promise((_resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("request did not abort")), 1000);
    init?.signal?.addEventListener("abort", () => { clearTimeout(deadline); reject(init.signal?.reason); }, { once: true });
  }));
  await assert.rejects(api.me(), { name: "TimeoutError" });
});

for (const status of [200, 201]) test(`promo redemption HTTP ${status} uses the cookie organization and CSRF`, async () => {
  const api = platformSession({ origin: 'https://edge.danil.ai', timeoutMs: 1000 }, async (input, init) => {
    const req = new Request(input, init);
    assert.equal(req.credentials, 'include');
    assert.equal(req.headers.has('authorization'), false);
    if (req.url.endsWith('/identity/csrf')) return Response.json({ csrf_token: 'csrf' });
    assert.equal(req.url, 'https://edge.danil.ai/v1/workspaces/promo/redeem');
    assert.equal(req.method, 'POST');
    assert.equal(req.headers.get('x-csrf-token'), 'csrf');
    assert.equal(req.headers.get('idempotency-key'), 'promo-attempt');
    assert.deepEqual(await req.json(), { code: 'ABCDEFGHIJKLMNOP' });
    return Response.json({ entitlement: { kind: 'ram_bonus', amount: { ram_gb: 2 }, state: 'active' },
      ...(status === 200 ? { machine: { state: 'future-state', extra: true } } : {}), future: true }, { status });
  });
  assert.deepEqual(await api.redeemPromo('ABCDEFGHIJKLMNOP', 'promo-attempt'),
    status === 200 ? { machine: { state: 'future-state' } } : {});
});

test("promo preserves error HTTP statuses and codes without retrying", async () => {
  for (const [status, code] of [[422, 'promo_code_invalid'], [409, 'promo_already_active'],
    [409, 'organization_has_machine'], [403, 'promo_admin_required'], [404, null], [501, null]] as const) {
    const api = platformSession({ origin: 'https://edge.danil.ai', timeoutMs: 1000 }, async (input) =>
      String(input).endsWith('/csrf') ? Response.json({ csrf_token: 'csrf' }) :
        Response.json({ code }, { status, headers: { 'content-type': 'application/problem+json' } }));
    await assert.rejects(api.redeemPromo('ABCDEFGHIJKLMNOP', 'attempt'),
      (e: unknown) => e instanceof PlatformSessionError && e.status === status && e.code === code);
  }
});

test("both grouped consumers discard a response without the matching echo and can retry", async () => {
  let echo = false;
  const api = platformSession({ origin: "https://edge.test", timeoutMs: 1000 }, async () => Response.json({ organization_id: "org_A", available: { currency: "MXN", amount_micro: "1000000" } }, { headers: echo ? { "X-Danil-Session-Applied": "a" } : {} }));
  await assert.rejects(api.creditsBalance("org_A", new AbortController().signal, "a"), { detail: "session_echo_mismatch" });
  echo = true;
  assert.equal((await api.groupAccount.send("a", "GET", "/v1/credits/balance")).status, 200);
});

for (const status of [404, 501]) test(`legacy sessions HTTP ${status} preserves the active organization balance without a workspace`, async () => {
  let reads = 0;
  const api = platformSession({ origin: "https://edge.test", timeoutMs: 1000 }, async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("identity/sessions")) return Response.json({}, { status });
    reads++; assert.equal(request.headers.has("X-Danil-Session"), false);
    return Response.json({ organization_id: "org_A", available: { currency: "MXN", amount_micro: "1000000" } });
  });
  assert.equal(await activeGroupCredits(api, "org_A").readBalance(new AbortController().signal), 1);
  assert.equal(reads, 1);
});

test("web context preserves short roles and drops overly long ones", async () => {
  for (const role of ["owner", "admin", undefined, "future-role", "member", "guest", "x".repeat(129)]) {
    const api = platformSession({ origin: "https://edge.test", timeoutMs: 1000 }, async () => Response.json({ default_context: "a", items: [{ contexts: [{ context_id: "a", org: "org_A", role }] }] }));
    assert.equal((await api.groupAccount.current())?.role, role && role.length > 128 ? undefined : role);
  }
});

test("a scoped credits read never keeps a non-2xx answer", async () => {
  let calls = 0;
  let status = 503;
  const reader = creditsBalanceReads({ call: async () => { calls++; return Response.json({ organization_id: "org_A" }, { status, headers: { "X-Danil-Session-Applied": "a" } }); } } as never, createDanilQueryClient());
  assert.equal((await reader.read("a")).status, 503);
  await new Promise((resolve) => setTimeout(resolve, 0));
  status = 200;
  assert.equal((await reader.read("a")).status, 200, "the failure was not held");
  await reader.read("a");
  assert.equal(calls, 2, "the good answer is shared");
});

test("the plan notice reads the balance through the window's shared credits read: one GET per context", async () => {
  const { readCreditsSplit, shareCreditsBalance, clearPlanAccessCache } = await import("../../../../packages/platform-client/src/organization-access.ts");
  let balanceReads = 0;
  const api = platformSession({ origin: "https://edge.test", timeoutMs: 1000 }, async (input) => {
    const url = String(input);
    if (url.endsWith("/v1/credits/balance")) {
      balanceReads++;
      return Response.json({ organization_id: "org_A", available: { currency: "MXN", amount_micro: "5000000" }, purchased: { currency: "MXN", amount_micro: "3000000" }, included: { currency: "MXN", amount_micro: "2000000" } }, { headers: { "X-Danil-Session-Applied": "a", "X-Danil-Session-Applied-Org": "org_A" } });
    }
    return new Response(null, { status: 404 });
  }, () => "org_A");
  try {
    clearPlanAccessCache();
    assert.equal(await api.creditsBalance("org_A", new AbortController().signal, "a"), 5);
    const split = await readCreditsSplit({ organization_id: "org_A", plan_key: "team", state: "active", edition: null, payer: true }, "a");
    assert.deepEqual(split, { organization_id: "org_A", purchased: 3, included: 2 });
    assert.equal(balanceReads, 1);
  } finally {
    shareCreditsBalance(null);
    clearPlanAccessCache();
  }
});
}

// Merged from web-build-id.test.ts
{
/**
 * El aviso «Nueva versión de esta página» (`packages/session/src/UpdateNotice.tsx`)
 * compara el id de build que trae `index.html` con el de la página desplegada.
 * Antes comparaba la entrada y la primera hoja de estilo del documento vivo, pero
 * la app agrega hojas al `<head>` al correr y el HTML servido no trae ninguna:
 * las dos nunca coincidían y el aviso salía en cada vuelta a la pestaña.
 */

const files = [
  { fileName: "assets/web-BTWVs_qn.js", content: "console.log(1)" },
  { fileName: "assets/main-1traJeyA.css", content: "body{}" },
  { fileName: "web.html", content: "<html></html>" },
];
const page = (id: string, extra = "") => `<!doctype html><html><head>\n    <meta name="${WEB_BUILD_META}" content="${id}" />${extra}<script type="module" crossorigin src="/assets/web-BTWVs_qn.js"></script></head></html>`;
/** El documento vivo: solo lo que mira `buildIdOfPage`. */
const _live = (html: string) => ({
  querySelector: (sel: string) => {
    const name = /meta\[name="([^"]+)"\]/.exec(sel)?.[1];
    const content = name ? new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`).exec(html)?.[1] : undefined;
    return content === undefined ? null : ({ getAttribute: (a: string) => (a === "content" ? content : null) } as unknown as Element);
  },
});

test("sin id de un lado no se ofrece nada: una página de inicio de sesión, un build viejo o un id mal formado", () => {
  const own = webBuildId(files);
  assert.equal(buildIdOfHtml("<!doctype html><html><head><title>Sign in</title></head></html>"), null);
  assert.equal(buildIdOfHtml(page("not-a-build")), null);
  assert.equal(offersBuild(own, null, null), false);
  assert.equal(offersBuild(null, own, null), false, "una pestaña sin id (build anterior a este cambio) no compara");
});
}

// Merged from web-service-capabilities.test.ts
{

test("capability endpoint compatibility, version/status support, and error statuses", async () => {
  for (const status of [404, 501]) {
    const snapshot = await readCapabilities({ call: async () => new Response(null, { status }) });
    assert.equal(snapshot, null);
    assert.equal(supports(snapshot, "machines"), true, "the caller may probe the old deployment's API");
    const rejected = await readCapabilities({ call: async () => { throw new PlatformSessionError(status, null); } });
    assert.equal(rejected, null);
  }
  for (const [version, status, expected] of [
    [1, "available", true], [1, "degraded", false], [1, "unavailable", false],
    [1, "future-status", false], [2, "available", false],
  ] as const) {
    const snapshot = capabilityList({ contract: "mvp-v1", items: [{ name: "machines", version, status }] });
    assert.equal(supports(snapshot, "machines"), expected);
  }
  for (const status of [401, 403, 429, 503]) {
    await assert.rejects(readCapabilities({ call: async () => new Response(null, { status, headers: { "Retry-After": "7" } }) }),
      error => error instanceof PlatformSessionError && error.status === status && error.retryAfter === "7");
  }
});

test("transport and malformed-response failures propagate without a legacy fallback", async () => {
  const cause = new Error("network unavailable");
  await assert.rejects(readCapabilities({ call: async () => { throw cause; } }), error => error === cause);
  await assert.rejects(readCapabilities({ call: async () => Response.json({ contract: "mvp-v1" }) }));
});

test("one malformed item is ignored instead of discarding the whole list (unknown names and forms are ignored)", async () => {
  const snapshot = await readCapabilities({ call: async () => Response.json({ contract: "mvp-v1", items: [
    { name: "machines", version: 0, status: "available" }, { name: "workspaces", version: 1, status: "available" }, "noise", null,
  ] }) });
  assert.equal(supports(snapshot, "workspaces"), true);
  assert.equal(supports(snapshot, "machines"), false);
});
}
}

// Merged from web-event-queue.test.ts
{
test("a pending web poll wakes immediately and close settles a later reader", async () => {
  const queue = createWebEventQueue();
  const pending = queue.poll();
  queue.push([{ name: "chat", payload: { session: "s", kind: "delta", text: "progress" } }], { replay: true, replayId: "one", cursor: 9 });
  const result = await pending;
  assert.equal(result.batches?.[0].replayId, "one"); assert.equal(result.gap, false);
  const final = queue.poll(); queue.close();
  assert.deepEqual((await final).batches, []);
  queue.push([{ name: "chat", payload: "late" }]); assert.deepEqual((await queue.poll()).batches, []);
});

test("a connection resync wakes the reader without claiming lost live output", async () => {
  const queue = createWebEventQueue();
  const pending = queue.poll();
  queue.push([], { resync: true });
  let page;
  try { page = await Promise.race([pending, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("resync did not wake the reader")), 100))]); } catch (error) { queue.close(); throw error; }
  assert.equal(page.resync, true); assert.equal(page.gap, false);
  queue.push([], { gap: true, cursor: 7 });
  const lost = await queue.poll(); assert.equal(lost.gap, true); assert.equal(lost.resync, false);
  queue.close();
});
}

// Merged from web-phone-route.test.ts
{
const phone = (saved: string | null = null, small = true) => ({ matchMedia: () => ({ matches: small }), sessionStorage: { getItem: () => saved } });

test("la raíz del teléfono misma, una pantalla grande o quien eligió escritorio se quedan", () => {
  assert.equal(phoneRoute({ pathname: "/m/", search: "" }, "/", phone()), null, "sin el teléfono publicado: no hay bucle");
  assert.equal(phoneRoute({ pathname: "/", search: "" }, "/", phone(null, false)), null);
  assert.equal(phoneRoute({ pathname: "/", search: "" }, "/", phone("desktop")), null);
  assert.equal(phoneRoute({ pathname: "/", search: "" }, "/", phone("mobile", false)), "/m/");
});
}

// La regla del teléfono vive copiada en dos scripts sin módulos: aquí se cuida que no se separen.
const desktopPage = readFileSync(new URL("../../web.html", import.meta.url), "utf8");
const phonePage = readFileSync(new URL("../../../mobile/public/index.html", import.meta.url), "utf8");

test("la web y la del teléfono usan la misma regla y la misma elección de una visita", () => {
  for (const page of [desktopPage, phonePage]) {
    assert.ok(page.includes(`matchMedia("${PHONE_QUERY}")`), "la regla copiada es PHONE_QUERY");
    assert.ok(page.includes(`sessionStorage.getItem("${WEB_LAYOUT_KEY}")`), "la elección dura una visita");
  }
});

/** Corre el script de `<base>m/` en un navegador falso y dice adónde lo mandó. */
function leavePhone(pathname: string, small: boolean, session: Record<string, string> = {}): string | null {
  const open = phonePage.indexOf("<script>");
  const close = open < 0 ? -1 : phonePage.indexOf("</script>", open);
  const script = open < 0 || close < 0 ? "" : phonePage.slice(open + "<script>".length, close);
  let went: string | null = null;
  const sessionStorage = { getItem: (k: string) => session[k] ?? null, setItem: (k: string, v: string) => { session[k] = v; } };
  new Function("location", "matchMedia", "sessionStorage", script)(
    { pathname, replace: (to: string) => { went = to; } },
    () => ({ matches: small }),
    sessionStorage,
  );
  return went;
}

test("una tablet que abre la PWA del teléfono va a la versión normal, una vez por visita", () => {
  assert.equal(leavePhone("/m/", false), "/");
  assert.equal(leavePhone("/terminus/m/task/1", false), "/terminus/");
  assert.equal(leavePhone("/m/", true), null, "un teléfono se queda");
  assert.equal(leavePhone("/m/", true, { [WEB_LAYOUT_KEY]: "desktop" }), "/", "pidió escritorio en esta visita");
  assert.equal(leavePhone("/m/", false, { [WEB_LAYOUT_KEY]: "mobile" }), null);
  assert.equal(leavePhone("/m/", false, { "terminus.web.left-phone": "1" }), null, "sin bucle si la raíz lo devuelve");
});
