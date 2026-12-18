import { confirm } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { type Failure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import { githubAccountFailureOf } from "../../../../ui/src/lib/github-account-failures.ts";
import { githubAccountArrived, githubHasInstallations, githubWorkspaceBody, githubWorkspaceChoice } from "../../../../platform-client/src/github.ts";
import {
  type GithubAccount,
  type GithubAccountList,
  type GithubWorkspaceBinding,
  makeGithubAccountDefault,
  readGithubAccounts,
  readWorkspaceGithub,
  removeGithubAccount,
  writeWorkspaceGithub,
} from "../queries/github-accounts";

export type GithubPoolProps = {
  organizationId?: string | null;
  workspaceId?: string | null;
  contextId?: string | null;
};

export const choiceOf = githubWorkspaceChoice;

const POOL_WAIT_MS = 4_000;

/** Las cuentas GitHub de la organización y la del workspace activo; `null` mientras no se sabe o si el borde no las sirve. */
export function createCuentasDeGithub(props: GithubPoolProps, onChanged: () => void) {
  const [list, setList] = createSignal<GithubAccountList | null>(null);
  const [off, setOff] = createSignal(false);
  const [binding, setBinding] = createSignal<GithubWorkspaceBinding | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  let seq = 0;
  let loading: Promise<GithubAccountList | null> = Promise.resolve(null);

  const context = () => props.contextId?.trim() || null;
  const workspace = () => props.workspaceId?.trim() || null;
  const accounts = (): GithubAccount[] => list()?.accounts ?? [];
  /** Listo para pintarse en modo pool: el borde contestó y hay al menos una cuenta. */
  const ready = () => !off() && accounts().length > 0;
  const defaultAccount = () => accounts().find((a) => a.is_default) ?? null;

  async function load(): Promise<GithubAccountList | null> {
    const mine = ++seq;
    const ws = workspace();
    try {
      const [listed, bound] = await Promise.all([
        readGithubAccounts(context()),
        ws ? readWorkspaceGithub(context(), ws).catch(() => null) : Promise.resolve(null),
      ]);
      if (mine !== seq) return null;
      setOff(false);
      setList(listed);
      setBinding(bound);
      return listed;
    } catch {
      // Una lectura fallida no se anuncia: sin pool, la pantalla sigue con la conexión única; con pool, se conserva.
      if (mine === seq && list() === null) setOff(true);
      return null;
    }
  }

  const refresh = () => (loading = load());

  /** Una clave primitiva: `on` solo dispara cuando cambia de verdad la organización, el workspace o el contexto. */
  const scopeKey = createMemo(() => [props.organizationId?.trim() ?? "", workspace() ?? "", context() ?? ""].join("\u0000"));
  createEffect(
    on(
      scopeKey,
      () => {
        setList(null);
        setOff(false);
        setBinding(null);
        setFailure(null);
        void refresh();
      },
      { defer: true },
    ),
  );

  // La primera lectura sale ya: la conexión espera su `app_kind` antes de pedir instalaciones.
  void refresh();
  onMount(() => {
    const onFocus = () => {
      if (!busy()) void refresh();
    };
    window.addEventListener("focus", onFocus);
    onCleanup(() => window.removeEventListener("focus", onFocus));
  });
  onCleanup(() => void ++seq);

  /** Si la cuenta de `login` tiene instalaciones (GitHub App legada). Espera la primera lectura del pool. */
  async function wantsInstallations(login: string | null): Promise<boolean> {
    // Un borde que no contesta no detiene las instalaciones: a los pocos segundos se sigue como antes.
    const listed = await Promise.race([loading, new Promise<null>((r) => setTimeout(() => r(null), POOL_WAIT_MS))]);
    return off() || githubHasInstallations(listed, login);
  }

  /** Para la espera de «Conectar otra cuenta»: listo cuando aparece una cuenta nueva o una deja de pedir reconexión. */
  function arrival(): () => Promise<boolean> {
    const before = accounts();
    return async () => githubAccountArrived(before, (await refresh())?.accounts ?? []);
  }

  async function act(name: string, run: () => Promise<unknown>, what: string) {
    setBusy(name);
    setFailure(null);
    try {
      await run();
      await refresh();
      onChanged();
    } catch (e) {
      setFailure(githubAccountFailureOf(e, t(what)) as Failure);
    } finally {
      setBusy(null);
    }
  }

  const makeDefault = (a: GithubAccount) =>
    act(`default:${a.credential_id}`, () => makeGithubAccountDefault(context(), a.credential_id), "providers.github.account.error.generic");

  async function disconnect(a: GithubAccount) {
    if (!(await confirm(t("providers.github.account.disconnect_account_confirm", { login: a.login }), { kind: "warning" }))) return;
    await act(`disconnect:${a.credential_id}`, () => removeGithubAccount(context(), a.credential_id), "providers.github.account.error.generic");
  }

  async function choose(choice: string) {
    const ws = workspace();
    if (!ws) return;
    setBusy("binding");
    setFailure(null);
    try {
      setBinding(await writeWorkspaceGithub(context(), ws, githubWorkspaceBody(choice)));
      onChanged();
    } catch (e) {
      setFailure(githubAccountFailureOf(e, t("providers.github.account.error.binding")) as Failure);
    } finally {
      setBusy(null);
    }
  }

  return { list, accounts, ready, binding, busy, failure, defaultAccount, workspace, refresh, wantsInstallations, arrival, makeDefault, disconnect, choose };
}

export type CuentasDeGithub = ReturnType<typeof createCuentasDeGithub>;
