import { Show, createMemo, createSignal, createUniqueId } from "solid-js";
import { ASTRO_SHAPES, agentIcon, agentMosaicCells, agentMosaicId, astroBody, ensureAgentMosaic, isAgentFace, type AgentFaceId, type AgentFaceShape, type AgentIconId, type AstroBody } from "../../../../ui/src/index";
import { AstroShape } from "../../../../ui/src/AstroShape";
import type { HandlerStatus } from "../../../../ui/src/lib/model";
import { cn } from "../../../../ui/src/lib/utils";
import { afterIdle } from "../../../../ui/src/lib/idle";

/** La clase que lleva los dos tonos del astro. Literal para que se encuentre
 * desde `global.css` con `grep`: compuesta con plantilla, no la ve nadie. */
const CLASE: Record<AstroBody, string> = {
  sun: "astro-sun",
  planet: "astro-planet",
  moon: "astro-moon",
  asteroid: "astro-asteroid",
  star: "astro-star",
  hole: "astro-hole",
  ringed: "astro-ringed",
  comet: "astro-comet",
  nebula: "astro-nebula",
  binary: "astro-binary",
  dwarf: "astro-dwarf",
  pulsar: "astro-pulsar",
  catplanet: "astro-catplanet",
  monkeyplanet: "astro-monkeyplanet",
};

/** Escondida o minimizada, la ventana apaga los astros (`global.css`). Perder el
 * foco no la apaga: es cuando se mira avanzar el trabajo desde otra app. */
function markWindowIdle() {
  document.documentElement.toggleAttribute("data-window-idle", document.visibilityState !== "visible");
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", markWindowIdle);
  markWindowIdle();
}

/**
 * Los trazos de las caras se piden al pintar la primera, no al arrancar (como
 * las marcas de `marcas.tsx`): ~80 KB que casi ninguna pantalla necesita al
 * entrar. Mientras llegan, el hueco ya mide lo suyo y la fila no se mueve.
 */
let tabla: Record<AgentFaceId, AgentFaceShape> | null = null;
let pedido = false;
const [caras, setCaras] = createSignal<Record<AgentFaceId, AgentFaceShape> | null>(tabla);
const [fallo, setFallo] = createSignal(false);

function pedirCaras() {
  if (tabla || pedido) return;
  pedido = true;
  // Tras el primer pintado y en reposo (7b.6): las caras del riel no compiten con el arranque.
  void afterIdle().then(() => import("../../../../ui/src/agentFacesData.ts")).then(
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

type Pintura = { size: number; status: HandlerStatus; class?: string };

/** Un astro con sus dos pares de ojos: `global.css` esconde el que no toca;
 * alternarlos con `Show` remonta el nodo y corta el parpadeo a media animación. */
function Astro(props: Pintura & { body: AstroBody }) {
  return (
    <svg
      class={cn("block shrink-0 overflow-visible", CLASE[props.body], props.status === "asleep" && "opacity-[0.62]", props.class)}
      width={props.size}
      height={props.size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      data-astro-status={props.status}
    >
      <AstroShape node={ASTRO_SHAPES[props.body]} />
      <g class="astro-ojos" fill="var(--astro-ojo)">
        <ellipse cx="26" cy="34" rx="2.7" ry="3.5" />
        <ellipse cx="38" cy="34" rx="2.7" ry="3.5" />
      </g>
      <g class="astro-ojos-cerrados" fill="none" stroke="var(--astro-ojo)" stroke-width="2.7" stroke-linecap="round">
        <path d="M21.5 34q4.5 4 9 0" />
        <path d="M33.5 34q4.5 4 9 0" />
      </g>
    </svg>
  );
}

/** Una cara: forma en línea, tema por tokens (`--agent-*`) y estado por
 * `data-astro-status`, que `global.css` anima con las reglas de los astros. */
function Cara(props: Pintura & { id: AgentFaceId; respaldo: AstroBody }) {
  const ids = { clip: `agente-silueta-${createUniqueId()}`, blur: `agente-difuminado-${createUniqueId()}` };
  pedirCaras();
  return (
    <Show
      when={caras()?.[props.id]}
      fallback={
        fallo()
          ? <Astro body={props.respaldo} size={props.size} status={props.status} class={props.class} />
          : <span class={cn("block shrink-0", props.class)} style={{ width: `${props.size}px`, height: `${props.size}px` }} />
      }
    >
      {(shape) => (
        <svg
          class={cn("block shrink-0 overflow-visible", props.status === "asleep" && "opacity-[0.62]", props.class)}
          width={props.size}
          height={props.size}
          viewBox="0 0 512 512"
          aria-hidden="true"
          data-agent-face={props.id}
          data-astro-status={props.status}
        >
          <defs>
            <clipPath id={ids.clip}>
              <path d={shape().body.d} transform={shape().body.transform} />
            </clipPath>
            <Show when={props.size > 28}>
              <filter id={ids.blur} x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
                <feGaussianBlur stdDeviation="12" />
              </filter>
            </Show>
          </defs>
          <g clip-path={`url(#${ids.clip})`}>
            <g filter={props.size > 28 ? `url(#${ids.blur})` : undefined}>
              <Show
                when={ensureAgentMosaic(props.id, shape().mosaic)}
                fallback={agentMosaicCells(shape().mosaic).map((cell) => (
                  <rect x={cell.x} y={cell.y} width={cell.size} height={cell.size} fill={cell.fill} />
                ))}
              >
                <use href={`#${agentMosaicId(props.id)}`} />
              </Show>
            </g>
          </g>
          <AstroShape node={shape().art.features} />
        </svg>
      )}
    </Show>
  );
}

/** Un ícono de la librería (`agentIcons.ts`): astro o cara, por su id. */
function Icono(props: Pintura & { id: AgentIconId; name: string }) {
  return (
    <Show when={isAgentFace(props.id) ? (props.id as AgentFaceId) : null} fallback={<Astro body={props.id as AstroBody} size={props.size} status={props.status} class={props.class} />}>
      {(cara) => <Cara id={cara()} respaldo={astroBody(props.name)} size={props.size} status={props.status} class={props.class} />}
    </Show>
  );
}

/**
 * El avatar de un agente: el único componente para todas las superficies
 * (barra lateral, dock, vista del agente, configuración, tareas, chat y Desk;
 * `/m` aplica la misma regla en `apps/mobile/src/ui/AgentAvatar.tsx`). Pinta
 * el `icon` que el motor devuelve para el agente (el que declara en
 * `agent.json`) o, sin él, el respaldo por su nombre (`agentIcon`). La misma
 * presentación para todos: lo único que cambia es el ícono. Tres estados —
 * «pensando» no existe, el backend no lo puede dar (`docs/agents.md` § Interfaz).
 */
export function AgentAvatar(props: {
  name: string;
  status: HandlerStatus;
  size?: number;
  class?: string;
  /** El ícono que el motor devuelve para el agente (`list_agents`, `list_agent_profiles`). */
  icon?: string | null;
}) {
  const icon = createMemo(() => agentIcon(props.name, props.icon));
  return (
    <span
      class="astro-face relative inline-flex shrink-0"
      data-agent-icon={icon()}
      data-astro-working={props.status === "working" ? "true" : undefined}
    >
      <Icono id={icon()} name={props.name} size={props.size ?? 34} status={props.status} class={props.class} />
    </span>
  );
}
