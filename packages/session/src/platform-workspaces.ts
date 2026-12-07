import * as s from "../../platform-client/src/schema.ts";
import type { EdgeTransport } from "../../platform-client/src/edge.ts";

export const workspaceId = s.string({ regex: /^[1-9]\d*$/ });
const workspace = s.object({ id: workspaceId, org: s.string(), name: s.string(), role: s.string(), engine_workspace_id: s.nullish(s.string({ minLength: 1 })) });
const page = s.object({ items: s.array(workspace), next_cursor: s.nullable(s.string({ minLength: 1 })) });
export type PlatformWorkspace = s.Infer<typeof workspace>;

export async function listWorkspaces(call: EdgeTransport["call"]): Promise<PlatformWorkspace[]> {
  const items: PlatformWorkspace[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const result = page.parse(await (await call(`workspaces${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)).json());
    items.push(...result.items);
    cursor = result.next_cursor;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated workspace cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return items;
}
