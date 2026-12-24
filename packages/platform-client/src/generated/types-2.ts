// GENERADO por packages/platform-client/scripts/generate.mjs desde contract/openapi.json. No editar a mano.
// repo: danil-labs/danil-contracts; commit: 1c7d16850dc084dd5afab6bc0ca1e4d2b888150b; path: platform/openapi.json; billing-v2: platform/billing-v2/openapi/public.openapi.json platform/billing-v2/schemas/common.v1.schema.json (commit 1d1a1e1358e4ff357547598ea798e2dc2ec08c62; copiados en contract/billing-v2/)

// Parte 2 de 2 de `types.ts`, que la reexporta.

import type { AccountCredential, CredentialRecipient, OrganizationRef } from "./types.ts";

export type SealedCopy = {
  machine_id: string;
  /** Sobre TERMINUS-SECRET/1 en base64 */
  sealed: string;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SelectOrganizationRequest = {
  organization_id: string;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SelectOrganizationResponse = {
  /** Identity no lo devuelve; usar organization.id. Se conserva solo por compatibilidad (regla 10). */
  active_organization_id?: string | null;
  /** Organización elegida, con plan y role. */
  organization?: OrganizationRef;
  /** Workspace de la sesión tras elegir; hoy identity devuelve null y el workspace se elige con POST /v1/workspaces/select. */
  workspace?: string | null;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SelectWorkspaceRequest = {
  /** Id del workspace, p. ej. "12". */
  workspace: string;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SelectWorkspaceResponse = {
  workspace: Workspace;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

/** DTO de workspaces (workspaces@deb0096:src/workspace-admin.ts:164-178; src/service.ts:189-201). */
export type Workspace = {
  id: string;
  org?: string;
  name?: string;
  role?: string;
  /** Id del workspace en el motor. Se omite si aún no está asignado o si la fila es de una organización distinta de la de la sesión. */
  engine_workspace_id?: string;
  /** Dónde puede correr, efectivo (sin nube permitida, solo personal). */
  runs_on?: Array<"personal" | "cloud">;
  /** Lo guardado, solo cuando difiere del efectivo porque la organización ya no permite nube. */
  runs_on_saved?: Array<"personal" | "cloud">;
  /** Derivado de runs_on; se conserva para los clientes que aún lo leen. */
  placement?: {
    /** member_computer u organization_machine; un valor desconocido se lee como organization_machine. */
    kind: string;
    /** Campos aditivos: el contrato crece sin recompilar (R10). */
    [key: string]: unknown;
  };
  /** active o archived (enumeración abierta). */
  state?: string;
  /** Solo true, cuando state es archived. */
  archived?: boolean;
  /** source_version; se manda como if_version al editar o trasladar. */
  version?: number;
  /** Siempre organization; se conserva por compatibilidad. */
  visibility?: string;
  /** Origen de un workspace trasladado. */
  moved_from?: {
    org?: string;
    account_id?: string;
    /** Campos aditivos: el contrato crece sin recompilar (R10). */
    [key: string]: unknown;
  };
  /** Solo en la respuesta de adopción: huella de la llave del motor. */
  possession?: {
    jkt?: string;
    /** Campos aditivos: el contrato crece sin recompilar (R10). */
    [key: string]: unknown;
  };
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type WorkspaceAccounts = {
  credentials: Array<AccountCredential>;
  recipients: Array<CredentialRecipient>;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type WorkspaceList = {
  items?: Array<Workspace>;
  workspaces?: Array<Workspace>;
  /** Cursor opaco de la página siguiente (páginas de 50; se envía como ?cursor=); null si no hay más. */
  next_cursor?: string | null;
  /** Solo cuando items está vacío. Enumeración abierta; hoy: no_organization (la sesión no tiene organización) o no_workspace_access (sin membresía en ningún workspace). Un valor desconocido se trata como vacío sin causa conocida. */
  empty_reason?: string;
  /** Workspace activo de la sesión, o null si no hay. */
  active_workspace_id?: string | null;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};
