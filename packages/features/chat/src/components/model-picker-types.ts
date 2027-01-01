import { danilServiceOf } from "../../../../ui/src/lib/tasks/index.ts";
import { t } from "../../../../ui/src/lib/i18n";
import type { ModoDePermiso } from "../../../../ui/src/lib/model";
import { agruparModelos, type GrupoDeModelos, type OpcionDeModelo, type ProveedorSinModelos } from "../../../../ui/src/lib/models";
import type { CreateFreeRouterConsent } from "../../../../ui/src/lib/freeRouterConsent.ts";

/** Solo los dos ids de `danilServiceOf` se presentan como servicios de Danil; otros gratuitos siguen en la lista. */
const esServicio = (opcion: OpcionDeModelo | undefined) => !!opcion && danilServiceOf(opcion.model.id) !== null;
function nombreDeServicio(id: string | undefined) {
  const servicio = danilServiceOf(id);
  if (servicio === "credits") return t("chat.services.label");
  if (servicio === "router") return t("surfaces.label.free");
  return null;
}
const gruposDeModelos = (
  models: OpcionDeModelo[],
  query: string,
  unavailableProviders: readonly ProveedorSinModelos[] = [],
): GrupoDeModelos[] => {
  const grupos = agruparModelos(models.filter((opcion) => !esServicio(opcion)), query);
  if (query.trim().length === 0 && unavailableProviders.length > 0) {
    for (const p of unavailableProviders) {
      if (!grupos.some((g) => g.id === p.id)) {
        grupos.push({ ...p, models: [], unavailable: true });
      }
    }
  }
  return grupos;
};

type SelectorDeModeloProps = {
  createFreeRouterConsent: CreateFreeRouterConsent;
  invokeOptions?: { headers: Record<string, string> };
  models: OpcionDeModelo[];
  unavailableProviders?: readonly ProveedorSinModelos[];
  superficie: string;
  model: string;
  missingModelLabel?: string;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (model: OpcionDeModelo) => void;
  /** El agente de la tarea: los demás se ven, y el candado dice por qué no se eligen. */
  lockedAgent?: string;
  lockedReason?: string | null;
  /** La píldora de la caja del chat; sin ella, el disparador fantasma. */
  pildora?: boolean;
  /** Punto ámbar en la píldora cuando la superficie del modelo actual necesita atención (p. ej. cuenta sin conectar). */
  alerta?: boolean;
  /** El agente que responde, para pintar su marca en el disparador. */
  marca?: string;
  /** Los niveles del modelo elegido. Sin `onEffort` no se ofrecen. */
  efforts?: readonly string[];
  defaultEffort?: string | null;
  effort?: string;
  onEffort?: (id: string) => void;
  /** Modos de permiso disponibles para el turno (viven dentro del panel de modelos). */
  modo?: string;
  modos?: ModoDePermiso[];
  modoLimite?: { source: string; mode: string } | null;
  modoDisabled?: boolean;
  onModo?: (id: string) => void;
  /** Hay un turno corriendo en un agente sin cambio en caliente: esfuerzo y permisos aplican en el siguiente turno. */
  appliesNextTurn?: boolean;
};

/** Los niveles que el catálogo sabe nombrar; otro sale como lo llama el agente. */
const NIVELES_CON_NOMBRE = ["minimal", "low", "medium", "high", "xhigh", "max"];

function nombreDeNivel(id: string | null | undefined): string {
  if (!id) return t("chat.effort.agent_decides");
  return NIVELES_CON_NOMBRE.includes(id) ? t(`chat.effort.level.${id}`) : id;
}

const modeLimitKey = (source: string) =>
  source === "launcher" ? "chat.mode.limit.launcher"
    : source === "handler_read_only" ? "chat.mode.limit.handler_read_only"
    : "chat.mode.limit.agent_cli";

const DISPARADOR =
  "flex min-w-0 items-center text-xs text-neutral-500 outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong disabled:cursor-not-allowed disabled:opacity-60";

export { esServicio, nombreDeServicio, gruposDeModelos, nombreDeNivel, modeLimitKey, DISPARADOR };
export type { SelectorDeModeloProps };
