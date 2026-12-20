/**
 * Entrada sin framework de los paquetes de agentes: modelo, consultas y controlador. La usa el
 * teléfono (`apps/mobile`, React Native), que no puede cargar `index.ts` ni `model.ts` (traen
 * Solid y la ventana). Nada de aquí importa un framework ni el DOM.
 */
export {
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
  installedSkills,
  installGate,
  packageTextKey,
  resolveAgentsInContext,
  winnersIn,
  sharedSkills,
  versionOf,
  type AgentOrigin,
  type LeveledAgent,
  type AgentPackage,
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
