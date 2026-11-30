/**
 * Entrada sin framework de los paquetes de agentes: modelo, consultas y controlador. La usa el
 * teléfono (`apps/mobile`, React Native), que no puede cargar `index.ts` ni `model.ts` (traen
 * Solid y la ventana). Nada de aquí importa un framework ni el DOM.
 */
export {
  agentConfigIcon,
  agentConfigPath,
  agentEntryKey,
  agentLabelKey,
  packageAgentLabelKey,
  agentOrigin,
  agentProject,
  agentShadowedBy,
  declaredIcon,
  describeAlsoIn,
  packageMarkKey,
  agentsOf,
  BUSINESS_AGENT_PACKAGE,
  installedSkills,
  installGate,
  packageTextKey,
  resolveAgentsInContext,
  winnersIn,
  sharedSkills,
  versionOf,
  type AgentContext,
  type AgentOrigin,
  type LeveledAgent,
  type MergedAgent,
  type AgentPackage,
  type PackageRow,
  type PackageState,
  type RepoAgent,
} from "./model/agent-packages.ts";
export type { PackagesScope, PackagesView } from "./queries/agent-packages.ts";
export { accountAgentIcon, accountAgentPackage } from "./queries/agent-packages.ts";
export {
  acquireAgentPackages,
  agentPackagesController,
  SEED_ATTEMPTS,
  type AgentPackagesController,
  type AgentPackagesSnapshot,
  type InstallNotice,
} from "./queries/agent-packages-controller.ts";
