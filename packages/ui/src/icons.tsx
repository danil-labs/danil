import { createUniqueId, For, type JSX, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import ChevronDown from "lucide-solid/icons/chevron-down";
import CircleCheck from "lucide-solid/icons/circle-check";
import GitBranch from "lucide-solid/icons/git-branch";
import KeyRound from "lucide-solid/icons/key-round";
import Link2 from "lucide-solid/icons/link-2";
import Sparkles from "lucide-solid/icons/sparkles";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { AGENT_MARKS, type AgentMark, agentMarkId } from "./agentMarks";
import { DANIL_WORDMARK, DANIL_WORDMARK_RATIO } from "./entry";
import { MarcaServicio } from "./marcas";

export { ChevronDown, CircleCheck, KeyRound, Link2, Sparkles, TriangleAlert };

/**
 * Íconos propios: 24×24, trazo `currentColor`, sin relleno — heredan el color
 * del botón y no necesitan variante para dark. No se trae una librería entera
 * para seis glifos, y el riel colapsado exige que todos midan igual.
 *
 * Los atributos van con el nombre del DOM, no en camelCase: Solid escribe lo
 * que recibe, y un `strokeWidth` no da error — pinta el ícono sin trazo,
 * o sea invisible.
 */
function Svg(props: { size?: number; children: JSX.Element }) {
  return (
    <svg
      class="block shrink-0"
      width={props.size ?? 14}
      height={props.size ?? 14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

/** @layer atom — Icono de cerrar. */
export function Close(props: { size?: number }) {
  return (
    <Svg size={props.size}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

/** @layer atom — Icono de atrás. */
export function Back(props: { size?: number }) {
  return (
    <Svg size={props.size}>
      <path d="m15 18-6-6 6-6" />
    </Svg>
  );
}

/** @layer atom — Icono de siguiente. */
export function Next(props: { size?: number }) {
  return (
    <Svg size={props.size}>
      <path d="m9 18 6-6-6-6" />
    </Svg>
  );
}

/** @layer atom — Icono de imprimir. */
export function Print(props: { size?: number }) {
  return (
    <Svg size={props.size}>
      <path d="M6 9V3h12v6" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
      <path d="M6 14h12v7H6z" />
    </Svg>
  );
}

/**
 * Las marcas de los servicios se pintan desde `packages/ui`, que el
 * teléfono pinta igual; `MarcaServicio` pide los trazos cuando se ve la primera
 * y aquí solo se elige cuál.
 * @layer atom — Marca de un servidor MCP.
 */
export function McpMark(props: { size?: number }) {
  return <MarcaServicio id="mcp" size={props.size} />;
}

/** @layer atom — Marca de GitHub. */
export function GitHubMark(props: { size?: number }) {
  return <MarcaServicio id="github" size={props.size} />;
}

// Git Logo by Jason Long, CC BY 3.0 (https://git-scm.com/community/logos),
// monocromo con `currentColor` para rieles y controles que siguen el tema.
/** @layer atom — Marca de git. */
export function GitMark(props: { size?: number }) {
  return (
    <svg class="block shrink-0" width={props.size ?? 14} height={props.size ?? 14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.09 23.549a1.54 1.54 0 0 1-2.18 0L.451 13.089a1.54 1.54 0 0 1 0-2.179l7.191-7.19 2.733 2.733a1.85 1.85 0 0 0 .964 2.326v6.66a1.849 1.849 0 1 0 1.54 0V8.957l2.508 2.508a1.85 1.85 0 1 0 1.09-1.09l-2.634-2.634a1.85 1.85 0 0 0-2.378-2.377L8.73 2.63 10.91.451a1.54 1.54 0 0 1 2.179 0l10.459 10.46a1.54 1.54 0 0 1 0 2.179z" />
    </svg>
  );
}

/** @layer atom — Marca de Bitbucket. */
export function BitbucketMark(props: { size?: number }) {
  return <MarcaServicio id="bitbucket" size={props.size} />;
}

function FigmaMark(props: { size?: number }) {
  return <MarcaServicio id="figma" size={props.size} />;
}

function AtlassianMark(props: { size?: number }) {
  return <MarcaServicio id="atlassian" size={props.size} />;
}

function NotionMark(props: { size?: number }) {
  return <MarcaServicio id="notion" size={props.size} />;
}

/**
 * Las marcas de los proveedores de IA: los trazos y colores viven en
 * `packages/ui` (`AGENT_MARKS`), que el teléfono pinta igual. Relleno
 * `null` es `currentColor`; una marca con variante oscura lleva dos `<svg>` y
 * el tema elige.
 */
function MarcaDeDatos(props: { mark: AgentMark; size?: number; width?: number }) {
  const caja = (paths: AgentMark["paths"], clase: string) => (
    <svg class={clase} width={props.width ?? props.size ?? 14} height={props.size ?? 14} viewBox={props.mark.viewBox} fill="currentColor" aria-hidden="true">
      {/* Sin `transform`, sin `<g>`: la marca se pinta en cada fila y cada nodo cuenta. */}
      <Show when={props.mark.transform} fallback={<For each={paths}>{(p) => <path d={p.d} fill={p.fill ?? undefined} />}</For>}>
        {(transform) => (
          <g transform={transform()}>
            <For each={paths}>{(p) => <path d={p.d} fill={p.fill ?? undefined} />}</For>
          </g>
        )}
      </Show>
    </svg>
  );
  return (
    <Show when={props.mark.dark} fallback={caja(props.mark.paths, "block shrink-0")}>
      {(dark) => <>{caja(props.mark.paths, "block shrink-0 dark:hidden")}{caja(dark(), "hidden shrink-0 dark:block")}</>}
    </Show>
  );
}

/** @layer atom — «Danil.» en letras, del color del texto; `height` en px. */
export function DanilWordmark(props: { height: number }) {
  return <MarcaDeDatos mark={DANIL_WORDMARK} size={props.height} width={props.height * DANIL_WORDMARK_RATIO} />;
}

/**
 * La de Gemini, y es la que le toca a Antigravity: degradado multicolor sin filtros SVG.
 */
function GeminiMark(props: { size?: number }) {
  const gemini = AGENT_MARKS.gemini;
  const id = createUniqueId();
  return (
    <svg
      class="block shrink-0"
      width={props.size ?? 14}
      height={props.size ?? 14}
      viewBox={gemini.viewBox}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-g`} x1="8" y1="56" x2="57" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FFE432" />
          <stop offset="28%" stop-color="#00B95C" />
          <stop offset="68%" stop-color="#3186FF" />
          <stop offset="100%" stop-color="#FC413D" />
        </linearGradient>
        <radialGradient id={`${id}-r`} cx="16" cy="14" r="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FBBC04" stop-opacity="0.95" />
          <stop offset="45%" stop-color="#FC413D" stop-opacity="0.55" />
          <stop offset="100%" stop-color="#3186FF" stop-opacity="0" />
        </radialGradient>
      </defs>
      <path d={gemini.paths[0].d} fill={`url(#${id}-g)`} />
      <path d={gemini.paths[0].d} fill={`url(#${id}-r)`} />
    </svg>
  );
}

const DANIL_MARK: AgentMark = {
  viewBox: "0 0 211 200",
  paths: [
    { d: "M 120.300781 167.566406 C 125.898438 186.785156 143.5 200 163.5 200 L 166 200 C 190.851562 200 211 179.832031 211 154.949219 L 211 49.839844 L 173.5 49.839844 L 173.5 155.140625 C 173.5 159.183594 170.226562 162.457031 166.1875 162.457031 C 163.078125 162.457031 160.3125 160.492188 159.285156 157.558594 L 132.6875 81.515625 C 117.589844 38.347656 56.542969 38.347656 41.445312 81.515625 L 0 200 L 42.484375 200 L 80.179688 92.234375 C 82.460938 85.71875 91.675781 85.71875 93.953125 92.234375 Z", fill: "#0a0a0a" },
    { d: "M 192.25 37.5 C 202.605469 37.5 211 29.105469 211 18.75 C 211 8.394531 202.605469 0 192.25 0 C 181.894531 0 173.5 8.394531 173.5 18.75 C 173.5 29.105469 181.894531 37.5 192.25 37.5", fill: "#0a0a0a" },
  ],
  dark: [
    { d: "M 120.300781 167.566406 C 125.898438 186.785156 143.5 200 163.5 200 L 166 200 C 190.851562 200 211 179.832031 211 154.949219 L 211 49.839844 L 173.5 49.839844 L 173.5 155.140625 C 173.5 159.183594 170.226562 162.457031 166.1875 162.457031 C 163.078125 162.457031 160.3125 160.492188 159.285156 157.558594 L 132.6875 81.515625 C 117.589844 38.347656 56.542969 38.347656 41.445312 81.515625 L 0 200 L 42.484375 200 L 80.179688 92.234375 C 82.460938 85.71875 91.675781 85.71875 93.953125 92.234375 Z", fill: "#ececef" },
    { d: "M 192.25 37.5 C 202.605469 37.5 211 29.105469 211 18.75 C 211 8.394531 202.605469 0 192.25 0 C 181.894531 0 173.5 8.394531 173.5 18.75 C 173.5 29.105469 181.894531 37.5 192.25 37.5", fill: "#ececef" },
  ],
};

/**
 * La marca de un agente, por su id. Cuál le toca lo decide `agentMarkId`, el
 * mismo que usa el teléfono; repartir esa decisión deja a un agente nuevo con
 * marca en unas pantallas y sin ella en otras, sin aviso. Uno desconocido no
 * pinta nada.
 * @layer atom — Marca de un agente por su id.
 */
export function MarcaAgente(props: { id: string; size?: number }) {
  const marca = () => agentMarkId(props.id);
  return (
    <Show when={props.id !== "danil"} fallback={<MarcaDeDatos mark={DANIL_MARK} size={props.size} />}>
    <Show when={marca()}>
      {(id) => (
        <Show when={id() !== "gemini"} fallback={<GeminiMark size={props.size} />}>
          <MarcaDeDatos mark={AGENT_MARKS[id()]} size={props.size} />
        </Show>
      )}
    </Show>
    </Show>
  );
}

const MARCAS_PROVEEDOR: Record<string, (props: { size?: number }) => JSX.Element> = {
  github: GitHubMark,
  bitbucket: BitbucketMark,
  figma: FigmaMark,
  atlassian: AtlassianMark,
  notion: NotionMark,
};

/**
 * Lo mismo para proveedores de código y conexiones. Sin marca conocida no pinta nada.
 * @layer atom — Marca de un proveedor de código o conexión.
 */
export function MarcaProveedor(props: { id: string; size?: number }) {
  return <Dynamic component={MARCAS_PROVEEDOR[props.id]} size={props.size} />;
}

/**
 * La marca de un servicio de código. Uno que el motor agregue sin marca aquí sale con una rama genérica, no vacío.
 * @layer atom — Marca de un servicio de código.
 */
export function MarcaGitHost(props: { id: string; size?: number }) {
  return <Dynamic component={MARCAS_PROVEEDOR[props.id] ?? GitHostGenerico} size={props.size} />;
}

function GitHostGenerico(props: { size?: number }) {
  return <GitBranch size={props.size ?? 14} class="shrink-0 text-neutral-500" aria-hidden="true" />;
}
