export type WorkspaceProjectFolder = {
  id: string;
  kind?: string;
  label?: string;
  remote?: string;
};

export type WorkspaceProjectRecord = {
  id: string;
  name: string;
  chatSessionId: string | null;
  folders: WorkspaceProjectFolder[];
  bots: string[];
  version: number;
  createdAt?: string;
  updatedAt?: string;
};

export type WorkspaceProjectsSnapshot = {
  projects: WorkspaceProjectRecord[];
  taskProjects: Record<string, string>;
};

export type CreateWorkspaceProjectRequest = {
  name: string;
  folderIds: string[];
  botNames: string[];
};

export type WorkspaceProjectsSource = {
  read(workspace: string, context?: string): Promise<WorkspaceProjectsSnapshot | null>;
  create(workspace: string, input: CreateWorkspaceProjectRequest, context?: string): Promise<WorkspaceProjectRecord | null>;
  assignTask(workspace: string, taskRef: string, projectId: string | null, context?: string): Promise<boolean>;
  forget(context?: string): void;
};
