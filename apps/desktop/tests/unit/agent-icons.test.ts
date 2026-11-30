import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ASTRO_BODIES, type AstroNode } from "../../../../packages/ui/src/astro.ts";
import { AGENT_FACES, agentFaceInk, agentFaceMotion, agentMosaicCells, ensureAgentMosaic } from "../../../../packages/ui/src/agentFaces.ts";
import { AGENT_FACE_SHAPES } from "../../../../packages/ui/src/agentFacesData.ts";
import { AGENT_ICONS, AGENT_ICONS_VERSION, agentIcon, agentIconId, isAgentFace } from "../../../../packages/ui/src/agentIcons.ts";
import { agentConfigIcon, declaredIcon } from "../../../../packages/features/settings/src/model/agent-packages.ts";

const REPO = new URL("../../../../", import.meta.url);
const CSS = readFileSync(new URL("packages/ui/src/styles/global.css", REPO), "utf8");

function walk(node: AstroNode, visit: (node: AstroNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

const ROLE = /ventas|direcci[oó]n|dise[nñ]o|finanzas|\brh\b|business|character/i;

test("one library: the planets and the faces at the same level, every id once, named by their look", () => {
  assert.deepEqual(AGENT_ICONS, [...ASTRO_BODIES, ...AGENT_FACES]);
  assert.equal(new Set(AGENT_ICONS).size, AGENT_ICONS.length);
  for (const id of AGENT_ICONS) {
    assert.equal(agentIconId(id), id, id);
    assert.match(id, /^[a-z]+$/, `${id}: one lowercase word, like the planets`);
    assert.doesNotMatch(id, ROLE, `${id}: no business role or package in an icon id`);
  }
  for (const id of AGENT_FACES) assert.ok(isAgentFace(id), id);
  for (const id of ASTRO_BODIES) assert.ok(!isAgentFace(id), id);
});

test("no library label names a business role, in any language", () => {
  for (const lang of ["es", "en"]) {
    const catalog = JSON.parse(readFileSync(new URL(`apps/desktop/src/locales/${lang}/projects.json`, REPO), "utf8")) as Record<string, string>;
    for (const id of AGENT_ICONS) {
      const label = catalog[`projects.agents.icon.${id}`];
      assert.ok(label, `${lang}: label for ${id}`);
      assert.doesNotMatch(label, ROLE, `${lang} ${id}: ${label}`);
    }
    for (const key of Object.keys(catalog)) if (key.startsWith("projects.agents.icon.")) assert.ok((AGENT_ICONS as readonly string[]).includes(key.slice(21)), `${lang}: stale label ${key}`);
  }
});

test("only ids of the library: no aliases by role and no old stored forms", () => {
  for (const value of ["ventas", "direccion", "diseno", "finanzas", "rh", "business-bubble", "character-bubble", "business-ventas", "character-ventas", "Bubble", " bubble", "", null, undefined])
    assert.equal(agentIconId(value), null, String(value));
});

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

test("the id list outside the front is generated from the registry and up to date", () => {
  const out = execFileSync(process.execPath, ["--experimental-strip-types", "scripts/agent-icons-manifest.ts", "--check"], { cwd: new URL("packages/ui/", REPO), encoding: "utf8" });
  assert.match(out, /al día/);
  const manifest = JSON.parse(readFileSync(new URL("packages/ui/agent-icons.json", REPO), "utf8"));
  assert.equal(manifest.version, AGENT_ICONS_VERSION);
  assert.deepEqual(manifest.icons.map((icon: { id: string }) => icon.id), [...AGENT_ICONS]);
});

test("one reader and one writer: no per-package or per-name icon logic, no second store, one avatar component", () => {
  const grep = (...args: string[]) => {
    try {
      return execFileSync("git", ["grep", "--untracked", "-n", "-E", ...args, "--", "packages", "apps/desktop/src", "apps/mobile/src", ":!*.md"], { cwd: REPO, encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  };
  // Los componentes de antes no vuelven: ni el avatar por astro ni el ícono «de Business».
  assert.equal(grep("\\b(AstroAvatar|AgentIcon|BodyPicker|agentLook|agentFace\\(|AGENT_FACE_BODIES)\\b"), "");
  // Ni imagen propia ni el cuerpo del perfil como fuente: el ícono se escribe solo con `set_agent_icon`.
  assert.equal(grep("set_agent_avatar|copy_avatar|setAgentAvatar|profile\\(\\)\\.avatar|\\.body\\b.*agentIcon"), "");
  assert.equal(grep("(invokeNative|callEngine)[^(]*\\(\"set_agent_icon\"").split("\n").length, 1, "one writer");
  assert.equal(grep("invokeNative[^(]*\\(\"set_agent_icon\""), "", "the writer goes through the fleet router, not the raw Tauri invoke");
  // Cada `<AgentAvatar … />` (aunque ocupe varias líneas) recibe solo nombre, estado, tamaño, clase e `icon`.
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "packages", "apps/desktop/src", "apps/mobile/src"], { cwd: REPO, encoding: "utf8" })
    .split("\n").filter((file) => /\.tsx$/.test(file));
  let tags = 0;
  for (const file of files) {
    const source = readFileSync(new URL(file, REPO), "utf8");
    for (const match of source.matchAll(/<(?:props\.piezas\.)?AgentAvatar\b([\s\S]*?)\/>/g)) {
      tags++;
      const props = [...match[1].matchAll(/(?:^|\s)([a-zA-Z]+)=/g)].map((m) => m[1]);
      for (const prop of props) assert.ok(["name", "status", "size", "class", "icon", "host", "folder", "working"].includes(prop), `${file}: AgentAvatar ${prop}=`);
    }
  }
  assert.ok(tags >= 20, `every surface uses AgentAvatar (${tags} uses)`);
  // Ninguna regla de ícono compara con un paquete o un nombre de agente.
  for (const file of ["packages/ui/src/agentIcons.ts", "packages/features/projects/src/screens/AgentAvatar.tsx", "apps/mobile/src/ui/AgentAvatar.tsx", "packages/features/projects/src/components/IconPicker.tsx"])
    assert.doesNotMatch(readFileSync(new URL(file, REPO), "utf8"), /["'`](business|ventas|direccion|diseno|finanzas|rh)["'`/-]/, file);
  // Solo los dos avatares (ventana y /m) cargan los trazos de las caras.
  const painters = grep("(from |import\\()[\"'][^\"']*agentFacesData").split("\n").map((line) => line.split(":")[0]);
  assert.deepEqual([...new Set(painters)].sort(), [
    "apps/mobile/src/ui/AgentAvatar.tsx",
    "packages/design/src/agentFacesData.ts",
    "packages/features/projects/src/screens/AgentAvatar.tsx",
  ]);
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

test("the feature tones match --agent-* in global.css, light and dark", () => {
  const root = CSS.slice(CSS.indexOf(":root {"), CSS.indexOf("}", CSS.indexOf("--agent-gear")));
  const dark = CSS.slice(CSS.indexOf('[data-theme="dark"] {'));
  for (const [key, value] of Object.entries(agentFaceInk(false))) assert.ok(root.includes(`--agent-${key}: ${value};`), `light --agent-${key}`);
  assert.ok(dark.slice(0, dark.indexOf("\n}")).includes(`--agent-gear: ${agentFaceInk(true).gear};`), "dark --agent-gear");
  assert.equal(agentFaceInk(true).gear, "#050505");
  assert.equal(agentFaceInk(false).gear, "#050505");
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

test("without a document the mosaic is not shared and the caller paints it inline", () => {
  assert.equal(ensureAgentMosaic("bubble", AGENT_FACE_SHAPES.bubble.mosaic), false);
});
