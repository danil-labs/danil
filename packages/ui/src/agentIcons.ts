import { ASTRO_BODIES, astroBody, type AstroBody } from "./astro.ts";
import { AGENT_FACES, type AgentFaceId } from "./agentFaces.ts";

/**
 * La librería única de íconos de agente: los astros de `astro.ts` y las caras
 * de `agentFaces.ts`, al mismo nivel y con ids estables de la misma lista,
 * nombrados por su aspecto (nunca por una función ni por un paquete). Ningún
 * agente trae otro: no hay íconos propios ni imágenes subidas. Es la única
 * lista: el motor solo valida que `extensions.danil.icon` sea un slug, y quien
 * necesite los ids fuera del front lee `packages/ui/agent-icons.json`.
 */
export const AGENT_ICONS = [...ASTRO_BODIES, ...AGENT_FACES] as const;

/**
 * La versión de la librería: sube cuando se agrega un ícono. Los ids nunca se
 * renombran ni se reutilizan (los guardan las declaraciones de los agentes).
 * Viaja en `packages/ui/agent-icons.json`, que se genera desde aquí.
 */
export const AGENT_ICONS_VERSION = 1;
export type AgentIconId = AstroBody | AgentFaceId;

export function isAgentFace(id: AgentIconId): id is AgentFaceId {
  return (AGENT_FACES as readonly string[]).includes(id);
}

/** Un id de la librería, o `null` si el valor no es uno. */
export function agentIconId(value: string | null | undefined): AgentIconId | null {
  return value && (AGENT_ICONS as readonly string[]).includes(value) ? (value as AgentIconId) : null;
}

/**
 * Lo que pinta el avatar de un agente; la única regla para la ventana, Desk y
 * `/m`. El ícono es el que declara el agente (`.agents/agents/<nombre>/agent.json`
 * → `extensions.danil.icon`), que el motor devuelve como `icon`. Sin él, o con un id que la
 * librería no tiene, el respaldo de siempre: un astro por su nombre. Nunca se
 * decide por paquete ni por nombre de agente.
 */
export function agentIcon(name: string, icon: string | null | undefined): AgentIconId {
  return agentIconId(icon) ?? astroBody(name);
}
