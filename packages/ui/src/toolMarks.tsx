import { Match, Show, Switch, type JSX } from "solid-js";
import { toolMarkId, toolMonogram } from "./toolMarkNames";
import type { ToolSource } from "./lib/chat/tools.ts";
import { MarcaServicio } from "./marcas";

/**
 * Marcas de las herramientas que se integran y de los plugins. Los trazos viven
 * en `packages/ui` (`TOOL_MARKS`), que el teléfono pinta igual; aquí solo
 * se elige cuál.
 */

/** @layer atom — Marca de Google Drive. */
export function GoogleDriveMark(props: { size?: number }) {
  return <MarcaServicio id="drive" size={props.size} />;
}

function LibreOfficeMark(props: { size?: number }) {
  return <MarcaServicio id="libreoffice" size={props.size} />;
}

/** @layer atom — Marca de Zotero. */
export function ZoteroMark(props: { size?: number }) {
  return <MarcaServicio id="zotero" size={props.size} />;
}

/** @layer atom — Marca del uso de computadora. */
export function CuaMark(props: { size?: number }) {
  return <MarcaServicio id="cua" size={props.size} />;
}

/**
 * El favicon de danil.ai: la marca de Danil, en el color del texto que la rodea.
 * @layer atom — Marca de Danil en el color del texto.
 */
export function TerminusMark(props: { size?: number }) {
  return <MarcaServicio id="danil" size={props.size} />;
}

/**
 * La marca de una herramienta con dueño: el servicio si lo conocemos, o una
 * baldosa con su inicial. La baldosa no afirma un dueño que no sabemos, y la
 * fila escribe el nombre del servidor al lado, así que nunca queda solo el
 * símbolo.
 * @layer atom — Marca de una herramienta con dueño, o baldosa con su inicial.
 */
export function MarcaHerramienta(props: { source: ToolSource; size?: number; fallback?: JSX.Element }) {
  const id = () => props.source.mark ?? toolMarkId(props.source.server);
  return (
    <Show when={id()} fallback={<Baldosa server={props.source.server} size={props.size} />}>
      {(marca) => <MarcaServicio id={marca()} size={props.size} fallback={props.fallback} />}
    </Show>
  );
}

/**
 * La marca de un conector, de un servidor MCP o de cualquier servicio que solo
 * se conoce por su nombre: `mark` (un id o alias) y luego `name` pasan por
 * `toolMarkId`; sin marca conocida, la baldosa con la inicial. Así ninguna
 * fila queda con el hueco de una marca que no existe.
 * @layer atom — Marca de un conector o servidor MCP por su nombre.
 */
export function MarcaConector(props: { name: string; mark?: string | null; size?: number }) {
  const id = () => toolMarkId(props.mark) ?? toolMarkId(props.name);
  const baldosa = () => <Baldosa server={props.name} size={props.size} />;
  return (
    <Show when={id()} keyed fallback={baldosa()}>
      {(marca) => <MarcaServicio id={marca} size={props.size} fallback={baldosa()} />}
    </Show>
  );
}

/** La inicial del servidor en una baldosa del tamaño de una marca. */
function Baldosa(props: { server: string; size?: number }) {
  const lado = () => props.size ?? 14;
  return (
    <svg class="block shrink-0" width={lado()} height={lado()} viewBox="0 0 14 14" aria-hidden="true">
      <rect width="14" height="14" rx="3.5" fill="currentColor" opacity="0.14" />
      <text
        x="7"
        y="7"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="inherit"
        font-size="8.5"
        font-weight="600"
        fill="currentColor"
        opacity="0.85"
      >
        {toolMonogram(props.server)}
      </text>
    </svg>
  );
}

/**
 * La marca de un plugin por su id, como `MarcaAgente`; uno desconocido no pinta nada.
 * @layer atom — Marca de un plugin por su id.
 */
export function MarcaPlugin(props: { id: string; size?: number }) {
  return (
    <Switch>
      <Match when={props.id === "libreoffice"}><LibreOfficeMark size={props.size} /></Match>
      <Match when={props.id === "computer-use"}><CuaMark size={props.size} /></Match>
    </Switch>
  );
}
