/**
 * Escribe `packages/ui/agent-icons.json` desde el registro (`src/agentIcons.ts`):
 * la lista de ids de la librería de íconos de agente para quien no es el front
 * (la CI de `danil-labs/danil-agents` y el comando del motor que escribe
 * `extensions.danil.icon`). No se edita a mano; `--check` falla si el archivo no
 * coincide con el registro.
 *
 *     pnpm -C packages/ui agent-icons:manifest            # escribe
 *     pnpm -C packages/ui agent-icons:manifest -- --check # comprueba
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { AGENT_ICONS, AGENT_ICONS_VERSION, isAgentFace } from "../src/agentIcons.ts";

export const MANIFEST_PATH = new URL("../agent-icons.json", import.meta.url);

export function agentIconsManifest(): string {
  const manifest = {
    $comment: "Generado por `pnpm -C packages/ui agent-icons:manifest` desde packages/ui/src/agentIcons.ts. No se edita a mano.",
    version: AGENT_ICONS_VERSION,
    icons: AGENT_ICONS.map((id) => ({ id, kind: isAgentFace(id) ? "face" : "astro" })),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const expected = agentIconsManifest();
  if (process.argv.includes("--check")) {
    const current = (() => { try { return readFileSync(MANIFEST_PATH, "utf8"); } catch { return ""; } })();
    if (current !== expected) {
      console.error("packages/ui/agent-icons.json no coincide con src/agentIcons.ts: corre `pnpm -C packages/ui agent-icons:manifest`.");
      process.exit(1);
    }
    console.log("agent-icons.json al día.");
  } else {
    writeFileSync(MANIFEST_PATH, expected);
    console.log(`agent-icons.json: ${AGENT_ICONS.length} íconos, versión ${AGENT_ICONS_VERSION}.`);
  }
}
