import { callEngine, type InvokeArgs, type InvokeOptions } from "../../../../engine-client/src/client.ts";

export type AddMcpServersArgs = { bloque: string };
export type RemoveMcpServerArgs = { name: string };
export type McpHealthEntry = [string, string];

export function addMcpServers(args: AddMcpServersArgs, options?: InvokeOptions): Promise<number> {
  return callEngine<number>("add_mcp_servers", args, options);
}

export function checkMcp(options?: InvokeOptions): Promise<McpHealthEntry[]> {
  return callEngine<McpHealthEntry[]>("check_mcp", undefined, options);
}

export function connectKnownMcp<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("connect_known_mcp", args, options);
}

export function disconnectKnownMcp<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("disconnect_known_mcp", args, options);
}

export function listKnownMcp<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("list_known_mcp", args, options);
}

export function listMcpProviders<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("list_mcp_providers", args, options);
}

export function listMcpServers<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("list_mcp_servers", args, options);
}

export function mcpLogin<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("mcp_login", args, options);
}

export function removeMcpServer(args: RemoveMcpServerArgs, options?: InvokeOptions): Promise<void> {
  return callEngine<void>("remove_mcp_server", args, options);
}
