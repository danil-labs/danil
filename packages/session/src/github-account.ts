/**
 * GitHub de la persona por organización en el navegador: los comandos `github_account_*`
 * los contesta el borde (`/v1/credentials/github*`) con el contexto de la organización
 * activa (`X-Danil-Session`), no una máquina. Así funcionan con todas apagadas. La
 * ventana manda los mismos nombres a su motor, que devuelve el JSON de credentials tal cual.
 *
 * El estado en memoria de sesión se indexa estrictamente por `(person_id, organization_id)`
 * y nunca por una clave global: conectar o desconectar en Org A invalida únicamente Org A.
 */
import {
  type GithubAnswer,
  type GithubInstallations,
  type GithubSource,
  type GithubStatus,
  disconnectGithub,
  githubAuthorize,
  githubInstallations,
  githubStatus,
} from "../../platform-client/src/github.ts";
import { webCredentialSource } from "../../platform-client/src/credentials.ts";
import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { githubAccountFailure } from "../../ui/src/lib/github-account-failures.ts";

type Args = Record<string, unknown>;

export type GithubSessionScope = {
  personId: string;
  organizationId: string;
};

export type GithubSessionSnapshot = {
  status: GithubStatus | null;
  installations: GithubInstallations | null;
};

export type ControlPlaneCommands = {
  /** Si este comando lo contesta el plano de control y no una máquina. */
  answers(command: string): boolean;
  handle(command: string, args: Args): Promise<unknown>;
};

export type WebGithubAccountCommands = ControlPlaneCommands & {
  /** Instantánea no secreta en memoria para `(person_id, organization_id)`, o `null`. */
  snapshot(scope: GithubSessionScope | null | undefined): GithubSessionSnapshot | null;
  /** Invalida únicamente la entrada de `(person_id, organization_id)` sin tocar otras orgs. */
  invalidate(scope: GithubSessionScope | null | undefined): void;
  /** Limpia todo el estado en memoria (al cerrar sesión global). */
  clear(): void;
};

const COMMANDS = new Set([
  "github_account_status",
  "github_account_authorize",
  "github_account_installations",
  "github_account_disconnect",
]);

const failure = githubAccountFailure;

/** Clave estricta `(person_id, organization_id)`; `null` si falta cualquiera de los dos. */
export function githubScopeKey(scope: GithubSessionScope | null | undefined): string | null {
  const personId = scope?.personId?.trim();
  const organizationId = scope?.organizationId?.trim();
  if (!personId || !organizationId) return null;
  return `${encodeURIComponent(personId)}::${encodeURIComponent(organizationId)}`;
}

function scopeFromArgs(args: Args | undefined): GithubSessionScope | null {
  const personId = typeof args?.person_id === "string" ? args.person_id.trim() : "";
  const organizationId = typeof args?.organization_id === "string" ? args.organization_id.trim() : "";
  return personId && organizationId ? { personId, organizationId } : null;
}

/** A dónde vuelve el navegador después de GitHub: esta misma página, sin lo que agregó la vuelta anterior. */
export function returnToOf(href: string): string {
  const url = new URL(href);
  for (const key of ["github", "code"]) url.searchParams.delete(key);
  url.hash = "";
  return url.toString();
}

/** Los comandos de GitHub sobre una fuente del borde (la cookie en la web), acotados por `(person_id, organization_id)`. */
export function webGithubAccount(options: {
  source: GithubSource;
  onUnauthorized?: () => void;
  /** La página actual (`window.location.href`). */
  href: () => string;
  /** Identidad `(personId, organizationId)` del contexto activo; sin ella no se guarda caché global. */
  scope?: () => GithubSessionScope | null;
  /** Aviso al invalidar un ámbito específico (conectar, desconectar o 401 en esa org). */
  onInvalidate?: (scope: GithubSessionScope) => void;
}): WebGithubAccountCommands {
  const { source } = options;
  const snapshots = new Map<string, GithubSessionSnapshot>();

  const currentScope = (args?: Args): GithubSessionScope | null => scopeFromArgs(args) ?? options.scope?.() ?? null;

  function invalidate(scope: GithubSessionScope | null | undefined) {
    const key = githubScopeKey(scope);
    if (!key || !scope) return;
    snapshots.delete(key);
    options.onInvalidate?.({ personId: scope.personId.trim(), organizationId: scope.organizationId.trim() });
  }

  function clear() {
    snapshots.clear();
  }

  async function value<T>(answer: Promise<GithubAnswer<T>>, scope: GithubSessionScope | null): Promise<T> {
    const a = await answer;
    if (a.kind === "ok") return a.value;
    if (a.kind === "unauthorized") {
      if (scope) invalidate(scope);
      else clear();
      options.onUnauthorized?.();
      throw failure("unauthorized");
    }
    throw failure(a.code ?? (a.status === null ? null : `http_${a.status}`));
  }

  return {
    answers: (command) => COMMANDS.has(command),
    snapshot: (scope) => {
      const key = githubScopeKey(scope);
      return key ? (snapshots.get(key) ?? null) : null;
    },
    invalidate,
    clear,
    async handle(command, args = {}) {
      const scope = currentScope(args);
      const key = githubScopeKey(scope);
      switch (command) {
        case "github_account_status": {
          const status = await value(githubStatus(source), scope);
          if (key && scope && (!status.organization_id || status.organization_id === scope.organizationId.trim())) {
            const prev = snapshots.get(key);
            snapshots.set(key, {
              status,
              installations: status.connected ? (prev?.installations ?? null) : null,
            });
          }
          return status;
        }
        case "github_account_authorize": {
          const authorized = await value(githubAuthorize(source, returnToOf(options.href())), scope);
          invalidate(scope);
          return authorized;
        }
        case "github_account_installations": {
          const listed = await value(githubInstallations(source), scope);
          const afterKey = githubScopeKey(currentScope(args));
          if (key && afterKey === key) {
            const prev = snapshots.get(key);
            snapshots.set(key, { status: prev?.status ?? null, installations: listed });
          }
          return listed;
        }
        case "github_account_disconnect": {
          await value(disconnectGithub(source), scope);
          invalidate(scope);
          return { ok: true };
        }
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
  extra?: {
    scope?: () => GithubSessionScope | null;
    onInvalidate?: (scope: GithubSessionScope) => void;
  },
): WebGithubAccountCommands {
  return webGithubAccount({
    source: webCredentialSource(origin, transport),
    href,
    onUnauthorized,
    scope: extra?.scope,
    onInvalidate: extra?.onInvalidate,
  });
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
