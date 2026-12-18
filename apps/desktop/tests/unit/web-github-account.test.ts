import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/catalog.ts";
import { webGithubAccount } from "../../src/web/github-account.ts";
import { notHere } from "../../../../packages/ui/src/lib/github-account-failures.ts";
import { type BrowserHost, createWebTransport } from "../../src/web/transport.ts";
import type { EdgeTransport } from "../../../../packages/platform-client/src/edge.ts";
import { composeControlPlane, webEdgeGithubAccount } from "../../../../packages/session/src/github-account.ts";
import { createWebTransport as m1_createWebTransport, type BrowserHost as m1_BrowserHost } from "../../../../packages/session/src/transport.ts";
import { accountPathDown, githubAccountFailureOf } from "../../../../packages/ui/src/lib/github-account-failures.ts";

{
{
/**
 * En la web GitHub de la persona lo contesta credentials (`/v1/credentials/github*`)
 * con su sesión (`web/github-account.ts` dentro de `web/transport.ts`): no llega a
 * ninguna máquina, vuelve a esta misma página y sus fallos tienen la forma de
 * los del motor.
 */

type Seen = { url: string; method?: string; headers?: Record<string, string>; body?: string };

const host: BrowserHost = {
  openUrl: () => {},
  confirm: () => true,
  alert: () => {},
  reload: () => {},
  writeText: async () => {},
  readText: async () => "",
};

function setup(reply: (seen: Seen) => { status: number; body: unknown }, href = "https://app.danil.ai/?github=connected#ajustes") {
  const seen: Seen[] = [];
  const engine: string[] = [];
  let unauthorized = 0;
  const github = webGithubAccount({
    source: {
      endpoint: "https://edge.example",
      getToken: async () => "jwt",
      fetch: async (url, init) => {
        const s = { url, method: init?.method, headers: init?.headers, body: init?.body };
        seen.push(s);
        const { status, body } = reply(s);
        return { status, ok: status >= 200 && status < 300, json: async () => body };
      },
    },
    onUnauthorized: () => void unauthorized++,
    href: () => href,
  });
  const transport = createWebTransport(
    {
      handle: async (command) => {
        engine.push(command);
        return "de la máquina";
      },
    },
    "0.0.0",
    host,
    github,
  );
  return { transport, seen, engine, unauthorized: () => unauthorized };
}

test("github_account_* va a credentials con la sesión y no a una máquina", async () => {
  const { transport, seen, engine } = setup((s) =>
    s.url.endsWith("/authorize")
      ? { status: 200, body: { url: "https://github.com/login/oauth/authorize?state=s", expires_at: null } }
      : s.method === "DELETE"
        ? { status: 200, body: { ok: true } }
        : { status: 200, body: { connected: true, status: "active", login: "nosoypoot", avatar: null, version: 2, install_url: "https://github.com/apps/danil-app/installations/new" } },
  );
  const status = (await transport.handle("github_account_status", { scope: "fqgx1w8m" })) as { connected: boolean; login: string };
  assert.equal(status.connected, true);
  assert.equal(status.login, "nosoypoot");
  assert.equal(seen[0]?.url, "https://edge.example/v1/credentials/github");
  assert.equal(seen[0]?.headers?.authorization, "Bearer jwt");

  const authorize = (await transport.handle("github_account_authorize", { scope: "fqgx1w8m" })) as { url: string };
  assert.equal(authorize.url, "https://github.com/login/oauth/authorize?state=s");
  assert.deepEqual(JSON.parse(seen[1]?.body ?? "null"), { return_to: "https://app.danil.ai/" }, "vuelve a esta página, sin la marca de la vuelta anterior");

  assert.deepEqual(await transport.handle("github_account_disconnect", { scope: "fqgx1w8m" }), { ok: true });
  assert.equal(seen[2]?.method, "DELETE");
  assert.equal(seen[2]?.url, "https://edge.example/v1/credentials/github");

  assert.deepEqual(engine, [], "ninguna máquina recibió nada");
  assert.equal(await transport.handle("list_projects", {}), "de la máquina", "lo demás sigue yendo a las máquinas");
  assert.deepEqual(engine, ["list_projects"]);
});

test("los fallos del Worker llegan como los del motor; un 401 renueva la sesión", async () => {
  const codes: Record<string, { status: number; body: unknown }> = {
    "/github": { status: 403, body: { type: "about:blank", status: 403, code: "workspace_not_linked" } },
    "/installations": { status: 409, body: { type: "about:blank", status: 409, code: "github_reauthorize" } },
    "/authorize": { status: 401, body: null },
  };
  const { transport, unauthorized } = setup((s) => codes[Object.keys(codes).find((k) => s.url.endsWith(k)) ?? ""] ?? { status: 500, body: null });
  await assert.rejects(transport.handle("github_account_status", { scope: "w" }), (e: { what: unknown; detail: string }) => {
    assert.equal(e.detail, "credentials.error.workspace_not_linked");
    assert.equal(e.what, "Esta computadora no tiene sesión de Danil para este workspace. Inicia sesión en Danil para que tus tareas usen tu GitHub.");
    return true;
  });
  await assert.rejects(transport.handle("github_account_installations", { scope: "w" }), { detail: "credentials.error.github_reauthorize" });
  await assert.rejects(transport.handle("github_account_authorize", { scope: "w" }), { detail: "credentials.error.unauthorized" });
  assert.equal(unauthorized(), 1);
});

test("las instalaciones llegan de credentials con su página", async () => {
  const installations = {
    installations: [
      { key: "danil-labs", installation_id: 7, account: { login: "danil-labs", type: "Organization", avatar: null, avatar_data_url: "data:image/png;base64,AAAA" }, repository_selection: "all", html_url: "https://github.com/organizations/danil-labs/settings/installations/7" },
      { key: "nosoypoot", installation_id: 8, account: { login: "nosoypoot", type: "User" }, repository_selection: "selected" },
    ],
    install_url: "https://github.com/apps/danil/installations/new?state=s",
  };
  const { transport, seen, engine } = setup(() => ({ status: 200, body: installations }));
  const listed = (await transport.handle("github_account_installations", { scope: "w" })) as {
    installations: { html_url: string | null; repository_selection: string | null; account: { avatar_data?: string | null; avatar_data_url?: string | null } }[];
    install_url: string | null;
  };
  assert.equal(seen[0]?.url, "https://edge.example/v1/credentials/github/installations");
  assert.deepEqual(listed.installations.map((i) => [i.html_url, i.repository_selection]), [
    ["https://github.com/organizations/danil-labs/settings/installations/7", "all"],
    [null, "selected"],
  ]);
  assert.equal(listed.install_url, "https://github.com/apps/danil/installations/new?state=s");
  // La web pasa la foto incrustada tal cual: la lee el mismo lector que la ventana.
  const logo = listed.installations[0]?.account;
  assert.equal(logo?.avatar_data ?? logo?.avatar_data_url, "data:image/png;base64,AAAA");
  assert.deepEqual(engine, []);
});

test("an account Worker that does not answer, seen through the relay, stays silent and keeps the local connection", async () => {
  const { silent } = await import("../../../../packages/ui/src/lib/github-account-failures.ts");
  for (const e of [
    { what: { clave: "providers.github.account.unavailable" }, detail: "unsupported" },
    { what: { clave: "shell.service.failed" }, detail: { what: { clave: "x.y" }, detail: "unsupported" } },
    { what: { clave: "shell.service.failed" }, detail: "command_failed" },
  ]) {
    assert.ok(notHere(e), JSON.stringify(e));
    assert.ok(silent(e), JSON.stringify(e));
  }
});
}

// Merged from web-github-control-plane.test.ts
{
const host: m1_BrowserHost = {
  openUrl: () => {},
  confirm: () => true,
  alert: () => {},
  reload: () => {},
  writeText: async () => {},
  readText: async () => "",
};

test("webEdgeGithubAccount routes github_account_* commands over EdgeTransport without hitting engine", async () => {
  const calls: { method: string; path: string; body?: string }[] = [];
  const transport: EdgeTransport = {
    call: async (path) => {
      calls.push({ method: "GET", path });
      if (path === "credentials/github") {
        return new Response(JSON.stringify({ connected: false, status: null, login: null, avatar: null, version: null, install_url: "https://github.com/apps/danil" }), { status: 200 });
      }
      if (path === "credentials/github/installations") {
        return new Response(JSON.stringify({ installations: [], install_url: null }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    },
    mutation: async (path, init) => {
      calls.push({ method: init?.method ?? "POST", path, body: typeof init?.body === "string" ? init.body : undefined });
      if (path === "credentials/github/authorize") {
        return new Response(JSON.stringify({ url: "https://github.com/login/oauth/authorize", expires_at: null, opened: false }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    },
  };

  let engineCalls = 0;
  const sessionHandler = {
    answers: (cmd: string) => cmd === "danil_session_status",
    handle: async () => ({ state: "connected", sessions: [] }),
  };
  const githubHandler = webEdgeGithubAccount("https://api.danil.ai", transport, () => "https://alfa.danil.ai/?github=ok");
  const web = m1_createWebTransport(
    { handle: async () => { engineCalls++; throw { detail: "no_machine" }; } },
    "0.3.5",
    host,
    composeControlPlane(sessionHandler, githubHandler),
  );

  const status = await web.handle("github_account_status", { scope: "ws_1" }) as { connected: boolean; install_url: string };
  assert.equal(status.connected, false);
  assert.equal(status.install_url, "https://github.com/apps/danil");

  const auth = await web.handle("github_account_authorize", { scope: "ws_1" }) as { url: string };
  assert.equal(auth.url, "https://github.com/login/oauth/authorize");
  const authCall = calls.find((c) => c.path === "credentials/github/authorize");
  const authBody = JSON.parse(authCall?.body ?? "{}") as { return_to?: string };
  assert.equal(authBody.return_to, "https://alfa.danil.ai/");

  const session = await web.handle("danil_session_status") as { state: string };
  assert.equal(session.state, "connected");
  assert.equal(engineCalls, 0, "engine router must not be called for control plane commands");
});
}
}

// Merged from github-account-failures.test.ts
{
/**
 * En una máquina de organización el camino de la cuenta (`github_account_*`) no
 * llega por el relay: esos códigos no se pintan como error del panel, y lo que sí
 * se pinta dice qué falló en vez del código a secas.
 */

test("account-path codes from the relay fall back to the local connection", () => {
  for (const code of ["unsupported", "command_failed", "not_linked", "unavailable"]) {
    assert.equal(accountPathDown({ detail: code }), true, code);
    assert.equal(accountPathDown({ detail: `credentials.error.${code}` }), true, code);
  }
  assert.equal(accountPathDown({ detail: "credentials.error.license_required" }), false);
  assert.equal(accountPathDown({ detail: "credentials.error.github_unavailable" }), false);
});

test("an unknown code is shown with the operation's sentence, keeping the code as detail", () => {
  const f = githubAccountFailureOf({ detail: "command_failed" }, "Could not read") as { what: unknown; detail: string };
  assert.equal(f.what, "Could not read");
  assert.equal(f.detail, "credentials.error.command_failed");
  const g = githubAccountFailureOf({ detail: "command_failed" }) as { what: unknown };
  assert.equal(typeof g.what, "string");
  assert.notEqual(g.what, "command_failed");
});

test("github_token_quota_reached se traduce como fallo accionable conocido", () => {
  const f = githubAccountFailureOf({ detail: "credentials.error.github_token_quota_reached" }) as { what: unknown; detail: string };
  assert.equal(f.detail, "credentials.error.github_token_quota_reached");
  assert.equal(typeof f.what, "string");
  assert.ok(String(f.what).includes("10"));
});
}

// Aislamiento por (person_id, organization_id) y cuota 409 en webGithubAccount
{
test("webGithubAccount indexa por (person_id, organization_id), aísla Org A/B/C e invalida solo Org A", async () => {
  let active = { personId: "user_a", organizationId: "org_a" };
  const invalidated: Array<{ personId: string; organizationId: string }> = [];
  const repliesByOrg: Record<string, { status: number; body: unknown }> = {
    org_a: {
      status: 200,
      body: {
        connected: true,
        status: "active",
        login: "corp-dev",
        avatar: null,
        version: 1,
        install_url: "https://github.com/apps/danil-app/installations/new",
        organization_id: "org_a",
        scope: "organization",
        github_user_connections: { active: 8, limit: 10, warning: true },
      },
    },
    org_b: {
      status: 200,
      body: {
        connected: false,
        status: null,
        login: null,
        avatar: null,
        version: null,
        install_url: "https://github.com/apps/danil-app/installations/new",
        organization_id: "org_b",
        scope: "organization",
      },
    },
    org_c: {
      status: 200,
      body: {
        connected: true,
        status: "active",
        login: "personal-dev",
        avatar: null,
        version: 2,
        install_url: "https://github.com/apps/danil-app/installations/new",
        organization_id: "org_c",
        scope: "organization",
      },
    },
  };

  const github = webGithubAccount({
    source: {
      endpoint: "https://edge.example",
      getToken: async () => "jwt",
      fetch: async (url, init) => {
        if (init?.method === "DELETE") {
          return { status: 200, ok: true, json: async () => ({ ok: true }) };
        }
        if (url.endsWith("/authorize") && active.organizationId === "org_b") {
          return {
            status: 409,
            ok: false,
            json: async () => ({
              type: "urn:danil:problem:github_token_quota_reached",
              status: 409,
              code: "github_token_quota_reached",
            }),
          };
        }
        const reply = repliesByOrg[active.organizationId]!;
        return { status: reply.status, ok: reply.status < 300, json: async () => reply.body };
      },
    },
    href: () => "https://app.danil.ai/",
    scope: () => active,
    onInvalidate: (scope) => invalidated.push(scope),
  });

  // Org A conectada (@corp-dev) con aviso de cuota
  const stA = (await github.handle("github_account_status", {})) as { connected: boolean; login: string; github_user_connections?: { warning: boolean } };
  assert.equal(stA.connected, true);
  assert.equal(stA.login, "corp-dev");
  assert.equal(stA.github_user_connections?.warning, true);

  // Org B desconectada y al intentar conectar devuelve 409 github_token_quota_reached
  active = { personId: "user_a", organizationId: "org_b" };
  const stB = (await github.handle("github_account_status", {})) as { connected: boolean };
  assert.equal(stB.connected, false);
  await assert.rejects(github.handle("github_account_authorize", {}), {
    detail: "credentials.error.github_token_quota_reached",
  });

  // Org C conectada con otra cuenta (@personal-dev)
  active = { personId: "user_a", organizationId: "org_c" };
  const stC = (await github.handle("github_account_status", {})) as { connected: boolean; login: string };
  assert.equal(stC.connected, true);
  assert.equal(stC.login, "personal-dev");

  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_a" })?.status?.login, "corp-dev");
  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_b" })?.status?.connected, false);
  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_c" })?.status?.login, "personal-dev");
  assert.equal(github.snapshot({ personId: "user_other", organizationId: "org_a" }), null);

  // Desconectar Org A invalida únicamente Org A y deja Org B y Org C intactas.
  active = { personId: "user_a", organizationId: "org_a" };
  await github.handle("github_account_disconnect", {});
  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_a" }), null);
  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_b" })?.status?.connected, false);
  assert.equal(github.snapshot({ personId: "user_a", organizationId: "org_c" })?.status?.login, "personal-dev");
  assert.deepEqual(invalidated, [{ personId: "user_a", organizationId: "org_a" }]);
});
}
