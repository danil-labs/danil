import type { Component } from "solid-js";
import type { GroupReply } from "../../../../platform-client/src/treasury-config.ts";

/** Una fila del riel de sesiones: lo que Configuración lee de cada contexto. */
export type GrupoDelRiel = {
  context_id: string;
  org: string;
  org_name: string | null;
  plan: string | null;
  role?: string | null;
  personal?: boolean;
  org_type?: string | null;
  status?: string | null;
  email: string | null;
  family: string;
  person?: string | null;
  sub?: string;
  added: ReadonlySet<string> | null;
  /** `role`: el de la persona en ese workspace si el catálogo del riel lo trae (Desk); la web no. */
  available: readonly { id: string; name?: string; logo?: string | null; role?: string | null }[] | null;
};

/** Lo mínimo del riel de sesiones del shell que usa Configuración (y el diálogo de mover que pinta). */
type RielDeAjustes = {
  groups: () => readonly GrupoDelRiel[] | null | undefined;
  refresh: () => void;
  sessions: {
    send: (context: string, method: string, path: string, body?: unknown, key?: string) => Promise<{ status: number; body?: unknown; empty_reason?: unknown }>;
    sendOptional: (context: string, method: "GET" | "POST", path: string, body?: unknown, key?: string) => Promise<GroupReply>;
    close: (target: { context: string }) => Promise<void>;
    closeEmail: (email: string | null, family: string) => Promise<void>;
    addAccount: () => Promise<unknown>;
  };
};

/**
 * Lo que Configuración lee del riel de sesiones y de cuentas del shell. El shell
 * lo enchufa (R3): las pantallas lo leen con los mismos nombres que exporta el shell.
 */
export type SesionesDeAjustes = {
  sessionRailState: () => RielDeAjustes | undefined;
  accountReturn: { begin: (before: readonly string[]) => unknown };
  MoveWorkspaceDialog: Component<{ sessions: RielDeAjustes; workspace: { id: string; name: string }; onClose: () => void }>;
  MarcaDeWorkspace: Component<{ id?: string; context?: string | null; name: string; logo?: string | null; load?: () => Promise<string | null> }>;
  organizationLogo?: (context: string, workspace: string, path: string | null) => Promise<string | null>;
  resolvePlatformContext?: (
    workspace: string | null,
    context: string | null,
  ) => { contextId: string | null; orgId: string | null; workspaceId: string | null };
};

/**
 * El grupo del riel activo para un workspace y un contexto: el del contexto pedido, el del contexto
 * que resuelve la plataforma, el que lista el workspace o, si solo hay uno, ese.
 */
export function activeRailGroup(
  groups: readonly GrupoDelRiel[],
  workspace: string | null,
  context: string | null,
  resolvedContextId: string | null,
): GrupoDelRiel | undefined {
  return (
    (context ? groups.find((g) => g.context_id === context) : undefined) ??
    (resolvedContextId ? groups.find((g) => g.context_id === resolvedContextId) : undefined) ??
    (workspace ? groups.find((g) => g.available?.some((w) => w.id === workspace)) : undefined) ??
    (groups.length === 1 ? groups[0] : undefined)
  );
}

/** La persona (`sub`) de un grupo del riel; en la web, la cuenta activa si el grupo no la trae. */
export function railPersonId(group: GrupoDelRiel | undefined, webUserId: string | null | undefined): string | null {
  return group?.person?.trim() || group?.sub?.trim() || webUserId?.trim() || null;
}
