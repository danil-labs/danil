/**
 * La máquina de una tarea abierta queda fijada (`Fleet.pin`): una relectura de la lista de otro contexto no la
 * quita; solo la lista de su propio contexto que contesta sin ella, `closeMember` (404) o que su contexto salga
 * del conjunto. Cada `pin` lleva su `unpin` (contador).
 *
 *   node --test packages/features/machines/test/fleet-pins.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { Fleet } from "../src/model/fleet/fleet.ts";
import type { Link, MachineInfo } from "../src/model/fleet/fleet-types.ts";

function setup() {
  let closed = 0;
  const pins: string[] = [];
  const fleet = new Fleet({
    self: null,
    connect: (): Link => ({ state: () => "online", start() {}, close: () => { closed++; }, subscribe() {}, onState: () => () => {}, onEvents: () => () => {}, call: async () => ({ value: null, cached: null }) }),
    onPin: (machine, context) => pins.push(`${machine}@${context ?? ""}`),
  });
  return { fleet, closed: () => closed, pins };
}
const row = (id: string, context: string): MachineInfo => ({ id, name: id, wakes: true, kind: "organization", organizationId: `org_${context}`, context });

test("a pinned machine survives a reread of another context's list", () => {
  const { fleet, closed, pins } = setup();
  fleet.setMachines([row("m_p", "p")]);
  fleet.pin({ machine: "m_x", context: "x", org: "org_x" }, row("m_x", "x"));
  assert.equal(fleet.has("m_x", "x"), true, "pin with its row adds the member");
  assert.deepEqual(pins, ["m_x@x"]);
  fleet.setMachines([row("m_p", "p")], { answered: ["p"] });
  assert.equal(fleet.has("m_x", "x"), true, "p's list does not remove x's pinned machine");
  assert.equal(closed(), 0);
});

test("only its own context answering without it removes a pinned machine", () => {
  const { fleet } = setup();
  fleet.pin({ machine: "m_x", context: "x", org: "org_x" }, row("m_x", "x"));
  fleet.setMachines([], { answered: ["x"] });
  assert.equal(fleet.has("m_x", "x"), false);
  assert.equal(fleet.pinned("m_x", "x"), false, "and its pin is forgotten, so a reopen pins it again");
});

test("pins are counted; the last unpin lets the next list drop it", () => {
  const { fleet } = setup();
  const target = { machine: "m_x", context: "x", org: "org_x" };
  fleet.pin(target, row("m_x", "x"));
  fleet.pin(target);
  assert.equal(fleet.pinned("m_x", "x"), true);
  fleet.unpin(target);
  fleet.setMachines([]);
  assert.equal(fleet.has("m_x", "x"), true, "still pinned once");
  fleet.unpin(target);
  assert.equal(fleet.pinned("m_x", "x"), false);
  fleet.setMachines([]);
  assert.equal(fleet.has("m_x", "x"), false);
});

test("closeMember (a 404 of that machine) and leaving the session set forget the pin", () => {
  const { fleet } = setup();
  fleet.pin({ machine: "m_x", context: "x" }, row("m_x", "x"));
  fleet.closeMember("m_x", "x");
  assert.equal(fleet.has("m_x", "x"), false);
  assert.equal(fleet.pinned("m_x", "x"), false);
  fleet.pin({ machine: "m_y", context: "y" }, row("m_y", "y"));
  fleet.pruneContexts(["p"]);
  assert.equal(fleet.has("m_y", "y"), false);
  assert.equal(fleet.pinned("m_y", "y"), false);
});
