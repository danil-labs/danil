/**
 * Consultas y mutaciones de Configuración › Extensiones sobre `@danil/platform-client`.
 */
import {
  approveExtensionProposal,
  ExtensionsApiError,
  installExtension,
  listExtensionProposals,
  listExtensions,
  registerPrivateExtension,
  rejectExtensionProposal,
  removeExtension,
  type ExtensionCatalogItem,
  type ExtensionProposal,
  type ExtensionsCallOptions,
  type ExtensionsCatalogResponse,
  type InstallExtensionPayload,
  type RegisterPrivateExtensionPayload,
} from "../../../../platform-client/src/extensions.ts";
import { isNotAvailableStatus } from "../../../../platform-client/src/index.ts";

export type {
  ExtensionCatalogItem,
  ExtensionProposal,
  ExtensionsCallOptions,
  ExtensionsCatalogResponse,
  InstallExtensionPayload,
  RegisterPrivateExtensionPayload,
};

export type ExtensionsSnapshot = {
  catalog: ExtensionsCatalogResponse;
  proposals: ExtensionProposal[];
};

export async function loadExtensionsSnapshot(options: ExtensionsCallOptions = {}): Promise<ExtensionsSnapshot> {
  const [catalog, proposals] = await Promise.all([
    listExtensions(options),
    listExtensionProposals(options).catch((error) => {
      if (error instanceof ExtensionsApiError && isNotAvailableStatus(error.status)) return [];
      return [];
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
