import { createSignal, createUniqueId, Show, type JSX } from "solid-js";
import { agentFace, agentMosaicCells, agentMosaicId, ensureAgentMosaic, type AgentFaceId, type AgentFaceShape } from "./agentFaces.ts";
import { AstroShape } from "./AstroShape";
import type { HandlerStatus } from "./lib/model";
import { cn } from "./lib/utils";

/**
 * Los trazos se piden al pintar la primera cara, no al arrancar (como las
 * marcas de `marcas.tsx`): ~110 KB que casi ninguna pantalla necesita al
 * entrar. Mientras llegan, el hueco ya mide lo suyo y la fila no se mueve.
 */
let tabla: Record<AgentFaceId, AgentFaceShape> | null = null;
let pedido = false;
const [caras, setCaras] = createSignal<Record<AgentFaceId, AgentFaceShape> | null>(tabla);
const [fallo, setFallo] = createSignal(false);

function pedir() {
  if (tabla || pedido) return;
  pedido = true;
  void import("./agentFacesData.ts").then(
    (m) => {
      tabla = m.AGENT_FACE_SHAPES;
      setCaras(tabla);
      setFallo(false);
    },
    () => {
      // Sin red, o en una pestaña vieja tras un despliegue que borró el trozo: se
      // pinta el respaldo y la siguiente cara que se monte lo vuelve a pedir.
      pedido = false;
      setFallo(true);
    },
  );
}

/**
 * La cara de un agente de paquete (`ventas`, `@ventas`, `business-ventas` o
 * `character-ventas`), en el sistema de diseño como los planetas: forma en
 * línea, tema por tokens (`--agent-*`) y estado por `data-astro-status`, que
 * `global.css` anima con las mismas reglas de los astros (parpadeo, ojos
 * cerrados al dormir, accesorio al trabajar). Quién lleva cara lo decide
 * `agentFace`. Un agente sin cara, o una cara cuyos trazos no cargaron, pinta
 * `fallback` (el planeta o el avatar de hoy).
 */
export function AgentIcon(props: {
  /** Nombre o id del agente. */
  agent: string;
  /** El cuerpo de su perfil; gana al nombre. */
  body?: string | null;
  /** El paquete del agente (`.agents/paquetes.json`): sin cuerpo, solo así cuenta el nombre. */
  pkg?: string | null;
  size?: number;
  status?: HandlerStatus;
  class?: string;
  fallback?: JSX.Element;
}) {
  const face = () => agentFace(props.agent, props.body, { pkg: props.pkg });
  const size = () => props.size ?? 34;
  const ids = { clip: `agente-silueta-${createUniqueId()}`, blur: `agente-difuminado-${createUniqueId()}` };
  return (
    <Show when={face()} fallback={props.fallback}>
      {(cara) => {
        pedir();
        return (
          <Show
            when={caras()?.[cara().id]}
            fallback={
              fallo() && props.fallback
                ? props.fallback
                : <span class={cn("block shrink-0", props.class)} style={{ width: `${size()}px`, height: `${size()}px` }} />
            }
          >
            {(shape) => {
              const art = () => (cara().style === "flat" ? shape().plain : shape().gradient);
              const shared = () => ensureAgentMosaic(cara().id, shape().mosaic);
              return (
                <svg
                  class={cn("block shrink-0 overflow-visible", props.status === "asleep" && "opacity-[0.62]", props.class)}
                  width={size()}
                  height={size()}
                  viewBox="0 0 512 512"
                  aria-hidden="true"
                  data-agent-face={cara().id}
                  data-astro-status={props.status ?? "awake"}
                >
                  <Show
                    when={cara().style === "gradient"}
                    fallback={<path d={shape().body.d} transform={shape().body.transform} fill={shape().flat} />}
                  >
                    <defs>
                      <clipPath id={ids.clip}>
                        <path d={shape().body.d} transform={shape().body.transform} />
                      </clipPath>
                      <filter id={ids.blur} x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
                        <feGaussianBlur stdDeviation="12" />
                      </filter>
                    </defs>
                    <g clip-path={`url(#${ids.clip})`}>
                      <g filter={`url(#${ids.blur})`}>
                        <Show
                          when={shared()}
                          fallback={agentMosaicCells(shape().mosaic).map((cell) => (
                            <rect x={cell.x} y={cell.y} width={cell.size} height={cell.size} fill={cell.fill} />
                          ))}
                        >
                          <use href={`#${agentMosaicId(cara().id)}`} />
                        </Show>
                      </g>
                    </g>
                  </Show>
                  <AstroShape node={art().features} />
                </svg>
              );
            }}
          </Show>
        );
      }}
    </Show>
  );
}
