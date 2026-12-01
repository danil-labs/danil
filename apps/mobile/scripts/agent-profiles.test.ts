import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshotOf } from "../src/lib/engine.ts";
import type { Host } from "../src/lib/hosts.ts";

const calls: string[] = [];
function host(profilesAvailable = true): Host {
  return {
    id: "machine",
    async call(command: string, workspace: string, args: { project?: string; path?: string }) {
      assert.equal(workspace, "workspace");
      calls.push(command);
      let value: unknown = [];
      if (command === "list_projects") value = [{ id: "folder" }];
      if (command === "list_agents") value = { agents: [{ name: "Ada" }] };
      if (command === "list_agent_profiles") {
        if (!profilesAvailable) throw new Error("old engine");
        assert.equal(args.project, "folder");
        // `body` y `avatar` son campos de antes: el teléfono ya no los lee.
        value = { Ada: { icon: "bubble", body: "moon", avatar: "/private/avatar.png" } };
      }
      return { value, cachedAt: null };
    },
  } as unknown as Host;
}

test("la identidad de un agente es el ícono que devuelve el motor, sin cuerpo ni imagen propia", async () => {
  calls.length = 0;
  const snapshot = await snapshotOf(host(), "workspace");
  assert.equal(snapshot.agents[0].icon, "bubble");
  assert.deepEqual(snapshot.agents[0].places, [{ host: "machine", folder: "folder", icon: "bubble" }]);
  assert.equal("body" in snapshot.agents[0], false);
  assert.equal("avatar" in snapshot.agents[0], false);
  assert.equal(calls.includes("preview_file"), false, "no image is fetched for an agent");
});

test("un motor sin perfiles conserva el agente y lo dibuja con el respaldo", async () => {
  const snapshot = await snapshotOf(host(false), "workspace");
  assert.equal(snapshot.agents[0].name, "Ada");
  assert.equal(snapshot.agents[0].icon, null);
});
