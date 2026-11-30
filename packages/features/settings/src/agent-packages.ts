/**
 * Entrada sin framework de los paquetes de agentes: modelo, consultas y controlador. La usa el
 * teléfono (`apps/mobile`, React Native), que no puede cargar `index.ts` ni `model.ts` (traen
 * Solid y la ventana). Nada de aquí importa un framework ni el DOM.
 */
export {
  agentLabelKey,
  agentsOf,
  BUSINESS_AGENT_PACKAGE,
  installedSkills,
  installGate,
  packageTextKey,
  sharedSkills,
  versionOf,
  type AgentPackage,
  type PackageRow,
  type PackageState,
} from "./model/agent-packages.ts";
export type { PackagesScope, PackagesView } from "./queries/agent-packages.ts";
export {
  agentPackagesController,
  SEED_ATTEMPTS,
  type AgentPackagesController,
  type AgentPackagesSnapshot,
  type InstallNotice,
} from "./queries/agent-packages-controller.ts";
