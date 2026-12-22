import { modelPresentation, providerMark } from "./tasks/model-presentation.ts";
export { modelPresentation, providerMark };
import { canonicalAgentId, isFreeRouterAgent, OPENCODE } from "./tasks/agents.ts";
import { isDanilCreditsModel, isDanilCreditsSurface } from "./tasks/danil-services.ts";
import { t } from "./i18n.ts";
import type { AgentModels, ModelOption } from "./model";
import { esDe, marcaDeSuperficie, type Superficie } from "./surfaces.ts";

export type CatalogosDeModelos = Record<string, AgentModels | null>;

export type OpcionDeModelo = {
  /** Distingue el mismo id cuando lo ofrecen superficies distintas. */
  key: string;
  superficie: string;
  agent: string;
  usable: boolean;
  proveedor: { id: string; label: string; logo: string };
  model: ModelOption;
  /** `true` si la lista es la última copia guardada en disco sin confirmar en vivo. */
  stale?: boolean;
};

export type GrupoDeModelos = {
  id: string;
  label: string;
  logo: string;
  models: OpcionDeModelo[];
  stale?: boolean;
  unavailable?: boolean;
};

export type ProveedorSinModelos = {
  id: string;
  label: string;
  logo: string;
};

/**
 * Una favorita identifica la superficie y el id literal que recibe el CLI.
 * Solo el id no basta: dos proveedores pueden publicar el mismo modelo y
 * marcar uno no debe marcar el otro.
 */
export function esFavorito(key: string, favoritos: readonly string[]) {
  return favoritos.includes(key);
}

/** Mantiene el orden del catálogo; la favorita no crea una segunda copia. */
export function favoritosDeModelos(
  models: OpcionDeModelo[],
  favoritos: readonly string[],
) {
  return models.filter((opcion) => esFavorito(opcion.key, favoritos));
}

/** El proveedor que sirve el modelo puede ser distinto de quien lo fabricó. */
function proveedorDe(
  superficie: Superficie,
  model: ModelOption,
) {
  // El grupo del selector es uno solo para todo el Free Router, sea cual sea su motor.
  if (isFreeRouterAgent(superficie.provider) || superficie.catalogo === "gratuitos") {
    return { id: "opencode-free", label: t("surfaces.label.free"), logo: marcaDeSuperficie(superficie) };
  }
  if (isDanilCreditsSurface(superficie.id) || (canonicalAgentId(superficie.provider) === OPENCODE && isDanilCreditsModel(model.id))) {
    return { id: "danil-credits", label: t("chat.credits.label"), logo: "danil" };
  }
  // Una máquina con un motor anterior todavía publica `opencode-zen`.
  if (canonicalAgentId(superficie.provider) === OPENCODE) {
    if (model.id.startsWith("opencode-go/")) {
      return { id: "opencode-go", label: "OpenCode Go", logo: "opencode" };
    }
    return { id: OPENCODE, label: "OpenCode", logo: "opencode" };
  }
  return {
    id: superficie.id,
    label: superficie.label,
    logo: superficie.provider,
  };
}

/**
 * Junta los catálogos de todos los agentes en opciones que conservan quién las
 * ejecuta. El modelo solo no alcanza: dos agentes pueden publicar el mismo id.
 */
export function opcionesDeModelos(
  superficies: Superficie[],
  catalogos: CatalogosDeModelos,
): OpcionDeModelo[] {
  return superficies
    .flatMap((superficie) => {
      const catalogo = catalogos[superficie.provider];
      const stale = catalogo?.fallback === true;
      return (catalogo?.models ?? [])
        .filter((model) => esDe(superficie, model))
        .map((model) => ({
          key: `${superficie.id}\u0000${model.id}`,
          superficie: superficie.id,
          agent: superficie.provider,
          usable: superficie.usable,
          proveedor: proveedorDe(superficie, model),
          model,
          ...(stale ? { stale: true } : {}),
        }));
    });
}

/**
 * Proveedores conectados cuyo catálogo falló sin copia previa en disco
 * (`fallback: true` y 0 modelos), para mostrar un aviso claro en lugar de
 * desaparecerlos en silencio.
 */
export function proveedoresSinModelos(
  superficies: Superficie[],
  catalogos: CatalogosDeModelos,
): ProveedorSinModelos[] {
  const vistos = new Set<string>();
  const salida: ProveedorSinModelos[] = [];
  for (const superficie of superficies) {
    if (!superficie.usable) continue;
    if (isFreeRouterAgent(superficie.provider) || superficie.catalogo === "gratuitos" || isDanilCreditsSurface(superficie.id)) continue;
    const catalogo = catalogos[superficie.provider];
    if (!catalogo || !catalogo.fallback) continue;
    const propios = catalogo.models.filter((m) => esDe(superficie, m) && !isDanilCreditsModel(m.id));
    if (propios.length > 0) continue;
    const id = canonicalAgentId(superficie.provider) === OPENCODE ? OPENCODE : superficie.id;
    if (vistos.has(id)) continue;
    vistos.add(id);
    salida.push({
      id,
      label: id === OPENCODE ? "OpenCode" : superficie.label,
      logo: superficie.provider,
    });
  }
  return salida;
}

/**
 * **Bajar de caja aquí NO sigue la lengua de la app, y esa es la decisión.**
 *
 * Lo que se normaliza son nombres de modelo —`GPT-5`, `Claude Opus`—, que son
 * identificadores de producto y no prosa. El argumento del turco, que es real,
 * apunta justo al revés de como se lee: con `"tr"`, `"I".toLocaleLowerCase()`
 * da `ı`, así que buscar `GPT-5 Instruct` **dejaría de encontrarlo** en cuanto
 * alguien pusiera la interfaz en turco — y sin error, que es lo peor.
 *
 * Clavarlo en `"es"` tiene el mismo defecto por otro camino: es el locale de una
 * lengua concreta haciendo de invariante. `toLowerCase()` sin
 * locale es la operación invariante de Unicode, que es exactamente lo que pide
 * comparar identificadores.
 */
function normalizarBusqueda(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Busca también sin separadores: `gpt5` encuentra `GPT-5`. */
function coincideModelo(query: string, values: string[]) {
  const buscado = normalizarBusqueda(query);
  if (!buscado) return true;
  const compacto = buscado.replaceAll(" ", "");
  return values.some((value) => {
    const normal = normalizarBusqueda(value);
    return normal.includes(buscado) || normal.replaceAll(" ", "").includes(compacto);
  });
}

/** Filtra primero y conserva después la sección de cada resultado. */
export function agruparModelos(
  models: OpcionDeModelo[],
  query: string,
): GrupoDeModelos[] {
  const grupos = new Map<string, GrupoDeModelos>();

  for (const opcion of models) {
    const { model, proveedor } = opcion;
    if (
      !coincideModelo(query, [
        model.label,
        model.id,
        proveedor.label,
        proveedor.id,
        opcion.agent,
      ])
    ) {
      continue;
    }
    // Un solo OpenCode: Go. `surfaceHas` deja fuera los modelos que se cobraban
    // contra el saldo de Zen antes de llegar aquí; el grupo conserva el id de la
    // superficie y el nombre propio.
    const visual =
      proveedor.id === "opencode-go"
        ? { id: OPENCODE, label: "OpenCode", logo: proveedor.logo }
        : proveedor;
    const grupo = grupos.get(visual.id) ?? { ...visual, models: [] };
    if (opcion.stale) grupo.stale = true;
    grupo.models.push(opcion);
    grupos.set(visual.id, grupo);
  }

  return [...grupos.values()];
}

/**
 * La sección que contiene el modelo elegido, para abrir el selector ahí.
 *
 * No sirve el proveedor tal cual: OpenCode y OpenCode Go comparten una sección,
 * y buscarla en la lista agrupada es lo que garantiza que exista. `null` si el
 * modelo guardado ya no está en el catálogo.
 */
export function seccionDeModelo(
  grupos: readonly GrupoDeModelos[],
  key: string | null | undefined,
) {
  if (!key) return null;
  return grupos.find((grupo) => grupo.models.some((opcion) => opcion.key === key))?.id ?? null;
}

/**
 * Las filas del desplegable de esfuerzo. `""` deja decidir al agente; cuando
 * se sabe qué usa, esa fila lleva su nombre y no se repite en la lista.
 * `label: null` es el rótulo genérico de «sin elegir».
 */
export function effortOptions(efforts: readonly string[], fallback: string | null) {
  if (fallback && efforts.includes(fallback)) {
    return efforts.map((e) => ({ value: e === fallback ? "" : e, label: e }));
  }
  return [{ value: "", label: fallback }, ...efforts.map((e) => ({ value: e, label: e }))];
}

/** El valor elegido tal como lo nombra `effortOptions`. */
export function effortValue(effort: string, fallback: string | null) {
  return fallback && effort === fallback ? "" : effort;
}

/** El nivel con el que queda el turno siguiente tras elegir otro modelo: `""`
 *  deja decidir al agente. */
export function effortAlCambiarDeModelo(
  effort: string,
  nuevo: Pick<ModelOption, "efforts">,
) {
  return nuevo.efforts.includes(effort) ? effort : "";
}

/**
 * Cómo se nombra en la fila de acciones el modelo que contestó, con versión.
 * El id de Claude se nombra como en el selector (`claude-opus-5-5` → «Claude
 * Opus 5.5»; espejo de `models::claude_family`). Los demás, y un alias como
 * `opus`, toman el rótulo del catálogo del agente; sin catálogo, el id.
 */
export function nombreDeModelo(id: string, catalogo?: AgentModels | null): string {
  const limpio = id.split("[")[0];
  const claude = /^claude-([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?$/.exec(limpio);
  if (claude) {
    const [, familia, version] = claude;
    const nombre = `Claude ${familia[0].toUpperCase()}${familia.slice(1)}`;
    return version ? `${nombre} ${version.slice(1).replaceAll("-", ".")}` : nombre;
  }
  return modelPresentation(limpio, catalogo?.models.find((m) => m.id === limpio)?.label).label;
}

/** La marca del modelo observado no cambia la identidad de su ejecutor. */
export function modelBrand(agent: string, id?: string | null, catalog?: AgentModels | null, vendor?: string | null): string {
  if (vendor && providerMark(vendor, id) === "danil") return "danil";
  const matched = id
    ? catalog?.models.find((model) => model.id === id || model.label === id)
    : undefined;
  const danilModel = matched?.gratis === true || Boolean(matched && (isDanilCreditsModel(matched.id) || matched.id.startsWith("danil-")));
  return danilModel ? "danil" : providerMark(agent, id) ?? canonicalAgentId(agent, id);
}
