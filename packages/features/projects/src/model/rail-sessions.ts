import { createMemo, type Accessor } from "solid-js";
import { delegatedAttention, delegatedFamilies } from "../../../../ui/src/lib/tasks/family.ts";
import { withRemoteLaunchers, type RemoteScope } from "../../../../ui/src/lib/tasks/remote.ts";
import type { Project } from "../../../../ui/src/lib/model.ts";
import type { PermissionRequest } from "../../../../ui/src/lib/project-block-types.ts";
import { filterStandaloneSessions, type WorkspaceProject } from "../../../../platform-client/src/workspace-projects.ts";
import type { SessionRow } from "../screens/Sessions.tsx";

export type RailSessionsDeps = {
  permissions: Accessor<PermissionRequest[]>;
  projectList: Accessor<Project[]>;
  remoteChildScope: () => RemoteScope;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sesionesConEstado: () => Record<string, SessionRow[]>;
  vivas: Accessor<string[]>;
  workspaceProjects?: Accessor<WorkspaceProject[]>;
};

export function createRailSessions(deps: RailSessionsDeps) {
  const { permissions, projectList, remoteChildScope, sesiones, sesionesConEstado, vivas, workspaceProjects } = deps;
  const proyectosDelRiel = createMemo(() => [...projectList()]);
  const delegationFamilies = createMemo(() => delegatedFamilies(withRemoteLaunchers(Object.values(sesiones()).flat(), remoteChildScope())));
  const sesionesDelRiel = createMemo(() => {
    const current = sesionesConEstado();
    const all = Object.values(current).flat();
    const approvals = permissions().map(item => item.session);
    const known = new Map(all.map(row => [row.id, row]));
    const families = delegationFamilies();
    const decorated = Object.fromEntries(Object.entries(current).map(([folder, rows]) => [folder, rows.map(row => {
      const children = (families.get(row.id) ?? []).flatMap(id => known.get(id) ?? []);
      return children.length ? { ...row,
        delegated_activity: delegatedAttention([row, ...children], vivas(), approvals) } : row;
    })]));
    return filterStandaloneSessions(decorated, workspaceProjects?.() ?? []);
  });
  return { proyectosDelRiel, sesionesDelRiel };
}
