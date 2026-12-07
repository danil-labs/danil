import { confirm } from "@tauri-apps/plugin-dialog";
import type { GithubInstallation, GithubInstallations, GithubStatus } from "../../../../platform-client/src/github.ts";
import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { danilWorkspaceAccount, githubAccountAuthorize, githubAccountDisconnect, githubAccountInstallations, githubAccountStatus, githubAuthorizeOf, githubInstallationsOf, githubStatusOf } from "../queries/engine-github";
import { openExternal } from "../queries/engine-open";
import { capabilities } from "../../../../host/src/platform";
import { type Failure } from "../../../../ui/src/Failure";
import { githubAccountCode, githubAccountFailureOf, notHere, silent } from "../../../../ui/src/lib/github-account-failures.ts";
import { deleteGithubAccountCache, readGithubAccountCache, writeGithubAccountCache } from "../model/github-account-cache.ts";
import { type GithubAccountMode, type WorkspaceAccountOf, POLL_FOR_MS, POLL_MS } from "./GithubAccountTypes";
import type GithubAccount from "./GithubAccountView";

type FetchResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function createConexionDeGithub(props: Parameters<typeof GithubAccount>[0]) {
  const cached = readGithubAccountCache(props.scope);
  const [status, setStatus] = createSignal<GithubStatus | null>(cached?.status ?? null);
  /** `false` mientras se pregunta por primera vez (sin caché); `true` en cuanto responde. */
  const [ready, setReady] = createSignal<boolean>(cached !== null);
  const [session, setSession] = createSignal<boolean | null>(cached ? true : null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  /** El código del último fallo: algunos se dicen en la fila de la cuenta y no abajo. */
  const [code, setCode] = createSignal<string | null>(null);
  /** Fallo transitorio o indisponibilidad al leer el estado: se muestra con Reintentar, sin caer a UI local. */
  const [statusUnavailable, setStatusUnavailable] = createSignal(false);
  const [unavailableDesc, setUnavailableDesc] = createSignal<string | null>(null);
  const [waiting, setWaiting] = createSignal<string | null>(null);
  const [installs, setInstalls] = createSignal<GithubInstallations | null>(cached?.installs ?? null);
  const [installUrl, setInstallUrl] = createSignal<string | null>(
    cached?.installs?.install_url ?? cached?.status.install_url ?? null,
  );
  /** La máquina tenía otra GitHub (sin sesión) y la cuenta conservó la suya. */
  const [adoptNotice, setAdoptNotice] = createSignal<{ login: string; account_login: string } | null>(null);
  let poll: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let refreshSeq = 0;
  let refreshing = false;

  /** La cuenta conectada (forma plana de `GET /v1/credentials/github`); `null` sin conexión. */
  const account = () => {
    const s = status();
    return s?.connected ? s : null;
  };
  const connected = () => !!status()?.connected;
  const disconnected = () => status()?.connected === false;
  const reauthorize = () => account()?.status === "reauthorize" || (connected() && code() === "github_reauthorize");
  const license = () => code() === "license_required";
  const unavailable = () => code() === "github_unavailable" || statusUnavailable();
  const mode = (): GithubAccountMode => (ready() ? "account" : "unknown");
  createEffect(() =>
    props.onState({
      mode: mode(),
      connected: connected(),
      reauthorize: reauthorize(),
      session: session(),
      license: license(),
      unavailable: unavailable(),
      waiting: !!waiting(),
    }),
  );
  const fail = (e: unknown, what?: unknown) => {
    const c = githubAccountCode(e);
    setCode(c);
    // Estos tres se dicen en la fila de la cuenta, con su acción.
    setFailure(c === "github_unavailable" || c === "github_reauthorize" || c === "license_required" ? null : (githubAccountFailureOf(e, what) as Failure));
  };
  const clearFailure = () => {
    setFailure(null);
    setCode(null);
    setStatusUnavailable(false);
    setUnavailableDesc(null);
  };

  function applyStatus(next: GithubStatus) {
    clearFailure();
    setStatus(next);
    if (next.install_url) setInstallUrl(next.install_url);
    setReady(true);
  }

  function applyInstallations(listed: GithubInstallations) {
    setInstalls(listed);
    if (listed.install_url) setInstallUrl(listed.install_url);
  }

  async function fetchInstallations(): Promise<FetchResult<GithubInstallations>> {
    try {
      const listed = githubInstallationsOf(await githubAccountInstallations({ scope: props.scope }));
      return { ok: true, value: listed };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  async function read(seq?: number): Promise<GithubStatus | null> {
    if (capabilities().danilAccount) {
      const of = await danilWorkspaceAccount<WorkspaceAccountOf>({ workspace: props.scope }).catch(() => null);
      if (disposed || (seq !== undefined && seq !== refreshSeq)) return null;
      setSession(!!of?.signed_in);
      if (!of?.signed_in) {
        deleteGithubAccountCache(props.scope);
        clearFailure();
        setStatus(null);
        setInstalls(null);
        setReady(true);
        return null;
      }
    } else {
      setSession(true);
    }
    try {
      const raw = await githubAccountStatus<unknown>({ scope: props.scope });
      if (disposed || (seq !== undefined && seq !== refreshSeq)) return null;
      const notice = (raw as { adopt_notice?: { login?: unknown; account_login?: unknown } } | null)?.adopt_notice;
      if (notice && typeof notice.login === "string" && typeof notice.account_login === "string") {
        setAdoptNotice({ login: notice.login, account_login: notice.account_login });
      }
      const next = githubStatusOf(raw);
      applyStatus(next);
      return next;
    } catch (e) {
      if (disposed || (seq !== undefined && seq !== refreshSeq)) return null;
      if (notHere(e)) deleteGithubAccountCache(props.scope);
      setReady(true);
      const c = githubAccountCode(e);
      if (c === "license_required" || (c === "github_reauthorize" && connected())) {
        setStatusUnavailable(false);
        setUnavailableDesc(null);
        fail(e, t("providers.github.account.error.status"));
      } else {
        setCode(c);
        setStatusUnavailable(true);
        setFailure(null);
        if (c === "github_unavailable" || silent(e)) {
          setUnavailableDesc(null);
        } else {
          const resolved = githubAccountFailureOf(e, t("providers.github.account.error.status")) as { what?: unknown } | null;
          setUnavailableDesc(typeof resolved?.what === "string" ? resolved.what : t("providers.github.account.error.status"));
        }
      }
      return null;
    }
  }

  async function readInstallations(seq?: number): Promise<GithubInstallations | null> {
    const result = await fetchInstallations();
    if (disposed || (seq !== undefined && seq !== refreshSeq)) return null;
    if (result.ok) {
      applyInstallations(result.value);
      return result.value;
    }
    fail(result.error, t("providers.github.account.error.installations"));
    return null;
  }

  async function refresh() {
    const seq = ++refreshSeq;
    refreshing = true;
    setFailure(null);
    try {
      if (status()?.connected) {
        const [next, installsResult] = await Promise.all([read(seq), fetchInstallations()]);
        if (disposed || seq !== refreshSeq || !next) return;
        if (next.connected) {
          if (installsResult.ok) {
            applyInstallations(installsResult.value);
            writeGithubAccountCache(props.scope, { status: next, installs: installsResult.value });
          } else {
            fail(installsResult.error, t("providers.github.account.error.installations"));
            writeGithubAccountCache(props.scope, { status: next, installs: installs() });
          }
        } else {
          setInstalls(null);
          writeGithubAccountCache(props.scope, { status: next, installs: null });
        }
        return;
      }
      const next = await read(seq);
      if (disposed || seq !== refreshSeq || !next) return;
      if (next.connected) {
        const listed = await readInstallations(seq);
        if (disposed || seq !== refreshSeq) return;
        writeGithubAccountCache(props.scope, { status: next, installs: listed ?? installs() });
      } else {
        setInstalls(null);
        writeGithubAccountCache(props.scope, { status: next, installs: null });
      }
    } finally {
      if (seq === refreshSeq) refreshing = false;
    }
  }

  onMount(() => {
    void refresh();
    // Al volver de GitHub aparece la organización recién instalada.
    const onFocus = () => {
      if (mode() !== "unknown" && !busy() && !poll && !refreshing) void refresh();
    };
    window.addEventListener("focus", onFocus);
    onCleanup(() => window.removeEventListener("focus", onFocus));
  });
  onCleanup(() => {
    disposed = true;
    stopPolling();
  });

  function stopPolling() {
    if (poll) clearInterval(poll);
    poll = undefined;
  }

  async function connect() {
    setBusy("authorize");
    clearFailure();
    try {
      const { url, opened } = githubAuthorizeOf(await githubAccountAuthorize({ scope: props.scope }));
      if (disposed) return;
      setWaiting(url);
      // Si el motor no la abrió (la web, un motor sin pantalla), se abre aquí; si algo la bloquea, queda el enlace.
      if (!opened) void openUrl(url);
      const until = Date.now() + POLL_FOR_MS;
      const reauthorizing = account()?.status === "reauthorize";
      stopPolling();
      poll = setInterval(async () => {
        if (Date.now() > until) return finishWaiting();
        const next = await read();
        if (next?.connected && !(reauthorizing && next.status === "reauthorize")) {
          finishWaiting();
          const listed = await readInstallations();
          if (!disposed) writeGithubAccountCache(props.scope, { status: next, installs: listed ?? installs() });
          // Sin ninguna instalación no hay nada que ver: se abre la página de instalar, una vez.
          const install = listed?.install_url ?? installUrl();
          if (listed && listed.installations.length === 0 && install) void openUrl(install);
        }
      }, POLL_MS);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  function finishWaiting() {
    stopPolling();
    setWaiting(null);
  }

  async function disconnect() {
    if (!(await confirm(t("providers.github.account.disconnect_confirm"), { kind: "warning" }))) return;
    ++refreshSeq;
    refreshing = false;
    setBusy("disconnect");
    clearFailure();
    try {
      await githubAccountDisconnect({ scope: props.scope });
      if (disposed) return;
      deleteGithubAccountCache(props.scope);
      setInstalls(null);
      applyStatus({ connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: installUrl() });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy("check");
    try {
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  const openUrl = (url: string) => openExternal({ target: url }).catch(() => {});
  const scopeOf = (i: GithubInstallation) =>
    i.repository_selection === "all" ? t("providers.github.account.scope_all") : t("providers.github.account.scope_some");
  const changeUrl = (i: GithubInstallation) => i.html_url ?? installUrl();
  return {
    reauthorize, license, unavailable, unavailableDesc, session, busy, check, disconnect, connect, openUrl,
    mode, waiting, finishWaiting, connected, disconnected, account, adoptNotice, installs, scopeOf,
    changeUrl, installUrl, failure,
  };
}
