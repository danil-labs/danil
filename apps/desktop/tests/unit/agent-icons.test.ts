import assert from "node:assert/strict";
import test from "node:test";
import { type AstroNode } from "../../../../packages/ui/src/astro.ts";
import { AGENT_FACES, agentFaceMotion, agentMosaicCells, } from "../../../../packages/ui/src/agentFaces.ts";
import { AGENT_FACE_SHAPES } from "../../../../packages/ui/src/agentFacesData.ts";
import { agentIcon, isAgentFace } from "../../../../packages/ui/src/agentIcons.ts";
import { agentConfigIcon, declaredIcon } from "../../../../packages/features/settings/src/model/agent-packages.ts";

function walk(node: AstroNode, visit: (node: AstroNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

const _ROLE = /ventas|direcci[oó]n|dise[nñ]o|finanzas|\brh\b|business|character/i;

test("the avatar paints the icon the engine returns for the agent, else the usual fallback", () => {
  assert.equal(agentIcon("asesor", "bubble"), "bubble");
  assert.equal(agentIcon("asesor", "comet"), "comet");
  // Sin ícono, o con uno que la librería no conoce, el respaldo por nombre (un astro).
  for (const icon of [null, undefined, "", "unknown-icon", "ventas"]) {
    const fallback = agentIcon("asesor", icon);
    assert.equal(fallback, agentIcon("asesor", null), String(icon));
    assert.ok(!isAgentFace(fallback));
  }
  // Un agente propio con nombre de función no recibe una cara por su nombre.
  for (const name of ["ventas", "direccion", "diseno", "finanzas", "rh", "business/ventas"]) assert.ok(!isAgentFace(agentIcon(name, null)), name);
});

test("agent.json declares the icon in extensions.danil.icon; anything else is no icon", () => {
  assert.equal(agentConfigIcon(JSON.stringify({ extensions: { danil: { version: 1, icon: "cloud" } } })), "cloud");
  assert.equal(agentConfigIcon(JSON.stringify({ extensions: { danil: { icon: " heart " } } })), "heart");
  for (const text of [JSON.stringify({ danil: { icon: "cloud" } }), JSON.stringify({ extensions: { danil: { icon: 3 } } }), JSON.stringify({ extensions: {} }), "{", "", null])
    assert.equal(agentConfigIcon(text), null, String(text));
});

test("one rule for every surface: the engine's icon, else the account's agent.json, never for a repo or project agent", () => {
  assert.equal(declaredIcon("comet", "cloud", "workspace"), "comet", "the engine wins when it sends one");
  assert.equal(declaredIcon(null, "cloud", "workspace"), "cloud", "without it, the account's agent.json");
  assert.equal(declaredIcon(undefined, "cloud", null), "cloud", "an agent only the account knows (no machine)");
  assert.equal(declaredIcon(null, "cloud", "repo"), null, "a repo agent with the same name does not take the workspace one's icon");
  assert.equal(declaredIcon(null, "cloud", "project"), null);
  assert.equal(declaredIcon("", null, "workspace"), null);
});

test("every face is a shape: mosaic, silhouette and features use only tokens, hex colors and the animated classes", () => {
  for (const id of AGENT_FACES) {
    const shape = AGENT_FACE_SHAPES[id];
    assert.equal(shape.mosaic.colors.length, shape.mosaic.cols * shape.mosaic.cols * 6, `${id}: one color per cell`);
    assert.match(shape.mosaic.colors, /^[0-9a-f]+$/);
    assert.equal(agentMosaicCells(shape.mosaic).length, 1296);
    assert.match(shape.body.d, /^M/);
    const classes = new Set<string>();
    walk(shape.art.features, (node) => {
      assert.ok(["g", "path", "ellipse", "circle"].includes(node.tag), `${id}: ${node.tag}`);
      for (const key of ["fill", "stroke"]) {
        const value = node.attrs[key];
        if (typeof value === "string") assert.match(value, /^(none|#[0-9a-f]{3,6}|var\(--agent-(ink|light|gear)\))$/, `${id}: ${key}=${value}`);
      }
      for (const value of Object.values(node.attrs)) assert.doesNotMatch(String(value), /url\(|href|<|javascript:/i, `${id}: no references or markup`);
      if (typeof node.attrs.class === "string") classes.add(node.attrs.class);
    });
    assert.ok(classes.has("astro-ojos") && classes.has("astro-ojos-cerrados"), `${id}: open and closed eyes`);
    assert.equal(!!shape.art.origins.boca, classes.has("agente-boca"), `${id}: mouth origin`);
    assert.equal(!!shape.art.origins.accesorio, classes.has("agente-accesorio"), `${id}: accessory origin`);
  }
  assert.ok(JSON.stringify(AGENT_FACE_SHAPES.bubble.art.features).includes("var(--agent-gear)"), "the headset follows the theme");
});

test("time-driven motion (/m) mirrors the CSS states", () => {
  const origins = AGENT_FACE_SHAPES.cloud.art.origins;
  assert.equal(agentFaceMotion("astro-ojos", "asleep", 0, origins), null);
  assert.deepEqual(agentFaceMotion("astro-ojos-cerrados", "asleep", 0, origins), {});
  assert.equal(agentFaceMotion("astro-ojos-cerrados", "awake", 0, origins), null);
  assert.match(agentFaceMotion("agente-boca", "asleep", 0, origins)?.transform ?? "", /scale\(0\.7 0\.6\)/);
  assert.deepEqual(agentFaceMotion("agente-boca", "awake", 0, origins), {});
  assert.match(agentFaceMotion("agente-accesorio", "working", 500, origins)?.transform ?? "", /^rotate\(0 395 339\)$/);
  assert.deepEqual(agentFaceMotion("agente-accesorio", "awake", 500, origins), {});
  assert.match(agentFaceMotion("astro-ojos", "working", 5800, origins)?.transform ?? "", /scale\(1 0\.08\)/);
});

