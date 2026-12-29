import { createSignal } from "solid-js";
import { invoke } from "../../engine-client/src/client.ts";
import { capabilities } from "../../host/src/platform.ts";
import { asFailure, claveDe, type Failure } from "../../ui/src/lib/failure.ts";
import { prosa, type Frase } from "../../ui/src/lib/prose.ts";
import { t } from "../../ui/src/lib/i18n.ts";

/**
 * Los servicios de código salen del motor y de ningún otro sitio. Una pantalla
 * que escribe su propia lista deja fuera al que el motor agregue después.
 */

/** Cómo nombra cada servicio lo que propone integrar. Espeja `git_hosts::Vocabulary`. */
type GitHostVocabulary = {
  change: Frase;
  change_short: Frase;
  change_prefix: string;
  checks: Frase;
};

/** Lo que todo servicio declara de sí. Cada pantalla lo extiende con lo que lee. Espeja `git_hosts::GitHostInfo`. */
export type GitHost = {
  id: string;
  name: string;
  summary: Frase;
  vocabulary: GitHostVocabulary;
  connected: unknown | null;
};

const [known, setKnown] = createSignal<Record<string, GitHost>>({});
let requested = false;

export async function listGitHosts<T extends GitHost = GitHost>(scope?: string): Promise<T[]> {
  const hosts = await invoke<T[]>("list_git_hosts", scope === undefined ? undefined : { scope });
  setKnown(Object.fromEntries(hosts.map((h) => [h.id, h])));
  return hosts;
}

/**
 * Los servicios, con la cuenta de GitHub ya resuelta. `list_git_hosts` solo lee la caché del motor, que
 * queda vacía al conectar o cambiar la cuenta: sin conexión en ella, `check_git_host` la pide a la cuenta de Danil.
 * No tener GitHub no es un fallo; cualquier otro motivo vuelve en `failure`, junto con los demás servicios.
 */
export async function listReadyGitHosts<T extends GitHost = GitHost>(scope?: string): Promise<{ hosts: T[]; failure: Failure | null }> {
  const hosts = await listGitHosts<T>(scope);
  if (!hosts.some((h) => h.id === "github" && !h.connected)) return { hosts, failure: null };
  try {
    const { connected } = await invoke<T>("check_git_host", { id: "github", ...(scope === undefined ? {} : { scope }) });
    const ready = hosts.map((h) => (h.id === "github" ? { ...h, connected } : h));
    setKnown(Object.fromEntries(ready.map((h) => [h.id, h])));
    return { hosts: ready, failure: null };
  } catch (error) {
    return { hosts, failure: claveDe(error) === "providers.error.not_connected" ? null : asFailure(error) };
  }
}

/**
 * Desk: el motor tira su token de GitHub guardado y `git` y `gh` usan la cuenta nueva desde la siguiente orden.
 * Si el aviso falla, el cambio ya quedó guardado y el motor se entera por `credentials.changed`; la web solo tiene ese camino.
 */
export async function notifyGithubAccountChanged(workspace: string): Promise<void> {
  if (!capabilities().nativeWindow) return;
  await invoke("github_account_changed", { id: workspace }).catch(() => {});
}

function vocabularyOf(id: string | undefined): GitHostVocabulary | undefined {
  if (!requested && Object.keys(known()).length === 0) {
    requested = true;
    void listGitHosts().catch(() => { requested = false; });
  }
  return id ? known()[id]?.vocabulary : undefined;
}

/** `#12` o `!12`. Sin servicio conocido, el de los dos que llegaron primero. */
export function changeNumber(gitHost: string | undefined, n: number): string {
  return `${vocabularyOf(gitHost)?.change_prefix ?? "#"}${n}`;
}

/** «PR» o «MR». */
export function changeShort(gitHost: string | undefined): string {
  const v = vocabularyOf(gitHost);
  return v ? prosa(v.change_short) : t("projects.git.change_short_default");
}

/** «Comprobaciones» o «Pipeline». */
export function checksName(gitHost: string | undefined): string {
  const v = vocabularyOf(gitHost);
  return v ? prosa(v.checks) : t("projects.git.checks_default");
}
