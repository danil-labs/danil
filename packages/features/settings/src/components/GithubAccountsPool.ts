import { confirm } from "@tauri-apps/plugin-dialog";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { type Failure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import { githubAccountFailureOf } from "../../../../ui/src/lib/github-account-failures.ts";
import { githubAccountArrived, githubPermissionsUrl, githubWorkspaceBody, githubWorkspaceChoice } from "../../../../platform-client/src/github-accounts.ts";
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
import { notifyGithubAccountChanged } from "../queries/engine-github";
import { openExternal } from "../queries/engine-open";
import { POLL_FOR_MS } from "./GithubAccountTypes";

export type GithubPoolProps = {
  /** El workspace en el motor: a quién se le avisa que la cuenta cambió. */
  scope: string;
  organizationId?: string | null;
  workspaceId?: string | null;
  contextId?: string | null;
};

export const choiceOf = githubWorkspaceChoice;

/** Conserva el objeto de cada cuenta que no cambió: releer no vuelve a montar su fila. */
function keepUnchanged(before: GithubAccount[], next: GithubAccountList): GithubAccountList {
  const known = new Map(before.map((a) => [a.credential_id, a]));
  const accounts = next.accounts.map((a) => {
    const old = known.get(a.credential_id);
    return old && JSON.stringify(old) === JSON.stringify(a) ? old : a;
  });
  return { ...next, accounts };
}

/** Las cuentas GitHub de la organización y la del workspace activo; `null` mientras no se sabe o si el borde no las sirve. */
export function createCuentasDeGithub(props: GithubPoolProps, onChanged: () => void) {
  const [list, setList] = createSignal<GithubAccountList | null>(null);
  const [off, setOff] = createSignal(false);
  const [binding, setBinding] = createSignal<GithubWorkspaceBinding | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  let seq = 0;
  /** Hasta cuándo cada regreso a Danil avisa al motor, tras abrir la página de permisos de GitHub. */
  let approvalUntil = 0;
  let returning = false;

  const context = () => props.contextId?.trim() || null;
  const workspace = () => props.workspaceId?.trim() || null;
  const accounts = (): GithubAccount[] => list()?.accounts ?? [];
  /** Listo para pintarse en modo pool: el borde contestó y hay al menos una cuenta. */
  const ready = () => !off() && accounts().length > 0;
  const permissionsUrl = () => githubPermissionsUrl(accounts());
  const defaultAccount = () => accounts().find((a) => a.is_default) ?? null;

  async function refresh(): Promise<GithubAccountList | null> {
    const mine = ++seq;
    const ws = workspace();
    try {
      const [listed, bound] = await Promise.all([
        readGithubAccounts(context()),
        ws ? readWorkspaceGithub(context(), ws).catch(() => null) : Promise.resolve(null),
      ]);
      if (mine !== seq) return null;
      setOff(false);
      setList(keepUnchanged(accounts(), listed));
      setBinding(bound);
      return listed;
    } catch {
      // Una lectura fallida no se anuncia: sin pool, la pantalla sigue con la conexión única; con pool, se conserva.
      if (mine === seq && list() === null) setOff(true);
      return null;
    }
  }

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

  void refresh();
  onMount(() => {
    const approving = () => Date.now() < approvalUntil;
    const onReturn = async () => {
      // `visibilitychange` y `focus` llegan juntos al volver: una sola lectura.
      if (busy() || returning) return;
      returning = true;
      const scope = props.scope;
      const notify = approving();
      try {
        await refresh();
        if (notify) await notifyGithubAccountChanged(scope);
      } finally {
        returning = false;
      }
    };
    const onFocus = () => void onReturn();
    const onVisibility = () => {
      if (document.visibilityState === "visible" && approving()) void onReturn();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    onCleanup(() => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    });
  });
  onCleanup(() => void ++seq);

  /** Para la espera de «Conectar otra cuenta»: listo cuando aparece una cuenta nueva o una deja de pedir reconexión. */
  function arrival(): () => Promise<boolean> {
    const before = accounts();
    return async () => githubAccountArrived(before, (await refresh())?.accounts ?? []);
  }

  /** Abre GitHub para dar acceso a otra organización; al volver se relee el pool y se avisa al motor. */
  function approveOrganizations() {
    const url = permissionsUrl();
    if (!url) return;
    approvalUntil = Date.now() + POLL_FOR_MS;
    void openExternal({ target: url }).catch((e) => {
      approvalUntil = 0;
      setFailure(githubAccountFailureOf(e, t("providers.github.account.error.generic")) as Failure);
    });
  }

  async function act(name: string, run: () => Promise<unknown>, what: string) {
    const scope = props.scope;
    setBusy(name);
    setFailure(null);
    try {
      await run();
      void notifyGithubAccountChanged(scope);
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
    const scope = props.scope;
    setBusy("binding");
    setFailure(null);
    try {
      const bound = await writeWorkspaceGithub(context(), ws, githubWorkspaceBody(choice));
      void notifyGithubAccountChanged(scope);
      setBinding(bound);
      onChanged();
    } catch (e) {
      setFailure(githubAccountFailureOf(e, t("providers.github.account.error.binding")) as Failure);
    } finally {
      setBusy(null);
    }
  }

  return { list, accounts, ready, binding, busy, failure, defaultAccount, permissionsUrl, workspace, refresh, arrival, approveOrganizations, makeDefault, disconnect, choose };
}

export type CuentasDeGithub = ReturnType<typeof createCuentasDeGithub>;
