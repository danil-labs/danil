/**
 * El estado y las acciones de la cuenta de Danil que comparten Configuración y
 * el alta: leer, escuchar `danil-connect`, entrar y cerrar sesión.
 */
import "../../../../ui/src/locales/danilPhrases";
import { createSignal, onCleanup, onMount } from "solid-js";
import { danilAccountRefresh } from "../queries/engine-github";
import { openExternal } from "../queries/engine-open";
import { listen } from "../../../../host/src/serviceEvents.ts";
import {
  type DanilConnectOption,
  type DanilConnectStatus,
  failureCode,
  ONE_CLICK_SIGN_IN,
  readDanilAccount,
  readDanilOptions,
  signInWithBrowser,
  signInWithWorkspace,
  signOut,
} from "../queries/danil-account";
import { LICENSE_REQUIRED } from "../queries/license-access";
import { said } from "./danil-said";

export { said };

export type DanilView =
  | { t: "loading" }
  | { t: "unavailable" }
  | { t: "failed" }
  | { t: "ready"; status: DanilConnectStatus };

/** `oneClick: false` no pide los correos conocidos: para quien solo muestra el estado. */
export function createDanilSession({ oneClick = ONE_CLICK_SIGN_IN } = {}) {
  const [view, setView] = createSignal<DanilView>({ t: "loading" });
  const [options, setOptions] = createSignal<DanilConnectOption[]>([]);
  const [name, setName] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  /** El código del último fallo al pedir algo; se traduce al pintarlo. */
  const [problem, setProblem] = createSignal<string | null>(null);

  const show = (status: DanilConnectStatus | null) => {
    if (!status) return setView({ t: "unavailable" });
    setView({ t: "ready", status });
    if (status.state === "disconnected" && !name() && status.name) setName(status.name);
  };

  onMount(() => {
    readDanilAccount()
      .then(show)
      .catch(() => {
        setView({ t: "failed" });
        setProblem("failed");
      });
    if (oneClick && ONE_CLICK_SIGN_IN) void readDanilOptions().then(setOptions);
    const changes = listen<DanilConnectStatus>("danil-connect", (e) => show(e.payload));
    onCleanup(() => void changes.then((off) => off()));
  });

  const status = () => {
    const v = view();
    return v.t === "ready" ? v.status : null;
  };

  async function run(action: () => Promise<DanilConnectStatus | null>) {
    setBusy(true);
    setProblem(null);
    try {
      show(await action());
    } catch (e) {
      setProblem(failureCode(e) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  const code = () => problem() ?? (status()?.state === "error" || status()?.error ? (status()?.error ?? "failed") : null);

  return {
    view,
    status,
    options,
    name,
    setName,
    busy,
    /** Lo que falló al pedir algo, o el error que trae el estado; sin licencia lo dice `license`. */
    message: () => {
      const c = code();
      return c && c !== LICENSE_REQUIRED ? said(c) : null;
    },
    license: () => code() === LICENSE_REQUIRED,
    withBrowser: () => run(() => signInWithBrowser(name())),
    withWorkspace: (o: DanilConnectOption) => run(() => signInWithWorkspace(name(), o.workspace)),
    signOut: () => run(signOut),
    /** Tras activar la licencia: con sesión se vuelve a preguntar a Danil; sin ella, se entra de nuevo. */
    retry: () =>
      status()?.state === "connected" ? run(() => danilAccountRefresh<DanilConnectStatus>({})) : run(() => signInWithBrowser(name())),
    reopen: () => {
      const url = status()?.verification_uri_complete;
      if (url) void openExternal({ target: url }).catch(() => {});
    },
  };
}

export type DanilSession = ReturnType<typeof createDanilSession>;
