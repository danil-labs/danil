import { callEngine } from "../../../../engine-client/src/client.ts";
import { githubAccountFailureOf } from "../../../../ui/src/lib/github-account-failures.ts";
import {
  authorizeGithubAccount,
  getGithubAccountInstallations,
  getGithubAccountStatus,
  githubAuthorizeOf,
  githubInstallationsOf,
  githubStatusOf,
  installGh,
  type GithubStatus,
} from "./tool-cards.ts";
import type { Integracion } from "../model/tool-cards.ts";
import type { EstadoDeIntegraciones } from "./integrations-state.ts";

export const GITHUB_POLL_MS = 3_000;
export const GITHUB_POLL_FOR_MS = 10 * 60_000;

export type GithubConnectorState = Pick<
  EstadoDeIntegraciones,
  "estados" | "setEstados" | "setErrores" | "github" | "setGithub" | "scope" | "guardado" | "contarConectadas"
>;

const openExternalUrl = (target: string) => callEngine("open_external", { target });

export async function readGithubAccount(scope: string): Promise<GithubStatus | null> {
  try {
    return githubStatusOf(await getGithubAccountStatus(scope));
  } catch {
    return null;
  }
}

/** Conecta GitHub en la cuenta de Danil desde el alta: autoriza, espera aprobación, instala `gh` y abre instalaciones si falta alguna. */
export function createGithubConnector(
  estado: GithubConnectorState,
  opts: {
    cerrada: () => boolean;
    cargar: () => Promise<void>;
    explicar: (e: unknown) => string;
    pollMs?: number;
    pollForMs?: number;
  },
) {
  const { estados, setEstados, setErrores, github, setGithub, scope, guardado, contarConectadas } = estado;
  const pollMs = opts.pollMs ?? GITHUB_POLL_MS;
  const pollForMs = opts.pollForMs ?? GITHUB_POLL_FOR_MS;
  let intento = 0;
  let vigia: ReturnType<typeof setTimeout> | undefined;

  function cancelar() {
    intento++;
    clearTimeout(vigia);
    vigia = undefined;
  }

  async function conectar(i: Integracion) {
    cancelar();
    const mio = intento;
    const vigente = () => !opts.cerrada() && mio === intento && estados[i.id]?.k === "conectando";
    setEstados(i.id, { k: "conectando" });
    try {
      const sc = await scope;
      if (!vigente()) return;
      const reauthorizing = github()?.status === "reauthorize";
      const { url, opened } = githubAuthorizeOf(await authorizeGithubAccount(sc));
      if (!vigente()) return;
      if (!opened) openExternalUrl(url).catch(() => {});
      const hasta = Date.now() + pollForMs;
      const vigilar = () => {
        clearTimeout(vigia);
        vigia = setTimeout(async () => {
          vigia = undefined;
          if (!vigente()) return;
          if (Date.now() > hasta) {
            setEstados(i.id, guardado(i));
            return;
          }
          let rawStatus: unknown = null;
          let next: GithubStatus | null = null;
          try {
            rawStatus = await getGithubAccountStatus(sc);
            next = githubStatusOf(rawStatus);
          } catch {
            // Fallo transitorio al preguntar: seguimos esperando hasta que responda o caduque.
          }
          if (!vigente()) return;
          if (next?.connected && !(reauthorizing && next.status === "reauthorize")) {
            setGithub(next);
            setEstados(i.id, guardado(i));
            contarConectadas();
            installGh().catch(() => {});
            try {
              const rawInstalls = await getGithubAccountInstallations(sc);
              if (!opts.cerrada()) {
                const listed = githubInstallationsOf(rawInstalls);
                const installPending = Boolean(
                  (rawInstalls as { install_pending?: unknown } | null)?.install_pending ||
                    (rawStatus as { install_pending?: unknown } | null)?.install_pending,
                );
                const installUrl = listed.install_url ?? next.install_url;
                if (listed.installations.length === 0 && !installPending && installUrl) {
                  openExternalUrl(installUrl).catch(() => {});
                }
              }
            } catch {
              // No poder listar instalaciones no revierte la cuenta ya conectada.
            }
            if (!opts.cerrada()) void opts.cargar();
            return;
          }
          vigilar();
        }, pollMs);
      };
      vigilar();
    } catch (e) {
      if (!vigente()) return;
      setErrores(i.id, opts.explicar(githubAccountFailureOf(e)));
      setEstados(i.id, guardado(i));
    }
  }

  return { conectar, cancelar };
}
