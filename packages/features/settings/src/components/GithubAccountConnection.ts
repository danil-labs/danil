import { confirm } from "@tauri-apps/plugin-dialog";
import type { GithubInstallation, GithubInstallations, GithubStatus } from "../../../../platform-client/src/github.ts";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { githubAccountAuthorize, githubAccountDisconnect, githubAccountInstallations, githubAccountStatus, githubAuthorizeOf, githubInstallationsOf, githubStatusOf } from "../queries/engine-github";
import { openExternal } from "../queries/engine-open";
import { type Failure } from "../../../../ui/src/Failure";
import { githubAccountCode, githubAccountFailureOf, notHere, silent } from "../../../../ui/src/lib/github-account-failures.ts";
import {
  deleteGithubAccountCache,
  type GithubAccountCacheScope,
  githubAccountCacheKey,
  readGithubAccountCache,
  writeGithubAccountCache,
} from "../model/github-account-cache.ts";
import { type FetchResult, type GithubAccountMode, type GithubConnectionOptions, MISSING_SESSION_CODES, NO_INSTALLATIONS, POLL_FOR_MS, POLL_MS, resolveScope } from "./GithubAccountTypes";
import type GithubAccount from "./GithubAccountView";

export function createConexionDeGithub(props: Parameters<typeof GithubAccount>[0], options: GithubConnectionOptions = {}) {
  const initialScope = resolveScope(props.personId, props.organizationId);
  const cached = readGithubAccountCache(initialScope);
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

  const organizationId = () => props.organizationId?.trim() || status()?.organization_id?.trim() || null;
  const organizationName = () => props.organizationName?.trim() || null;
  const cacheScope = (statusOverride?: GithubStatus | null): GithubAccountCacheScope | null =>
    resolveScope(props.personId, props.organizationId?.trim() || (statusOverride ?? status())?.organization_id);

  /** La cuenta conectada (forma plana de `GET /v1/credentials/github`); `null` sin conexión. */
  const account = () => {
    const s = status();
    return s?.connected ? s : null;
  };
  const connected = () => !!status()?.connected;
  const disconnected = () => status()?.connected === false;
  const reauthorize = () => account()?.status === "reauthorize" || (connected() && code() === "github_reauthorize");
  const license = () => code() === "license_required";
  const quotaReached = () => code() === "github_token_quota_reached";
  const quotaWarning = () => {
    const q = status()?.github_user_connections;
    return q?.warning ? q : null;
  };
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

  // Si cambia `(personId, organizationId)` sin desmontar, hidrata solo la caché de la nueva org y recarga.
  let activeScopeKey = githubAccountCacheKey(initialScope);
  const scopeStale = (startKey: string | null) => disposed || activeScopeKey !== startKey;
  // La clave en un memo con `equals`: una tupla nueva en cada lectura relanzaría el efecto con cada emisión ajena.
  const scopeIds = createMemo(
    () => [props.personId?.trim() ?? null, props.organizationId?.trim() ?? null] as const,
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  );
  createEffect(
    on(
      scopeIds,
      ([personId, orgId]) => {
        const nextScope = resolveScope(personId, orgId);
        const nextKey = githubAccountCacheKey(nextScope);
        if (nextKey === activeScopeKey) return;
        const hadScope = activeScopeKey !== null;
        activeScopeKey = nextKey;
        const hit = readGithubAccountCache(nextScope);
        if (!hadScope) {
          if (hit && !ready()) {
            setStatus(hit.status);
            setInstalls(hit.installs);
            setInstallUrl(hit.installs?.install_url ?? hit.status.install_url ?? null);
            setSession(true);
            setReady(true);
          }
          if (refreshing) void refresh();
          return;
        }
        ++refreshSeq;
        refreshing = false;
        stopPolling();
        setBusy(null);
        setWaiting(null);
        clearFailure();
        setAdoptNotice(null);
        setStatus(hit?.status ?? null);
        setInstalls(hit?.installs ?? null);
        setInstallUrl(hit?.installs?.install_url ?? hit?.status.install_url ?? null);
        setSession(hit ? true : null);
        setReady(hit !== null);
        void refresh();
      },
      { defer: true },
    ),
  );

  const fail = (e: unknown, what?: unknown) => {
    const c = githubAccountCode(e);
    setCode(c);
    // Estos cuatro se dicen en su propio aviso con su acción.
    setFailure(
      c === "github_unavailable" ||
        c === "github_reauthorize" ||
        c === "license_required" ||
        c === "github_token_quota_reached"
        ? null
        : (githubAccountFailureOf(e, what) as Failure),
    );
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
      // Una cuenta OAuth App no tiene instalaciones: ni se piden ni se ofrece instalar.
      if (options.wantsInstallations && !(await options.wantsInstallations(status()?.login ?? null))) return { ok: true, value: NO_INSTALLATIONS, skipped: true };
      const listed = githubInstallationsOf(await githubAccountInstallations({ scope: props.scope }));
      return { ok: true, value: listed };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  async function read(seq?: number, startKey = activeScopeKey): Promise<GithubStatus | null> {
    const expectedOrg = props.organizationId?.trim() || null;
    try {
      const raw = await githubAccountStatus<unknown>({ scope: props.scope });
      if (scopeStale(startKey) || (seq !== undefined && seq !== refreshSeq)) return null;
      const next = githubStatusOf(raw);
      if (expectedOrg && next.organization_id && next.organization_id !== expectedOrg) return null;
      const notice = (raw as { adopt_notice?: { login?: unknown; account_login?: unknown } } | null)?.adopt_notice;
      if (notice && typeof notice.login === "string" && typeof notice.account_login === "string") {
        setAdoptNotice({ login: notice.login, account_login: notice.account_login });
      }
      setSession(true);
      applyStatus(next);
      return next;
    } catch (e) {
      if (scopeStale(startKey) || (seq !== undefined && seq !== refreshSeq)) return null;
      const c = githubAccountCode(e);
      if (c && MISSING_SESSION_CODES.has(c)) {
        deleteGithubAccountCache(cacheScope());
        clearFailure();
        setSession(false);
        setStatus(null);
        setInstalls(null);
        setReady(true);
        return null;
      }
      if (notHere(e)) deleteGithubAccountCache(cacheScope());
      setSession(true);
      setReady(true);
      if (c === "license_required" || c === "github_token_quota_reached" || (c === "github_reauthorize" && connected())) {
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

  async function readInstallations(seq?: number, startKey = activeScopeKey): Promise<GithubInstallations | null> {
    const result = await fetchInstallations();
    if (scopeStale(startKey) || (seq !== undefined && seq !== refreshSeq)) return null;
    if (result.ok) {
      applyInstallations(result.value);
      return result.skipped ? null : result.value;
    }
    fail(result.error, t("providers.github.account.error.installations"));
    return null;
  }

  async function refresh() {
    const seq = ++refreshSeq;
    const startKey = activeScopeKey;
    refreshing = true;
    setFailure(null);
    try {
      if (status()?.connected) {
        const [next, installsResult] = await Promise.all([read(seq, startKey), fetchInstallations()]);
        if (scopeStale(startKey) || seq !== refreshSeq || !next) return;
        const scopeForWrite = cacheScope(next);
        if (next.connected) {
          if (installsResult.ok) {
            applyInstallations(installsResult.value);
            writeGithubAccountCache(scopeForWrite, { status: next, installs: installsResult.value });
          } else {
            fail(installsResult.error, t("providers.github.account.error.installations"));
            writeGithubAccountCache(scopeForWrite, { status: next, installs: installs() });
          }
        } else {
          setInstalls(null);
          writeGithubAccountCache(scopeForWrite, { status: next, installs: null });
        }
        return;
      }
      const next = await read(seq, startKey);
      if (scopeStale(startKey) || seq !== refreshSeq || !next) return;
      const scopeForWrite = cacheScope(next);
      if (next.connected) {
        const listed = await readInstallations(seq, startKey);
        if (scopeStale(startKey) || seq !== refreshSeq) return;
        writeGithubAccountCache(scopeForWrite, { status: next, installs: listed ?? installs() });
      } else {
        setInstalls(null);
        writeGithubAccountCache(scopeForWrite, { status: next, installs: null });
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

  /** `arrived`: cuándo termina la espera (otra cuenta del pool); sin él, cuando el estado queda conectado. */
  async function connect(arrived?: () => Promise<boolean>) {
    const startKey = activeScopeKey;
    setBusy("authorize");
    clearFailure();
    try {
      const { url, opened } = githubAuthorizeOf(await githubAccountAuthorize({ scope: props.scope }));
      if (scopeStale(startKey)) return;
      setWaiting(url);
      // Si el motor no la abrió (la web, un motor sin pantalla), se abre aquí; si algo la bloquea, queda el enlace.
      if (!opened) void openUrl(url);
      const until = Date.now() + POLL_FOR_MS;
      const reauthorizing = account()?.status === "reauthorize";
      stopPolling();
      poll = setInterval(async () => {
        if (scopeStale(startKey)) return stopPolling();
        if (Date.now() > until) return finishWaiting();
        const next = await read(undefined, startKey);
        if (scopeStale(startKey)) return stopPolling();
        const done = arrived ? next?.connected && (await arrived()) : next?.connected && !(reauthorizing && next.status === "reauthorize");
        if (next && done) {
          finishWaiting();
          const listed = await readInstallations(undefined, startKey);
          if (scopeStale(startKey)) return;
          writeGithubAccountCache(cacheScope(next), { status: next, installs: listed ?? installs() });
          // Sin ninguna instalación no hay nada que ver: se abre la página de instalar, una vez.
          const install = listed?.install_url ?? installUrl();
          if (listed && listed.installations.length === 0 && install) void openUrl(install);
        }
      }, POLL_MS);
    } catch (e) {
      if (!scopeStale(startKey)) fail(e);
    } finally {
      if (!scopeStale(startKey)) setBusy(null);
    }
  }

  function finishWaiting() {
    stopPolling();
    setWaiting(null);
  }

  async function disconnect() {
    const startKey = activeScopeKey;
    const orgLabel = organizationName();
    const confirmText = orgLabel
      ? t("providers.github.account.disconnect_org_confirm", { org: orgLabel })
      : t("providers.github.account.disconnect_confirm");
    if (!(await confirm(confirmText, { kind: "warning" }))) return;
    if (scopeStale(startKey)) return;
    ++refreshSeq;
    refreshing = false;
    setBusy("disconnect");
    clearFailure();
    try {
      await githubAccountDisconnect({ scope: props.scope });
      if (scopeStale(startKey)) return;
      deleteGithubAccountCache(cacheScope());
      setInstalls(null);
      const currentOrg = organizationId();
      applyStatus({
        connected: false,
        status: null,
        login: null,
        avatar: null,
        avatar_data: null,
        version: null,
        install_url: installUrl(),
        ...(currentOrg ? { organization_id: currentOrg } : {}),
        scope: "organization",
      });
    } catch (e) {
      if (!scopeStale(startKey)) fail(e);
    } finally {
      if (!scopeStale(startKey)) setBusy(null);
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
    reauthorize, license, quotaReached, quotaWarning, organizationId, organizationName,
    unavailable, unavailableDesc, session, busy, check, disconnect, connect, openUrl,
    mode, waiting, finishWaiting, connected, disconnected, account, adoptNotice, installs, scopeOf,
    changeUrl, installUrl, failure,
  };
}
