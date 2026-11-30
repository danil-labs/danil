import { invokeNative } from "../../../../host/src/native.ts";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { createSignal, onCleanup } from "solid-js";
import type { AgentProfile, HandlerDefinition } from "../../../../ui/src/lib/model";
import { machines } from "../model/ports.ts";

type Entry = {
  project: string;
  /** La máquina del agente; `null` es la de la ventana (sin cabecera, como las demás llamadas de su perfil). */
  machine: string | null;
  profiles: () => Record<string, AgentProfile>;
  setProfiles: (p: Record<string, AgentProfile>) => void;
  refs: number;
};
/**
 * Una lectura por proyecto y máquina: la misma carpeta en dos máquinas son dos agentes. Las separa un NUL,
 * como la clave de los paquetes (`agent-packages-store`): `@` y `\n` pueden ir en el id de una carpeta, el
 * NUL no (es una ruta).
 */
const cache = new Map<string, Entry>();
const keyOf = (project: string, machine: string | null) => (machine ? `${project}\u0000${machine}` : project);
let listening = false;

/** El perfil de quien todavía no eligió nada: sin `icon`, el avatar pinta el respaldo. */
export const DEFAULT_PROFILE: AgentProfile = {
  display_name: null,
  background: null,
  veil: 0.82,
  provider: null,
  model: null,
  effort: null,
  hidden: false,
};

async function reload(key: string) {
  const entry = cache.get(key);
  if (!entry) return;
  try {
    // Por el router de la flota (`callEngine`): en Desk el proxy de Rust solo acepta `local`, y el router
    // manda la lectura a la máquina del agente o, si es esta, sin cabecera.
    entry.setProfiles(
      await callEngine<Record<string, AgentProfile>>(
        "list_agent_profiles",
        { project: entry.project },
        entry.machine ? { headers: { "x-terminus-machine": entry.machine } } : undefined,
      ),
    );
  } catch {
    // Una lectura fallida deja el último perfil conocido: mejor una cara vieja
    // que devolver la del hash mientras se guardaba otra.
  }
}

function ensureListener() {
  if (listening) return;
  listening = true;
  window.addEventListener("harness:profiles", () => {
    for (const key of cache.keys()) void reload(key);
  });
}

/**
 * La apariencia de los encargados de un proyecto en una máquina. Cuatro vistas
 * miran la misma y comparten una sola lectura: sin el recuento de referencias,
 * cerrar una dejaría a las otras sin recarga. `machine` es la del agente (la de
 * su tarea o la del borrador): sin ella, la lectura va a la de la ventana y un
 * ícono guardado en otra máquina no se repinta.
 */
export function watchProfiles(project: string, machine: string | null = null) {
  ensureListener();
  const key = keyOf(project, machine);
  let entry = cache.get(key);
  if (!entry) {
    const [profiles, setProfiles] = createSignal<Record<string, AgentProfile>>({});
    entry = { project, machine, profiles, setProfiles, refs: 0 };
    cache.set(key, entry);
    void reload(key);
  }
  entry.refs++;
  const held = entry;
  onCleanup(() => {
    held.refs--;
    if (held.refs <= 0) cache.delete(key);
  });
  return entry.profiles;
}

/** Cómo se nombra a un encargado en la interfaz; la clave sigue siendo `name`. */
export const displayName = (name: string, profile?: AgentProfile) =>
  profile?.display_name?.trim() || name;

/** Que todas las vistas relean la apariencia que se acaba de guardar. */
export function notifyProfiles() {
  window.dispatchEvent(new CustomEvent("harness:profiles"));
}

/**
 * Las escrituras del perfil y la declaración de un agente van a su máquina (la de la vista que las pide)
 * por el router de la flota, como su lectura (`watchProfiles`): en Desk, el `invoke` crudo iría a esta
 * computadora y el proxy de Rust solo acepta `local`. Sin máquina, la de la ventana.
 */
const onMachine = (machine: string | null | undefined) => (machine ? { headers: { "x-terminus-machine": machine } } : undefined);

export function setAgentModel(args: {
  project: string;
  name: string;
  provider: string | null;
  model: string | null;
  effort: string | null;
}, machine?: string | null): Promise<AgentProfile> {
  return callEngine<AgentProfile>("set_agent_model", args, onMachine(machine));
}

/**
 * Nombre visible y velo. El motor todavía pide `body` (la cara de antes, en `profile.json`): va
 * siempre en `null` porque el ícono vive solo en la declaración (`set_agent_icon`). Cuando el
 * motor deje de aceptarlo, sale de aquí.
 */
export function saveAgentProfile(args: {
  project: string;
  name: string;
  displayName: string | null;
  veil: number;
}, machine?: string | null): Promise<AgentProfile> {
  return callEngine<AgentProfile>("save_agent_profile", { ...args, body: null }, onMachine(machine));
}

export function saveAgentDeclaration(args: {
  project: string;
  name: string;
  description: string;
  instructions: string;
}, machine?: string | null): Promise<HandlerDefinition> {
  return callEngine<HandlerDefinition>("save_agent_declaration", args, onMachine(machine));
}

export function deleteAgentProfile(args: {
  project: string;
  name: string;
}, machine?: string | null): Promise<unknown> {
  return callEngine("delete_agent", args, onMachine(machine));
}

export function setAgentHidden(args: {
  project: string;
  name: string;
  hidden: boolean;
}, machine?: string | null): Promise<AgentProfile> {
  return callEngine<AgentProfile>("set_agent_hidden", args, onMachine(machine));
}

/**
 * El motor escribe el ícono en la declaración del agente (`.agents/agents/<nombre>/agent.json`
 * → `extensions.danil.icon`); es la única fuente. Lo hace `set_agent_icon` y lo anuncia
 * `agent_icon_v1`. Un motor que no lo anuncia deja el selector apagado; cuando se actualiza,
 * funciona sin otra versión (regla 10).
 */
export const AGENT_ICON_FEATURE = "agent_icon_v1";

/**
 * La máquina del agente: la que se nombra (la de su tarea o la del borrador) o, sin ella, la
 * de la ventana, que es adonde van las demás llamadas de su perfil.
 */
function agentMachine(machine: string | null | undefined) {
  const list = machines();
  return machine ? list.find((m) => m.id === machine) : (list.find((m) => m.local) ?? list.find((m) => m.active));
}

/** Si la máquina del agente sabe escribir su ícono. */
export function agentIconWritable(machine?: string | null): boolean {
  return agentMachine(machine)?.features?.includes(AGENT_ICON_FEATURE) === true;
}

/**
 * Por el router de la flota (`callEngine`), no por el `invoke` crudo: en Desk el proxy de Rust solo
 * acepta `x-terminus-machine: local`, y el router manda la llamada a la máquina del agente o, si es esta,
 * sin cabecera.
 */
export function setAgentIcon(args: { project: string; name: string; icon: string }, machine?: string | null): Promise<HandlerDefinition> {
  return callEngine<HandlerDefinition>("set_agent_icon", args, onMachine(machine));
}

/**
 * Si el agente corre en esta computadora (su máquina es la local o, sin máquina, la de la ventana lo es).
 * En la web ninguna lo es.
 */
export function agentOnThisComputer(machine?: string | null): boolean {
  return agentMachine(machine)?.local === true;
}

/**
 * La imagen elegida es una ruta de esta computadora: se copia aquí, por el `invoke` crudo. A otra máquina
 * la ruta no le dice nada, así que la vista solo la ofrece si el agente corre aquí (`agentOnThisComputer`).
 */
export function setAgentBackground(args: {
  project: string;
  name: string;
  source: string;
}): Promise<AgentProfile> {
  return invokeNative<AgentProfile>("set_agent_background", args);
}

/** Quitar el fondo no lleva ruta: va a la máquina del agente por el router de la flota, como el resto de su perfil. */
export function clearAgentBackground(args: {
  project: string;
  name: string;
}, machine?: string | null): Promise<AgentProfile> {
  return callEngine<AgentProfile>("set_agent_background", { ...args, source: null }, onMachine(machine));
}

export function openAgentExternalFolder(target: string): Promise<unknown> {
  return invokeNative("open_external", { target });
}
