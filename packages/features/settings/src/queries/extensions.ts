/**
 * Consultas y mutaciones de Configuración › Plugins sobre `@danil/platform-client`.
 */
import { callEngine } from "../../../../engine-client/src/client.ts";
import {
  approveExtensionProposal,
  createConnectorSecretConnection,
  ExtensionsApiError,
  installExtension,
  listExtensionProposals,
  listExtensions,
  registerPrivateExtension,
  rejectExtensionProposal,
  removeExtension,
  listExtensionWorkspaceOptions,
  setExtensionInstallationWorkspaces,
  type CreateConnectorSecretPayload,
  type ExtensionCatalogItem,
  type ExtensionProposal,
  type ExtensionsCallOptions,
  type ExtensionsCatalogResponse,
  type ExtensionsTransportDeps,
  type ExtensionWorkspaceOption,
  type InstallExtensionPayload,
  type RegisterPrivateExtensionPayload,
} from "../../../../platform-client/src/extensions.ts";
import { extensionInstallPayload } from "../model/extensions.ts";
import { isNotAvailableStatus } from "../../../../platform-client/src/index.ts";

export type {
  CreateConnectorSecretPayload,
  ExtensionCatalogItem,
  ExtensionProposal,
  ExtensionsCallOptions,
  ExtensionsCatalogResponse,
  ExtensionsTransportDeps,
  ExtensionWorkspaceOption,
  InstallExtensionPayload,
  RegisterPrivateExtensionPayload,
};

export type ExtensionsSnapshot = {
  catalog: ExtensionsCatalogResponse;
  proposals: ExtensionProposal[];
};

export async function loadExtensionsSnapshot(
  options: ExtensionsCallOptions = {},
  deps?: ExtensionsTransportDeps,
): Promise<ExtensionsSnapshot> {
  const [catalog, proposals] = await Promise.all([
    listExtensions(options, deps),
    listExtensionProposals(options, deps).catch((error) => {
      if (
        error instanceof ExtensionsApiError &&
        (isNotAvailableStatus(error.status) || error.status === 403 || error.code === "route_unavailable")
      ) {
        return [];
      }
      throw error;
    }),
  ]);
  return { catalog, proposals };
}

export function installOrgExtension(
  extensionId: string,
  payload: InstallExtensionPayload = {},
  options: ExtensionsCallOptions = {},
) {
  return installExtension(extensionId, payload, options);
}

/**
 * Instala o reactiva un plugin. Una instalación nueva nace disponible solo en el workspace activo
 * (decisión de alcance por workspace); reactivar o reconectar conserva el alcance que ya tenía.
 */
export function installOrgExtensionFor(
  item: Pick<ExtensionCatalogItem, "id" | "installed" | "status">,
  payload: InstallExtensionPayload = {},
  options: ExtensionsCallOptions = {},
) {
  return installExtension(item.id, extensionInstallPayload(item, payload, options.workspaceId ?? null), options);
}

export function loadExtensionWorkspaceOptions(options: ExtensionsCallOptions = {}) {
  return listExtensionWorkspaceOptions(options);
}

export function saveExtensionWorkspaces(
  extensionId: string,
  workspaceIds: readonly string[] | null,
  options: ExtensionsCallOptions = {},
) {
  return setExtensionInstallationWorkspaces(extensionId, workspaceIds, options);
}

export function removeOrgExtension(extensionId: string, options: ExtensionsCallOptions = {}) {
  return removeExtension(extensionId, options);
}

export function approveOrgExtensionProposal(proposalId: string, options: ExtensionsCallOptions = {}) {
  return approveExtensionProposal(proposalId, options);
}

export function rejectOrgExtensionProposal(proposalId: string, options: ExtensionsCallOptions = {}) {
  return rejectExtensionProposal(proposalId, options);
}

export function registerOrgPrivateExtension(
  payload: RegisterPrivateExtensionPayload,
  options: ExtensionsCallOptions = {},
) {
  return registerPrivateExtension(payload, options);
}

export function saveExtensionSecretConnection(
  payload: CreateConnectorSecretPayload,
  options: ExtensionsCallOptions = {},
) {
  return createConnectorSecretConnection(payload, options);
}

/**
 * Sincroniza de forma genérica los artefactos `local_stdio` con el motor local/VM.
 * Tolerante con motores que aún no exponen la extensión `local_extensions_v1`.
 */
export async function syncLocalEngineExtensions(): Promise<void> {
  try {
    await callEngine("local_extension_sync");
  } catch {
    // Motores sin local_extensions_v1 o sin máquina activa.
  }
}

/** Quita los artefactos locales de una extensión `local_stdio` del motor local/VM. */
export async function uninstallLocalEngineExtension(extensionId: string): Promise<void> {
  try {
    await callEngine("local_extension_uninstall", { extensionId });
  } catch {
    // Tolerante con motores sin local_extensions_v1.
  }
}
