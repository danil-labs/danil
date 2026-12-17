/**
 * Consultas y mutaciones de Configuración › Extensiones sobre `@danil/platform-client`.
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
  type CreateConnectorSecretPayload,
  type ExtensionCatalogItem,
  type ExtensionProposal,
  type ExtensionsCallOptions,
  type ExtensionsCatalogResponse,
  type ExtensionsTransportDeps,
  type InstallExtensionPayload,
  type RegisterPrivateExtensionPayload,
} from "../../../../platform-client/src/extensions.ts";
import { isNotAvailableStatus } from "../../../../platform-client/src/index.ts";

export type {
  CreateConnectorSecretPayload,
  ExtensionCatalogItem,
  ExtensionProposal,
  ExtensionsCallOptions,
  ExtensionsCatalogResponse,
  ExtensionsTransportDeps,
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
