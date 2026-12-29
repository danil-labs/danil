/**
 * Los ids de agente de OpenCode y sus alias, en un solo sitio para la ventana
 * y el teléfono. Espeja `agents::canonical_agent_id` del motor: datos y
 * motores anteriores siguen mandando `opencode-zen` y `opencode-local`.
 */

export const OPENCODE = "opencode";
export const FREE_ROUTER_PREFIX = "free-router-";
export const FREE_ROUTER_OPENCODE = `${FREE_ROUTER_PREFIX}opencode`;
export const FREE_ROUTER_MODEL_PREFIX = "danil-free/";

/** Ids retirados: la tarea conserva su historia, pero no se puede continuar con ellos. */
export const RETIRED_AGENTS: readonly string[] = ["opencode-local"];

/**
 * Agentes declarados con `Steer::Cola` en `runtime/agents/table.rs` del motor:
 * nunca aceptan inyección a mitad del turno. Los de `Steer::Extension`
 * (`opencode`, `free-router-opencode`) quedan fuera porque sí pueden anunciar
 * `_session/steering` y usan el respaldo dinámico `sinSteer` / `SteerMemory`.
 */
export const QUEUE_ONLY_STEER_AGENTS: readonly string[] = ["antigravity", "zcode"];

/**
 * Si el agente acepta inyectar mensajes en un turno vivo (steering).
 * Prefiere `capabilities.steer` de `list_surfaces` cuando el motor lo declara;
 * sin ese dato cae al espejo estático de `Steer::Cola` en `agents/table.rs`.
 */
export function supportsSteer(
  provider: string | null | undefined,
  surfaces?: readonly { provider: string; capabilities?: { steer?: "native" | "queue" } }[],
): boolean {
  const canonical = canonicalAgentId(provider);
  if (!canonical) return false;
  const declared = surfaces?.find((s) => canonicalAgentId(s.provider) === canonical)?.capabilities?.steer;
  if (declared === "queue") return false;
  if (declared === "native") return true;
  return !QUEUE_ONLY_STEER_AGENTS.includes(canonical);
}

/**
 * Solo Claude Code aplica cambios de permisos y razonamiento en caliente
 * durante un turno vivo (`runtime/chat/control.rs`). Los demás guardan la
 * elección para el siguiente turno.
 */
export function supportsLiveTurnSettings(provider: string | null | undefined): boolean {
  return canonicalAgentId(provider) === "claude";
}

/** Modelo servido por el Free AI Router de Danil (el id concreto sale del catálogo vivo). */
export function isDanilFreeRouterModel(model: string | null | undefined): boolean {
  return typeof model === "string" && model.startsWith(FREE_ROUTER_MODEL_PREFIX) && model.length > FREE_ROUTER_MODEL_PREFIX.length;
}

/** Un modelo que corre por el Free Router (o uno gratuito de OpenCode de antes). */
export function isFreeRouterModel(model: string | null | undefined): boolean {
  if (!model) return false;
  return model.startsWith(FREE_ROUTER_MODEL_PREFIX) || (model.startsWith("opencode/") && model.endsWith("-free"));
}

/** Si la fila es del Free Router: no tiene cuenta y no sale entre las conexiones. */
export function isFreeRouterAgent(id: string | null | undefined): boolean {
  return !!id && id.startsWith(FREE_ROUTER_PREFIX);
}

export function isRetiredAgent(id: string | null | undefined): boolean {
  return !!id && RETIRED_AGENTS.includes(id);
}

/**
 * El id actual de un agente guardado o recibido. `opencode-zen` con un modelo
 * del Free Router pasa a `free-router-opencode`; sin él, a `opencode`. Un id
 * retirado se devuelve tal cual para que la pantalla lo diga no disponible.
 */
export function canonicalAgentId(id: string, model?: string | null): string;
export function canonicalAgentId(id: string | null | undefined, model?: string | null): string | null | undefined;
export function canonicalAgentId(id: string | null | undefined, model?: string | null): string | null | undefined {
  if (id === "opencode-zen") return isFreeRouterModel(model) ? FREE_ROUTER_OPENCODE : OPENCODE;
  if (id === "opencode-local" && isFreeRouterModel(model)) return FREE_ROUTER_OPENCODE;
  return id;
}
