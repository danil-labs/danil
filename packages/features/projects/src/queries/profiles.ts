import { invokeNative } from "../../../../host/src/native.ts";
import { createSignal, onCleanup } from "solid-js";
import type { AgentProfile, HandlerDefinition } from "../../../../ui/src/lib/model";
import { machines } from "../model/ports";

type Entry = {
  profiles: () => Record<string, AgentProfile>;
  setProfiles: (p: Record<string, AgentProfile>) => void;
  refs: number;
};
const cache = new Map<string, Entry>();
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

async function reload(project: string) {
  const entry = cache.get(project);
  if (!entry) return;
  try {
    entry.setProfiles(
      await invokeNative<Record<string, AgentProfile>>("list_agent_profiles", { project }),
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
    for (const project of cache.keys()) void reload(project);
  });
}

/**
 * La apariencia de los encargados de un proyecto. Cuatro vistas miran la misma
 * y comparten una sola lectura: sin el recuento de referencias, cerrar una
 * dejaría a las otras sin recarga.
 */
export function watchProfiles(project: string) {
  ensureListener();
  let entry = cache.get(project);
  if (!entry) {
    const [profiles, setProfiles] = createSignal<Record<string, AgentProfile>>({});
    entry = { profiles, setProfiles, refs: 0 };
    cache.set(project, entry);
    void reload(project);
  }
  entry.refs++;
  const held = entry;
  onCleanup(() => {
    held.refs--;
    if (held.refs <= 0) cache.delete(project);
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

export function setAgentModel(args: {
  project: string;
  name: string;
  provider: string | null;
  model: string | null;
  effort: string | null;
}): Promise<AgentProfile> {
  return invokeNative<AgentProfile>("set_agent_model", args);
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
}): Promise<AgentProfile> {
  return invokeNative<AgentProfile>("save_agent_profile", { ...args, body: null });
}

export function saveAgentDeclaration(args: {
  project: string;
  name: string;
  description: string;
  instructions: string;
}): Promise<HandlerDefinition> {
  return invokeNative<HandlerDefinition>("save_agent_declaration", args);
}

export function deleteAgentProfile(args: {
  project: string;
  name: string;
}): Promise<unknown> {
  return invokeNative("delete_agent", args);
}

export function setAgentHidden(args: {
  project: string;
  name: string;
  hidden: boolean;
}): Promise<AgentProfile> {
  return invokeNative<AgentProfile>("set_agent_hidden", args);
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

export function setAgentIcon(args: { project: string; name: string; icon: string }, machine?: string | null): Promise<HandlerDefinition> {
  return invokeNative<HandlerDefinition>("set_agent_icon", args, machine ? { headers: { "x-terminus-machine": machine } } : undefined);
}

export function setAgentBackground(args: {
  project: string;
  name: string;
  source: string | null;
}): Promise<AgentProfile> {
  return invokeNative<AgentProfile>("set_agent_background", args);
}

export function openAgentExternalFolder(target: string): Promise<unknown> {
  return invokeNative("open_external", { target });
}
