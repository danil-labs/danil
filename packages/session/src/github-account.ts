/**
 * GitHub de la persona en el navegador: los comandos `github_account_*` los
 * contesta el borde (`/v1/credentials/github*`) con la sesión de la persona, no
 * una máquina. Así funcionan con todas apagadas. La ventana manda los mismos
 * nombres a su motor, que devuelve el JSON de credentials tal cual.
 */
import {
  type GithubAnswer,
  type GithubSource,
  disconnectGithub,
  githubAuthorize,
  githubInstallations,
  githubStatus,
} from "../../platform-client/src/github.ts";
import { webCredentialSource } from "../../platform-client/src/credentials.ts";
import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { githubAccountFailure } from "../../features/settings/src/model/github-account-failures.ts";

type Args = Record<string, unknown>;

export type ControlPlaneCommands = {
  /** Si este comando lo contesta el plano de control y no una máquina. */
  answers(command: string): boolean;
  handle(command: string, args: Args): Promise<unknown>;
};

const COMMANDS = new Set([
  "github_account_status",
  "github_account_authorize",
  "github_account_installations",
  "github_account_disconnect",
]);

const failure = githubAccountFailure;

/** A dónde vuelve el navegador después de GitHub: esta misma página, sin lo que agregó la vuelta anterior. */
export function returnToOf(href: string): string {
  const url = new URL(href);
  for (const key of ["github", "code"]) url.searchParams.delete(key);
  url.hash = "";
  return url.toString();
}

/** Los comandos de GitHub sobre una fuente del borde (la cookie en la web). */
export function webGithubAccount(options: {
  source: GithubSource;
  onUnauthorized?: () => void;
  /** La página actual (`window.location.href`). */
  href: () => string;
}): ControlPlaneCommands {
  const { source } = options;

  async function value<T>(answer: Promise<GithubAnswer<T>>): Promise<T> {
    const a = await answer;
    if (a.kind === "ok") return a.value;
    if (a.kind === "unauthorized") {
      options.onUnauthorized?.();
      throw failure("unauthorized");
    }
    throw failure(a.code ?? (a.status === null ? null : `http_${a.status}`));
  }

  return {
    answers: (command) => COMMANDS.has(command),
    async handle(command) {
      switch (command) {
        case "github_account_status":
          return value(githubStatus(source));
        case "github_account_authorize":
          return value(githubAuthorize(source, returnToOf(options.href())));
        case "github_account_installations":
          return value(githubInstallations(source));
        case "github_account_disconnect":
          return value(disconnectGithub(source)).then(() => ({ ok: true }));
      }
      throw failure("command");
    },
  };
}

/** GitHub de la persona sobre el transporte de cookie/CSRF del borde (`/v1`). */
export function webEdgeGithubAccount(
  origin: string,
  transport: EdgeTransport,
  href: () => string,
  onUnauthorized?: () => void,
): ControlPlaneCommands {
  const base = origin.replace(/\/+$/, "");
  // Las rutas ya llevan `/v1`: el endpoint es el origen, y la fuente quita `/v1/` antes del transporte.
  const source: GithubSource = { ...webCredentialSource(base, transport), endpoint: base };
  return webGithubAccount({ source, href, onUnauthorized });
}

/** Compone varios manejadores del plano de control en orden de prioridad. */
export function composeControlPlane(...handlers: (ControlPlaneCommands | undefined)[]): ControlPlaneCommands {
  const active = handlers.filter((h): h is ControlPlaneCommands => Boolean(h));
  return {
    answers: (command) => active.some((h) => h.answers(command)),
    handle: (command, args) => {
      const owner = active.find((h) => h.answers(command));
      if (!owner) throw failure("command");
      return owner.handle(command, args);
    },
  };
}
