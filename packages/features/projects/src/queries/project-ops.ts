import { callEngine } from "../../../../engine-client/src/client.ts";
import {
  ENGINE_STALE_MS,
  engineQueryKeys,
  fetchEngineQuery,
  getEngineQueryClient,
  invalidateEngineDomain,
} from "../../../../engine-client/src/queries.ts";
import type { HandlerList } from "../../../../ui/src/lib/model";

export const getProjectSetupCommand = (
  project: string,
): Promise<string | null> =>
  callEngine<string | null>("project_setup_command", { project });

export const setProjectSetupCommand = (payload: {
  project: string;
  command: string | null;
}): Promise<void> =>
  callEngine("set_project_setup_command", payload);

export const listAgents = (project: string): Promise<(HandlerList)> =>
  fetchEngineQuery(getEngineQueryClient(), {
    queryKey: engineQueryKeys.agents(null, project),
    queryFn: () => callEngine<(HandlerList)>("list_agents", { project }),
    staleTime: ENGINE_STALE_MS.agents,
  });

export const setAgentHidden = async (payload: {
  project: string;
  name: string;
  hidden: boolean;
}): Promise<void> => {
  await callEngine("set_agent_hidden", payload);
  invalidateEngineDomain(getEngineQueryClient(), "agents", { projectId: payload.project });
};

export const openExternal = (target: string): Promise<void> =>
  callEngine("open_external", { target });
