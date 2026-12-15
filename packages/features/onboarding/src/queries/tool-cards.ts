import { callEngine } from "../../../../engine-client/src/client.ts";
import {
  githubAuthorizeOf,
  githubInstallationsOf,
  githubStatusOf,
  type GithubStatus,
} from "../../../../platform-client/src/github.ts";
import {
  allowsChannels,
  isDanilChannelPlugin,
  isPlanUpgradeRequired,
  readPlanAccess,
} from "../../../../platform-client/src/organization-access.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { errorCode } from "../../../../ui/src/lib/errorCode.ts";
import type { Frase } from "../../../../ui/src/lib/prose";

export { githubAuthorizeOf, githubInstallationsOf, githubStatusOf, type GithubStatus };

type Campo = { id: string; label: Frase; help: Frase; required: boolean };
export type Proveedor = {
  id: string;
  name: string;
  fields: Campo[];
  token_label: Frase;
  token_help: Frase;
  token_url: string;
  setup_url: string | null;
  connected: { identity: { user: string; name: string }; workspace?: string } | null;
};
export type Conocido = { id: string; grupo: string; pide_sesion: boolean; conectado: boolean; sesiones?: string[] };
export type VinculoBib = { archivo: string; coleccion?: string; ids?: string[]; sincronizado?: number; fallo?: string };
export type AgenteMcp = { id: string; label: string; recibe: boolean; instalado: boolean; login?: boolean };
export type Plugin = { id: string; installed: boolean; installing: boolean; supported: boolean };
type FalloDelMotor = { what: Frase; detail?: string };
export type AvanceDeDrive = {
  kind: "progress" | "verifying" | "done" | "cancelled" | "error" | "connection";
  received?: number;
  total?: number | null;
  failure?: FalloDelMotor | null;
};
export type EstadoDeDrive = {
  supported: boolean;
  installed: boolean;
  install: AvanceDeDrive | null;
  connected: { email: string; name: string } | null;
  unverified: FalloDelMotor | null;
};
export type DriveDeEscritorio = {
  supported: boolean;
  installed: boolean;
  running: boolean;
  mounts: { email: string | null; path: string }[];
  installer_bytes: number | null;
  unused?: boolean;
};
export type InstalacionDeDrive = {
  operation: string;
  kind: "sizing" | "downloading" | "installing" | "done" | "cancelled" | "error";
  done: number;
  bytes: number;
  failure?: string | null;
};
export type EstadoDeZotero = {
  installed: boolean;
  running: boolean;
  version: string | null;
  local_api: "ready" | "disabled" | "unsupported" | "unavailable";
  installer_bytes: number | null;
};

type proveedor = Proveedor;
type conocido = Conocido;
type agenteMcp = AgenteMcp;
type estadoDeDrive = EstadoDeDrive;
type driveDeEscritorio = DriveDeEscritorio;
type estadoDeZotero = EstadoDeZotero;
type vinculoBib = VinculoBib;
type plugin = Plugin;

export const getWorkspaceScope = () =>
  callEngine<{ active: string | null }>("list_workspaces").then((s) => s.active ?? "pending");

export const listGitHosts = (scope: string) =>
  callEngine<proveedor[]>("list_git_hosts", { scope });

export const getGithubAccountStatus = (scope: string) =>
  callEngine<unknown>("github_account_status", { scope });

export const authorizeGithubAccount = (scope: string) =>
  callEngine<unknown>("github_account_authorize", { scope });

export const getGithubAccountInstallations = (scope: string) =>
  callEngine<unknown>("github_account_installations", { scope });

export const disconnectGithubAccount = (scope: string) =>
  callEngine("github_account_disconnect", { scope });

export const listKnownMcp = () =>
  callEngine<conocido[]>("list_known_mcp");

export const listMcpProviders = () =>
  callEngine<agenteMcp[]>("list_mcp_providers");

export const getGoogleDriveStatus = () =>
  callEngine<estadoDeDrive>("google_drive_status");

export const getGoogleDriveDesktopStatus = () =>
  callEngine<driveDeEscritorio>("google_drive_desktop_status");

export const getZoteroStatus = () =>
  callEngine<estadoDeZotero>("zotero_status");

export const getZoteroBibLinks = () =>
  callEngine<vinculoBib[]>("zotero_bib_links");

export const setGoogleDriveDesktopUse = (used: boolean) =>
  callEngine("set_google_drive_desktop_use", { used });

export const connectKnownMcp = (id: string) =>
  callEngine("connect_known_mcp", { id });

export const checkGoogleDrive = () =>
  callEngine<estadoDeDrive>("check_google_drive");

export const openGoogleDriveDesktop = () =>
  callEngine("open_google_drive_desktop");

export const installGoogleDriveDesktop = () =>
  callEngine("install_google_drive_desktop");

export const getInstallSize = (operation: string) =>
  callEngine<number>("install_size", { operation });

export const installGoogleDrive = () =>
  callEngine("install_google_drive");

export const startGoogleDriveLogin = () =>
  callEngine<{ url: string }>("start_google_drive_login");

export const finishGoogleDriveLogin = () =>
  callEngine<estadoDeDrive>("finish_google_drive_login");

export const installZotero = () =>
  callEngine("install_zotero");

export const openZotero = () =>
  callEngine("open_zotero");

export const installGh = () =>
  callEngine("install_gh");

export const mcpLogin = (provider: string, id: string) =>
  callEngine("mcp_login", { provider, id });

export const connectGitHost = (scope: string, id: string, data: Record<string, string>, token: string) =>
  callEngine("connect_git_host", { scope, id, data, token });

export const cancelInstall = (operation: string) =>
  callEngine("cancel_install", { operation });

export const cancelGoogleDriveLogin = () =>
  callEngine("cancel_google_drive_login");

export const disconnectKnownMcp = (id: string) =>
  callEngine("disconnect_known_mcp", { id });

export const disconnectGoogleDrive = () =>
  callEngine("disconnect_google_drive");

export const disconnectGitHost = (id: string, scope: string) =>
  callEngine("disconnect_git_host", { id, scope });

export const syncZoteroBibs = () =>
  callEngine<vinculoBib[]>("sync_zotero_bibs");

export const unlinkZoteroBib = (path: string) =>
  callEngine("unlink_zotero_bib", { path });

export const listIntegrations = () =>
  callEngine<{ workspace: string; plugins: plugin[] }>("list_integrations");

export const installIntegration = (id: string) =>
  callEngine("install_integration", { id });

export const setIntegrationEnabled = (id: string, workspace: string, enabled: boolean) =>
  callEngine("set_integration_enabled", { id, workspace, enabled });

export const uninstallIntegration = (id: string) =>
  callEngine("uninstall_integration", { id });

/** Si un plugin de canales de Danil requiere subir de plan en la organización activa. */
export async function checkPluginChannelsUpgradeRequired(id: string): Promise<boolean> {
  if (!isDanilChannelPlugin(id)) return false;
  const context = activeWorkspaceContext() ?? displayWorkspaceContext();
  const access = await readPlanAccess(context, null);
  return access !== null && !allowsChannels(access);
}

/** Reconoce `403 plan_upgrade_required` o `plan_upgrade_required` devuelto por el motor al instalar. */
export function isPluginUpgradeRequiredError(error: unknown): boolean {
  const status =
    error && typeof error === "object" && typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : undefined;
  return isPlanUpgradeRequired(status, errorCode(error));
}
