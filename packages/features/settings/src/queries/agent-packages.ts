import {
  readWorkspaceAgentsFile,
  seedWorkspaceAgents,
  workspaceAgentsFiles,
  type WorkspaceAgentsSend,
} from "../../../../platform-client/src/workspace-agents.ts";
import {
  AGENT_PACKAGES,
  agentDescription,
  agentFilePath,
  detectPackage,
  PACKAGES_MANIFEST_PATH,
  readPackagesManifest,
  type AgentPackage,
  type PackageState,
} from "../model/agent-packages.ts";

/** Con qué cuenta se lee: el contexto de la sesión y el id del workspace en el motor. */
export type PackagesScope = { context: string; workspace: string; send: WorkspaceAgentsSend; groupRole: string | null };

export type PackageRow = { pkg: AgentPackage; state: PackageState; paths: string[] };

export type PackagesView =
  | { kind: "ready"; rows: PackageRow[]; role: string | null; descriptions: Record<string, string | null> }
  /** El borde o el servicio aún no contestan: reintentar sin molestar. */
  | { kind: "not_yet" }
  | { kind: "forbidden" }
  | { kind: "error"; code: string };

/**
 * Qué paquetes hay en el repo `.agents/` del workspace. `role` da el rol de la persona en ese
 * workspace (la ventana lo lee de `GET /v1/workspaces`; el teléfono, de su registro).
 */
export async function loadAgentPackages(scope: PackagesScope, role: () => Promise<string | null>): Promise<PackagesView> {
  const [tree, roleName] = await Promise.all([
    workspaceAgentsFiles(scope.send, scope.context, scope.workspace),
    role().catch(() => scope.groupRole),
  ]);
  if (tree.kind === "not_yet" || tree.kind === "missing") return { kind: "not_yet" };
  if (tree.kind === "forbidden") return { kind: "forbidden" };
  if (tree.kind === "error") return { kind: "error", code: tree.code };
  const paths = tree.value.files.map((f) => f.path);
  let manifestText: string | null = null;
  if (paths.includes(PACKAGES_MANIFEST_PATH)) {
    const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, PACKAGES_MANIFEST_PATH);
    if (read.kind === "ok") manifestText = read.value;
  }
  const manifest = readPackagesManifest(manifestText);
  const rows = AGENT_PACKAGES.map((pkg) => ({ pkg, state: detectPackage(pkg, paths, manifest), paths }));
  const installedAgents = rows.flatMap((r) => (r.state.kind === "installed" ? r.state.agents : []));
  const descriptions: Record<string, string | null> = {};
  await Promise.all(installedAgents.map(async (agent) => {
    const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, agentFilePath(agent));
    descriptions[agent] = read.kind === "ok" ? agentDescription(read.value) : null;
  }));
  return { kind: "ready", rows, role: roleName, descriptions };
}

export type InstallOutcome =
  | { kind: "installed" }
  | { kind: "template_empty" }
  | { kind: "repo_not_empty" }
  | { kind: "not_yet" }
  | { kind: "forbidden" }
  | { kind: "error"; code: string };

export async function installAgentPackage(scope: PackagesScope): Promise<InstallOutcome> {
  const seed = await seedWorkspaceAgents(scope.send, scope.context, scope.workspace);
  if (seed.kind === "not_yet" || seed.kind === "missing") return { kind: "not_yet" };
  if (seed.kind === "forbidden") return { kind: "forbidden" };
  if (seed.kind === "error") return { kind: "error", code: seed.code };
  if (seed.value.status === "seeded") return { kind: "installed" };
  if (seed.value.status === "template_empty") return { kind: "template_empty" };
  if (seed.value.status === "already_populated") return { kind: "repo_not_empty" };
  return { kind: "error", code: seed.value.status };
}
