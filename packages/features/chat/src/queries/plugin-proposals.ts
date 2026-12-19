/**
 * Lecturas y acciones de la tarjeta de propuesta de plugin en el chat. La red va por
 * `platform-client` (catálogo y propuestas del Hub) y el motor por `engine-client`.
 */
import { callEngine } from "../../../../engine-client/src/client.ts";
import {
  approveExtensionProposal,
  ExtensionsApiError,
  listExtensionProposals,
  listExtensions,
  resolveLocalizedRailLabel,
  rejectExtensionProposal,
  type ExtensionProposal,
  type ExtensionsCallOptions,
} from "../../../../platform-client/src/extensions.ts";

export type ProposalContext = {
  isAdmin: boolean;
  plan: string | null;
  /** Nombre visible del plugin según el idioma, o el id si no está en el catálogo. */
  name: (lang: string) => string;
  /** `true` si el plugin ya está instalado en la organización. */
  installed: boolean;
  proposals: ExtensionProposal[];
};

/** Catálogo (admin, plan, nombre) y propuestas vivas, en paralelo. */
export async function loadProposalContext(extensionId: string, options: ExtensionsCallOptions): Promise<ProposalContext> {
  const [catalog, proposals] = await Promise.all([
    listExtensions(options),
    listExtensionProposals(options).catch(() => [] as ExtensionProposal[]),
  ]);
  const item = catalog.items.find((i) => i.id === extensionId) ?? null;
  return {
    isAdmin: catalog.is_admin,
    plan: catalog.plan ?? null,
    name: (lang) => (item ? resolveLocalizedRailLabel(item.display.name, lang) : "") || extensionId,
    installed: Boolean(item?.installed),
    proposals,
  };
}

/**
 * Aprueba (instala) y avisa al motor para que traiga los binarios locales sin reiniciar la sesión.
 * La sincronización es de mejor esfuerzo: un motor sin `local_extensions_v1` no la tiene.
 */
export async function approveProposal(proposalId: string, options: ExtensionsCallOptions): Promise<ExtensionProposal> {
  const { proposal } = await approveExtensionProposal(proposalId, options);
  void callEngine("local_extension_sync").catch(() => {});
  return proposal;
}

export async function rejectProposal(proposalId: string, options: ExtensionsCallOptions): Promise<ExtensionProposal> {
  return (await rejectExtensionProposal(proposalId, options)).proposal;
}

/** Código del rechazo del Hub (`plan_upgrade_required`, `organization_admin_required`…), o `null`. */
export function proposalErrorCode(error: unknown): string | null {
  return error instanceof ExtensionsApiError ? error.code : null;
}
