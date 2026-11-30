import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGENT_FACE_BODIES, AGENT_FACES, agentFace, agentFaceInk, agentFaceMotion, agentMosaicCells, ensureAgentMosaic } from "../../../../packages/ui/src/agentFaces.ts";
import { AGENT_FACE_SHAPES } from "../../../../packages/ui/src/agentFacesData.ts";
import type { AstroNode } from "../../../../packages/ui/src/astro.ts";

const CSS = readFileSync(new URL("../../../../packages/ui/src/styles/global.css", import.meta.url), "utf8");

function walk(node: AstroNode, visit: (node: AstroNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

test("each Business agent is recognized by its profile body, its name, @name or business/name", () => {
  for (const id of AGENT_FACES) {
    assert.deepEqual(agentFace("x", `business-${id}`), { id, style: "gradient" });
    assert.deepEqual(agentFace("x", `character-${id}`), { id, style: "flat" });
    for (const name of [id, `@${id}`, `business/${id}`, `business-${id}`, ` @${id.toUpperCase()} `]) assert.deepEqual(agentFace(name), { id, style: "gradient" }, name);
  }
  assert.deepEqual(AGENT_FACE_BODIES.gradient, AGENT_FACES.map((id) => `business-${id}`));
});

test("an agent without a face keeps the fallback: other names, a chosen planet or an unknown body", () => {
  assert.equal(agentFace("mio"), null);
  assert.equal(agentFace("ventas-2"), null);
  assert.equal(agentFace(""), null);
  assert.equal(agentFace(undefined, undefined), null);
  // Un planeta elegido en el perfil gana al nombre.
  assert.equal(agentFace("ventas", "planet"), null);
  assert.equal(agentFace("ventas", "business-marketing"), null);
  assert.equal(agentFace("ventas", "custom-ventas"), null);
});

test("every face is a shape: mosaic, silhouette and features use only tokens, hex colors and the animated classes", () => {
  for (const id of AGENT_FACES) {
    const shape = AGENT_FACE_SHAPES[id];
    assert.equal(shape.mosaic.colors.length, shape.mosaic.cols * shape.mosaic.cols * 6, `${id}: one color per cell`);
    assert.match(shape.mosaic.colors, /^[0-9a-f]+$/);
    assert.equal(agentMosaicCells(shape.mosaic).length, 1296);
    assert.match(shape.flat, /^#[0-9a-f]{6}$/);
    assert.match(shape.body.d, /^M/);
    for (const art of [shape.gradient, shape.plain]) {
      const classes = new Set<string>();
      walk(art.features, (node) => {
        assert.ok(["g", "path", "ellipse", "circle"].includes(node.tag), `${id}: ${node.tag}`);
        for (const key of ["fill", "stroke"]) {
          const value = node.attrs[key];
          if (typeof value === "string") assert.match(value, /^(none|#[0-9a-f]{3,6}|var\(--agent-(ink|light|gear)\))$/, `${id}: ${key}=${value}`);
        }
        for (const value of Object.values(node.attrs)) assert.doesNotMatch(String(value), /url\(|href|<|javascript:/i, `${id}: no references or markup`);
        if (typeof node.attrs.class === "string") classes.add(node.attrs.class);
      });
      assert.ok(classes.has("astro-ojos") && classes.has("astro-ojos-cerrados"), `${id}: open and closed eyes`);
      assert.equal(!!art.origins.boca, classes.has("agente-boca"), `${id}: mouth origin`);
      assert.equal(!!art.origins.accesorio, classes.has("agente-accesorio"), `${id}: accessory origin`);
    }
  }
  assert.ok(JSON.stringify(AGENT_FACE_SHAPES.ventas.gradient.features).includes("var(--agent-gear)"), "the headset follows the theme");
});

test("the feature tones match --agent-* in global.css, light and dark", () => {
  const root = CSS.slice(CSS.indexOf(":root {"), CSS.indexOf("}", CSS.indexOf("--agent-gear")));
  const dark = CSS.slice(CSS.indexOf('[data-theme="dark"] {'));
  for (const [key, value] of Object.entries(agentFaceInk(false))) assert.ok(root.includes(`--agent-${key}: ${value};`), `light --agent-${key}`);
  assert.ok(dark.slice(0, dark.indexOf("\n}")).includes(`--agent-gear: ${agentFaceInk(true).gear};`), "dark --agent-gear");
  assert.notEqual(agentFaceInk(true).gear, agentFaceInk(false).gear);
});

test("time-driven motion (/m) mirrors the CSS states", () => {
  const origins = AGENT_FACE_SHAPES.direccion.gradient.origins;
  assert.equal(agentFaceMotion("astro-ojos", "asleep", 0, origins), null);
  assert.deepEqual(agentFaceMotion("astro-ojos-cerrados", "asleep", 0, origins), {});
  assert.equal(agentFaceMotion("astro-ojos-cerrados", "awake", 0, origins), null);
  assert.match(agentFaceMotion("agente-boca", "asleep", 0, origins)?.transform ?? "", /scale\(0\.7 0\.6\)/);
  assert.deepEqual(agentFaceMotion("agente-boca", "awake", 0, origins), {});
  assert.match(agentFaceMotion("agente-accesorio", "working", 500, origins)?.transform ?? "", /^rotate\(0 395 339\)$/);
  assert.deepEqual(agentFaceMotion("agente-accesorio", "awake", 500, origins), {});
  assert.match(agentFaceMotion("astro-ojos", "working", 5800, origins)?.transform ?? "", /scale\(1 0\.08\)/);
});

test("without a document the mosaic is not shared and the caller paints it inline", () => {
  assert.equal(ensureAgentMosaic("ventas", AGENT_FACE_SHAPES.ventas.mosaic), false);
});
