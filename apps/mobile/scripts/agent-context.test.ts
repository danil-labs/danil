import assert from "node:assert/strict";
import { test } from "node:test";
import { agentsInContext, snapshotOf } from "../src/lib/engine.ts";
import type { Host } from "../src/lib/hosts.ts";

/**
 * Alcance por contexto (Alejandro, 2026-11-30): la carpeta A trae un `ventas` en su repo; el del
 * workspace es del paquete Business. `list_agents {project}` contesta como el motor: los del workspace
 * en todas las carpetas y los del repo solo en la suya.
 */
const workspaceVentas = { name: "ventas", own: true, own_scope: { kind: "workspace" }, package: "business" };
const repoVentas = { name: "ventas", own: false, own_scope: null };
const repoQa = { name: "qa", own: false, own_scope: null };
const host = {
  id: "machine",
  async call(command: string, _workspace: string, args: { project?: string }) {
    let value: unknown = [];
    if (command === "list_projects") value = [{ id: "A" }, { id: "B" }];
    if (command === "list_agents") value = { agents: args.project === "A" ? [repoVentas, repoQa, workspaceVentas] : [workspaceVentas] };
    if (command === "list_agent_profiles") value = {};
    return { value, cachedAt: null };
  },
} as unknown as Host;

test("/m: snapshotOf keeps a repo agent in its folder, and agentsInContext resolves each context on its own", async () => {
  const { agents } = await snapshotOf(host, "workspace");
  assert.deepEqual(agents.map((a) => [a.name, a.origin, a.project ?? null]).sort(), [["qa", "repo", "A"], ["ventas", "repo", "A"], ["ventas", "workspace", null]]);

  const none = agentsInContext(agents, [], null);
  assert.deepEqual(none.map((a) => [a.name, a.origin, a.package]), [["ventas", "workspace", "business"]], "without a folder only the workspace agents");

  const a = agentsInContext(agents, [], "A");
  assert.deepEqual(a.map((x) => [x.name, x.origin, x.package]).sort(), [["qa", "repo", null], ["ventas", "repo", null]], "in A its repo «ventas» shadows the workspace one");
  assert.deepEqual(a.find((x) => x.name === "ventas")?.alsoIn, [{ origin: "workspace", package: "business" }]);

  const b = agentsInContext(agents, [], "B");
  assert.deepEqual(b.map((x) => [x.name, x.origin, x.package]), [["ventas", "workspace", "business"]], "A's repo agent never affects B");
  assert.ok(b[0].places.some((p) => p.folder === "B"), "and the workspace one is available in B");
});
