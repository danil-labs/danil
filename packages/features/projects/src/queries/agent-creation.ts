import { callEngine } from "../../../../engine-client/src/client.ts";
import { getEngineQueryClient, invalidateEngineDomain } from "../../../../engine-client/src/queries.ts";
import type { CreatedHandler } from "../../../../ui/src/lib/model";

export const createAgent = async (payload: {
  name: string;
  description: string;
  instructions?: string;
  scope?: unknown;
}): Promise<(CreatedHandler)> => {
  const created = await callEngine<(CreatedHandler)>("create_agent", payload);
  invalidateEngineDomain(getEngineQueryClient(), "agents");
  return created;
};

export const saveAgentProfile = async (payload: {
  project: string;
  name: string;
  displayName?: string | null;
  body?: unknown;
  veil?: unknown;
  profile?: unknown;
}): Promise<void> => {
  await callEngine("save_agent_profile", payload);
  invalidateEngineDomain(getEngineQueryClient(), "agents", { projectId: payload.project });
};

export const setAgentModel = async (payload: {
  project: string;
  name: string;
  provider?: string;
  model: string;
  effort: string | null;
}): Promise<void> => {
  await callEngine("set_agent_model", payload);
  invalidateEngineDomain(getEngineQueryClient(), "agents", { projectId: payload.project });
};
