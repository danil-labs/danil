import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createRoot, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import "../helpers/catalog.ts";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { INTEGRACIONES, type EstadoDeIntegracion, type Integracion } from "../../../../packages/features/onboarding/src/model/tool-cards.ts";
import { createGithubConnector, readGithubAccount } from "../../../../packages/features/onboarding/src/queries/integrations-github.ts";
import { disconnectGithubAccount, type GithubStatus } from "../../../../packages/features/onboarding/src/queries/tool-cards.ts";

const GITHUB_CARD: Integracion = { id: "github", nombre: "GitHub", comun: true, via: "github" };

function harness(handlers: Record<string, (args?: Record<string, unknown>) => unknown>) {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  setMachineRoute(async (command, args) => {
    calls.push({ command, args: args as Record<string, unknown> | undefined });
    const fn = handlers[command];
    if (!fn) throw new Error(`unexpected command: ${command}`);
    return fn(args as Record<string, unknown> | undefined);
  });

  let dispose = () => {};
  let api!: {
    estados: Record<string, EstadoDeIntegracion>;
    errores: Record<string, string | null>;
    github: () => GithubStatus | null;
    connector: ReturnType<typeof createGithubConnector>;
    cargarCount: () => number;
    cambios: number[];
    close: () => void;
  };

  createRoot((d) => {
    dispose = d;
    const [estados, setEstados] = createStore<Record<string, EstadoDeIntegracion>>({ github: { k: "libre" } });
    const [errores, setErrores] = createStore<Record<string, string | null>>({});
    const [github, setGithub] = createSignal<GithubStatus | null>(null);
    const cambios: number[] = [];
    let cargarCount = 0;
    let closed = false;
    const guardado = (i: Integracion): EstadoDeIntegracion => {
      if (i.via === "github") {
        const g = github();
        if (!g?.connected) return { k: "libre" };
        if (g.status === "reauthorize") return { k: "detectada", detalle: g.login ? `@${g.login}` : "reauth" };
        return { k: "conectada", detalle: g.login ? `@${g.login}` : "" };
      }
      return { k: "libre" };
    };
    const connector = createGithubConnector(
      {
        estados,
        setEstados,
        setErrores,
        github,
        setGithub,
        scope: Promise.resolve("w_1"),
        guardado,
        contarConectadas: () => cambios.push(estados.github?.k === "conectada" ? 1 : 0),
      },
      {
        cerrada: () => closed,
        cargar: async () => {
          cargarCount += 1;
        },
        explicar: (e) => (typeof (e as { what?: unknown })?.what === "string" ? String((e as { what: string }).what) : String(e)),
        pollMs: 15,
        pollForMs: 500,
      },
    );
    api = {
      estados,
      errores,
      github,
      connector,
      cargarCount: () => cargarCount,
      cambios,
      close: () => {
        closed = true;
        connector.cancelar();
        dispose();
      },
    };
  });

  return { calls, ...api };
}

test("INTEGRACIONES routes github through account flow (via: github) while keeping Bitbucket on via: proveedor", () => {
  const list = INTEGRACIONES();
  assert.equal(list.find((i) => i.id === "github")?.via, "github");
  assert.equal(list.find((i) => i.id === "bitbucket")?.via, "proveedor");
});

test("readGithubAccount parses github_account_status and returns null on error", async () => {
  try {
    setMachineRoute(async (command, args) => {
      assert.equal(command, "github_account_status");
      assert.deepEqual(args, { scope: "w_1" });
      return { connected: true, status: "active", login: "nosoypoot", avatar: null, avatar_data: null, version: 2, install_url: "https://github.com/apps/danil/installations/new" };
    });
    const ok = await readGithubAccount("w_1");
    assert.equal(ok?.connected, true);
    assert.equal(ok?.login, "nosoypoot");

    setMachineRoute(async () => {
      throw { detail: "credentials.error.workspace_not_linked" };
    });
    assert.equal(await readGithubAccount("w_1"), null);
  } finally {
    setMachineRoute(null);
  }
});

test("onboarding GitHub connect authorizes, opens URL when !opened, polls until connected, installs gh, and opens install_url once when 0 installations", async () => {
  let polls = 0;
  const h = harness({
    github_account_authorize: () => ({ url: "https://github.com/login/oauth/authorize?state=s", expires_at: null, opened: false }),
    open_external: () => null,
    github_account_status: () => {
      polls += 1;
      if (polls < 2) return { connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: "https://github.com/apps/danil/installations/new" };
      return { connected: true, status: "active", login: "nosoypoot", avatar: null, avatar_data: null, version: 2, install_url: "https://github.com/apps/danil/installations/new" };
    },
    github_account_installations: () => ({ installations: [], install_url: "https://github.com/apps/danil/installations/new?state=i" }),
    install_gh: () => null,
  });

  try {
    await h.connector.conectar(GITHUB_CARD);
    assert.equal(h.estados.github?.k, "conectando");
    await sleep(80);

    assert.deepEqual(h.estados.github, { k: "conectada", detalle: "@nosoypoot" });
    assert.equal(h.github()?.login, "nosoypoot");
    assert.equal(h.calls.filter((c) => c.command === "github_account_authorize").length, 1);
    assert.equal(h.calls.filter((c) => c.command === "start_browser_login").length, 0);
    assert.equal(h.calls.filter((c) => c.command === "finish_browser_login").length, 0);
    assert.equal(h.calls.filter((c) => c.command === "install_gh").length, 1);
    assert.equal(h.calls.filter((c) => c.command === "github_account_installations").length, 1);
    const openedUrls = h.calls.filter((c) => c.command === "open_external").map((c) => c.args?.target);
    assert.deepEqual(openedUrls, [
      "https://github.com/login/oauth/authorize?state=s",
      "https://github.com/apps/danil/installations/new?state=i",
    ]);
    assert.ok(h.cargarCount() >= 1);
    assert.deepEqual(h.cambios, [1]);
  } finally {
    h.close();
    setMachineRoute(null);
  }
});

test("onboarding GitHub connect skips open_external when opened=true and skips install_url when install_pending=true", async () => {
  const h = harness({
    github_account_authorize: () => ({ url: "https://github.com/login/oauth/authorize?state=s", expires_at: null, opened: true }),
    open_external: () => null,
    github_account_status: () => ({ connected: true, status: "active", login: "octocat", avatar: null, avatar_data: null, version: 2, install_url: "https://github.com/apps/danil/installations/new" }),
    github_account_installations: () => ({ installations: [], install_pending: true, install_url: "https://github.com/apps/danil/installations/new?state=i" }),
    install_gh: () => null,
  });

  try {
    await h.connector.conectar(GITHUB_CARD);
    await sleep(60);

    assert.deepEqual(h.estados.github, { k: "conectada", detalle: "@octocat" });
    assert.equal(h.calls.filter((c) => c.command === "open_external").length, 0, "neither auth url nor install url opened");
    assert.equal(h.calls.filter((c) => c.command === "install_gh").length, 1);
  } finally {
    h.close();
    setMachineRoute(null);
  }
});

test("cancelar stops onboarding GitHub polling immediately", async () => {
  let polls = 0;
  const h = harness({
    github_account_authorize: () => ({ url: "https://github.com/login/oauth/authorize?state=s", expires_at: null, opened: true }),
    github_account_status: () => {
      polls += 1;
      return { connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: null };
    },
  });

  try {
    await h.connector.conectar(GITHUB_CARD);
    h.connector.cancelar();
    await sleep(60);

    assert.equal(polls, 0, "no poll fires after cancel");
  } finally {
    h.close();
    setMachineRoute(null);
  }
});

test("disconnectGithubAccount calls github_account_disconnect (never disconnect_git_host)", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  try {
    setMachineRoute(async (command, args) => {
      calls.push({ command, args: args as Record<string, unknown> | undefined });
      return { ok: true };
    });
    await disconnectGithubAccount("w_1");
    assert.deepEqual(calls, [{ command: "github_account_disconnect", args: { scope: "w_1" } }]);
  } finally {
    setMachineRoute(null);
  }
});
