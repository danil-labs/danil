import assert from "node:assert/strict";
import test from "node:test";
import { EdgeError, edgeTransport } from "../src/edge.ts";
import {
  clearEmbedTokens,
  getEmbedAccessToken,
  isEmbedHost,
  setEmbedHostForTests,
  setEmbedTokens,
} from "../src/embed-auth.ts";
import { executePluginProxyHttp } from "../src/messaging-proxy.ts";

const EDGE = "https://edge.danil.ai";

test("isEmbedHost matches only embed.danil.ai", () => {
  setEmbedHostForTests(null);
  assert.equal(isEmbedHost({ hostname: "embed.danil.ai" }), true);
  assert.equal(isEmbedHost({ hostname: "EMBED.DANIL.AI" }), true);
  assert.equal(isEmbedHost({ hostname: "app.danil.ai" }), false);
  assert.equal(isEmbedHost({ hostname: "beta.danil.ai" }), false);
  assert.equal(isEmbedHost({ hostname: "evil-embed.danil.ai" }), false);
});

test("edgeTransport in embed mode uses Bearer token, skips CSRF, refreshes once on 401 and routes logout to desk/logout", async () => {
  setEmbedHostForTests(true);
  clearEmbedTokens();
  try {
    const emptyTransport = edgeTransport({ origin: EDGE, timeoutMs: 5000 }, async () => {
      throw new Error("should not call network without token");
    });
    await assert.rejects(
      () => emptyTransport.call("identity/sessions"),
      (err: unknown) => err instanceof EdgeError && err.status === 401 && err.code === "not_authenticated",
    );

    setEmbedTokens({ access_token: "tok_old", refresh_token: "ref_1", expires_in: 3600 }, EDGE);
    const seen: Array<{ url: string; method: string; auth: string | null; creds: RequestCredentials | undefined }> = [];
    let refreshed = false;
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const auth = new Headers(init?.headers).get("authorization");
      seen.push({ url, method, auth, creds: init?.credentials });
      if (url === `${EDGE}/v1/identity/desk/refresh`) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { grant_type?: string; client_id?: string; refresh_token?: string };
        assert.equal(body.grant_type, "refresh_token");
        assert.equal(body.client_id, "danil-desktop");
        assert.equal(body.refresh_token, "ref_1");
        refreshed = true;
        return Response.json({ access_token: "tok_new", refresh_token: "ref_2", expires_in: 3600 });
      }
      if (url === `${EDGE}/v1/identity/sessions` && auth === "Bearer tok_old") {
        return new Response(null, { status: 401 });
      }
      if (url === `${EDGE}/v1/identity/desk/logout`) {
        return new Response(null, { status: 204 });
      }
      return Response.json({ ok: true });
    };

    const transport = edgeTransport({ origin: EDGE, timeoutMs: 5000 }, fakeFetch);
    const res = await transport.call("identity/sessions");
    assert.equal(res.status, 200);
    assert.equal(refreshed, true);
    assert.equal(getEmbedAccessToken(), "tok_new");
    assert.equal(seen[0]?.creds, "omit");

    // Mutation skips /v1/identity/csrf in embed mode.
    await transport.mutation("workspaces", { method: "POST", body: "{}" });
    assert.equal(seen.some((s) => s.url.includes("/identity/csrf")), false);

    // Logout calls /v1/identity/desk/logout and clears RAM tokens.
    const logoutRes = await transport.mutation("identity/logout");
    assert.equal(logoutRes.status, 204);
    assert.equal(getEmbedAccessToken(), null);
    assert.equal(seen.some((s) => s.url === `${EDGE}/v1/identity/desk/logout`), true);
  } finally {
    clearEmbedTokens();
    setEmbedHostForTests(null);
  }
});

test("executePluginProxyHttp in embed mode attaches Bearer token and skips CSRF", async () => {
  setEmbedHostForTests(true);
  setEmbedTokens({ access_token: "tok_msg", refresh_token: "ref_msg", expires_in: 3600 }, EDGE);
  try {
    const calls: Array<{ url: string; auth: string | null; creds: RequestCredentials | undefined }> = [];
    const reply = await executePluginProxyHttp(
      { method: "POST", path: "/v1/messaging/messages", body: { text: "hola" }, workspaceId: "561" },
      {
        origin: EDGE,
        fetcher: async (input, init) => {
          calls.push({
            url: String(input),
            auth: new Headers(init?.headers).get("authorization"),
            creds: init?.credentials,
          });
          return Response.json({ sent: true }, { status: 201 });
        },
      },
    );
    assert.equal(reply.status, 201);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.auth, "Bearer tok_msg");
    assert.equal(calls[0]?.creds, "omit");
  } finally {
    clearEmbedTokens();
    setEmbedHostForTests(null);
  }
});
