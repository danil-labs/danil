import {
  type ComponentProps,
  createSignal,
  type JSX,
  Show,
  Suspense,
  useContext,
} from "solid-js";
import { SolidMarkdown } from "solid-markdown";
import { t } from "./lib/i18n";
import { clicEnEnlaceWeb, connectRequest, connectorLink, destinoAbrible, imagenInerte, imagenLocal, internalTaskLink, isRawLoopbackText, localFilePath, loopbackPort, loopbackPreview, type OpenTaskLinkDetail, previewLink } from "./lib/chat/links";
import { remoteLoopback } from "./lib/chat/remoteLoopback";
import { MenuDeEnlaceRemoto } from "./markdown-tunnel";
import { cn } from "./lib/utils";
import ExternalLink from "lucide-solid/icons/external-link";
import PanelRight from "lucide-solid/icons/panel-right";
import { isMac } from "../../host/src/window";
import { EnlargeableImage } from "./EnlargeableImage";
import { FilePreview } from "./FilePreview";
import { FileMachine } from "./fileMachine";
import { LazyWidgetBoundary } from "./LazyPart";
import { BordeDeColumna, MarkdownTable } from "./MarkdownTable";
import { MermaidDiagram } from "./Mermaid";
import { textoDelBloque } from "./markdown-code";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";
import RemoteImage from "./RemoteImage";
import {
  BloqueDeCodigo,
  CopiarEnlace,
  diagramaMermaid,
  Formula,
  fuenteLocal,
  type MarkdownNode,
  textoDe,
  tieneClase,
} from "./markdown-widgets";

const LOCAL_ACTION_ROW =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui text-neutral-950 outline-none transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function EnlaceWebConMenu(props: { destino: string; children: JSX.Element }) {
  const [abierto, setAbierto] = createSignal(false);
  const cerrar = () => setAbierto(false);

  return (
    <Popover open={abierto()} onOpenChange={setAbierto} placement="bottom-start" gutter={4}>
      <PopoverTrigger
        as={(p: ComponentProps<"a">) => (
          <a
            {...p}
            href={props.destino}
            /* `preventDefault` evita que el `href` navegue la ventana, y
               reenviar el `onClick` de Kobalte es lo que abre el panel:
               Kobalte lo pasa dentro de `p` y en JSX gana el último
               con el mismo nombre (`tests/unit/triggers.test.mjs` lo
               comprueba). El `href` se queda aunque no navegue: enseña el
               destino al pasar por encima. */
            onClick={(e) => {
              // ⌘/Ctrl+clic de un `localhost` de otra máquina sale por su túnel, no a esta computadora.
              const remoto = remoteLoopback(loopbackPort(props.destino));
              if (remoto && (isMac() ? e.metaKey : e.ctrlKey)) {
                e.preventDefault();
                remoto.open("outside");
                return;
              }
              clicEnEnlaceWeb(
                e,
                props.destino,
                (ev) => (p as { onClick?: (ev: MouseEvent) => void }).onClick?.(ev),
                isMac(),
              );
            }}
            class="cursor-pointer font-semibold text-link underline-offset-2 hover:underline"
          >
            {props.children}
          </a>
        )}
      />
      <PopoverContent class="w-max min-w-0 p-1.5">
        <Show
          when={remoteLoopback(loopbackPort(props.destino))}
          fallback={
            <div class="flex min-w-52 flex-col">
              <button
                type="button"
                class={LOCAL_ACTION_ROW}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("harness:abrir-sitio", { detail: props.destino }));
                  cerrar();
                }}
              >
                <PanelRight size={14} class="shrink-0 text-neutral-500" aria-hidden />
                {t("markdown.link.here")}
              </button>
              <button
                type="button"
                class={LOCAL_ACTION_ROW}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("harness:abrir-fuera", { detail: props.destino }));
                  cerrar();
                }}
              >
                <ExternalLink size={14} class="shrink-0 text-neutral-500" aria-hidden />
                {t("markdown.link.outside")}
              </button>
              <CopiarEnlace destino={props.destino} onCopied={cerrar} withIcon />
            </div>
          }
        >
          {(remoto) => <MenuDeEnlaceRemoto remoto={remoto()} onClose={cerrar} />}
        </Show>
      </PopoverContent>
    </Popover>
  );
}

function OpcionesDeVistaPrevia(props: {
  port: number;
  path: string;
  onOpenInline: () => void;
  onOpenOutsideLocal: () => void;
}) {
  const [abierto, setAbierto] = createSignal(false);
  const cerrar = () => setAbierto(false);

  return (
    <Popover open={abierto()} onOpenChange={setAbierto} placement="bottom-start" gutter={4}>
      <PopoverTrigger
        type="button"
        aria-label={t("markdown.preview.options")}
        title={t("markdown.preview.options")}
        class="inline-flex size-4 translate-y-0.5 items-center justify-center rounded-sm text-neutral-500 hover:bg-neutral-950/10 hover:text-neutral-950"
      >
        <ExternalLink size={11} />
      </PopoverTrigger>
      <PopoverContent class="w-max min-w-0 p-1.5">
        <Show
          when={remoteLoopback(props.port)}
          fallback={
            <div class="flex min-w-52 flex-col">
              <button
                type="button"
                class={LOCAL_ACTION_ROW}
                onClick={() => {
                  props.onOpenInline();
                  cerrar();
                }}
              >
                <PanelRight size={14} class="shrink-0 text-neutral-500" aria-hidden />
                {t("markdown.link.here")}
              </button>
              <button
                type="button"
                class={LOCAL_ACTION_ROW}
                onClick={() => {
                  props.onOpenOutsideLocal();
                  cerrar();
                }}
              >
                <ExternalLink size={14} class="shrink-0 text-neutral-500" aria-hidden />
                {t("markdown.link.outside")}
              </button>
              <CopiarEnlace
                destino={`http://127.0.0.1:${props.port}${props.path}`}
                onCopied={cerrar}
                withIcon
              />
            </div>
          }
        >
          {(remoto) => <MenuDeEnlaceRemoto remoto={remoto()} path={props.path} onClose={cerrar} />}
        </Show>
      </PopoverContent>
    </Popover>
  );
}

function plainLinkText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainLinkText).join("");
  if (node && typeof node === "object" && "textContent" in node && typeof (node as { textContent?: unknown }).textContent === "string") {
    return (node as { textContent: string }).textContent;
  }
  return "";
}

/**
 * Cómo se pinta cada etiqueta. **Es una constante del módulo y no un literal
 * dentro del componente**: desde que el mensaje se parte en bloques hay un
 * `SolidMarkdown` por bloque, y un objeto nuevo por cada uno sería trabajo por
 * token multiplicado por bloques.
 */
export const COMPONENTES = {
  p: (p) => <p class="m-0 mb-3">{p.children}</p>,
  // La negrita marca con forma y temperatura, no con brillo: subir el contraste
  // de la prosa cansa la lectura en un párrafo largo.
  strong: (p) => (
    <strong class="font-mono text-[0.96em] font-extrabold tracking-[-0.01em] text-emphasis">
      {p.children}
    </strong>
  ),
  em: (p) => <em class="italic">{p.children}</em>,
  h1: (p) => (
    <h1 class="mt-4 mb-2 text-[1.3rem] font-bold leading-tight">
      {p.children}
    </h1>
  ),
  h2: (p) => (
    <h2 class="mt-4 mb-2 text-[1.15rem] font-bold leading-tight">
      {p.children}
    </h2>
  ),
  h3: (p) => (
    <h3 class="mt-3 mb-2 text-[1.02rem] font-bold leading-tight">
      {p.children}
    </h3>
  ),
  h4: (p) => (
    <h4 class="mt-3 mb-2 text-[0.96rem] font-bold leading-tight">
      {p.children}
    </h4>
  ),
  h5: (p) => <h5 class="mt-3 mb-2 text-[0.92rem] font-bold leading-tight">{p.children}</h5>,
  h6: (p) => <h6 class="mt-3 mb-2 text-[0.9rem] font-bold leading-tight">{p.children}</h6>,
  ul: (p) => (
    <ul class="my-3 list-disc pl-5 marker:text-neutral-500">{p.children}</ul>
  ),
  ol: (p) => (
    <ol start={p.start} class="my-3 list-decimal pl-5 marker:text-neutral-500">{p.children}</ol>
  ),
  li: (p) => <li class={cn("my-0.5", p.checked !== null && p.checked !== undefined && "list-none")}>{p.children}</li>,
  // Los archivos usan el visor; las vistas previas abren el panel de archivos; una URL web conserva sus opciones.
  a: (p) => {
    const task = internalTaskLink(p.href);
    if (task) {
      const maquina = useContext(FileMachine);
      return (
        <button
          type="button"
          title={t("markdown.link.open_task")}
          class="cursor-pointer rounded-sm bg-surface-muted px-1 font-semibold text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          onClick={() => {
            const machine = maquina();
            const detail: OpenTaskLinkDetail = machine ? { ...task, machine } : task;
            window.dispatchEvent(new CustomEvent("harness:open-task-link", { detail }));
          }}
        >
          {p.children}
        </button>
      );
    }
    const connector = connectorLink(p.href);
    if (connector) {
      return (
        <button
          type="button"
          title={t("markdown.link.connect_provider")}
          class="cursor-pointer rounded-sm bg-surface-muted px-1 font-semibold text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          onClick={() => window.dispatchEvent(new CustomEvent("harness:open-settings", { detail: connectRequest(connector.provider) }))}
        >
          {p.children}
        </button>
      );
    }
    const preview = () => previewLink(p.href) ?? loopbackPreview(p.href);
    return (
      <Show
        when={preview()}
        fallback={
          <Show
            when={localFilePath(p.href)}
            fallback={
              <Show when={destinoAbrible(p.href)} fallback={<span>{p.children}</span>}>
                {(destino) => <EnlaceWebConMenu destino={destino()}>{p.children}</EnlaceWebConMenu>}
              </Show>
            }
          >
            {(path) => (
              <button
                type="button"
                title={path()}
                class="cursor-pointer text-left font-semibold text-link underline-offset-2 hover:underline"
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent("harness:open-file", { detail: path() }),
                  );
                }}
              >
                {p.children}
              </button>
            )}
          </Show>
        }
      >
        {(info) => {
          const displayLabel = () => {
            const explicit = info().label;
            if (explicit) return explicit;
            const rawText = plainLinkText(p.children);
            return isRawLoopbackText(rawText) ? t("markdown.preview.keyword") : p.children;
          };
          const openInline = () => {
            window.dispatchEvent(
              new CustomEvent("harness:open-preview", {
                detail: {
                  port: info().port,
                  path: info().path,
                  tunnelId: info().tunnelId,
                  label: info().label,
                },
              }),
            );
          };
          const openOutsideLocal = () => {
            window.dispatchEvent(
              new CustomEvent("harness:abrir-fuera", {
                detail: `http://127.0.0.1:${info().port}${info().path}`,
              }),
            );
          };
          return (
            <span class="inline-flex items-baseline gap-1">
              <button
                type="button"
                title={t("markdown.preview.title", { port: info().port })}
                class="cursor-pointer font-semibold text-link underline underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={(e) => {
                  const remoto = remoteLoopback(info().port);
                  if (isMac() ? e.metaKey : e.ctrlKey) {
                    if (remoto) remoto.open("outside", info().path);
                    else openOutsideLocal();
                    return;
                  }
                  openInline();
                }}
              >
                {displayLabel()}
              </button>
              <OpcionesDeVistaPrevia
                port={info().port}
                path={info().path}
                onOpenInline={openInline}
                onOpenOutsideLocal={openOutsideLocal}
              />
            </span>
          );
        }}
      </Show>
    );
  },
  /* Una imagen remota se pide sola, sin script y sin un clic, con lo que
     diga la URL. Una ruta que no es imagen se pinta como tarjeta del archivo.
     Si no viene dentro del mensaje ni del disco, queda su texto
     alternativo — que es lo que el markdown puso ahí para cuando no se
     pueda pintar. */
  img: (p) => {
    // La imagen de una tarea de otra máquina no está en este disco: la lee su motor.
    const maquina = useContext(FileMachine);
    return (
    <Show
      when={imagenInerte(p.src) ?? (maquina() ? null : fuenteLocal(p.src))}
      fallback={
        <Show when={localFilePath(p.src)} fallback={<span class="text-neutral-500">{p.alt}</span>}>
          {(ruta) => (
            <Show
              when={imagenLocal(p.src)}
              fallback={
                <LazyWidgetBoundary fallback={<span class="text-neutral-500">{p.alt}</span>}>
                  <FilePreview path={ruta()} alt={p.alt} />
                </LazyWidgetBoundary>
              }
            >
              {(imagen) => (
                <LazyWidgetBoundary fallback={<span class="text-neutral-500">{p.alt}</span>}>
                  <Suspense fallback={<span class="text-neutral-500">{p.alt}</span>}>
                    <RemoteImage path={imagen()} alt={p.alt} />
                  </Suspense>
                </LazyWidgetBoundary>
              )}
            </Show>
          )}
        </Show>
      }
    >
      {(fuente) => <EnlargeableImage src={fuente()} alt={p.alt} path={imagenLocal(p.src) ?? undefined} />}
    </Show>
    );
  },
  code: (p) => {
    const nodo = p.node as unknown as MarkdownNode;
    return tieneClase(nodo, "math-inline") ? (
      <Formula tex={textoDe(nodo)} bloque={false} />
    ) : (
      <code class="rounded-sm bg-neutral-950/[0.06] px-1 py-0.5 font-mono text-[0.86em] text-neutral-950">
        {p.children}
      </code>
    );
  },
  /* `surface-muted` y no `neutral-950`: la rampa se invierte con el tema, y un
     fondo `neutral-950` acaba casi blanco en oscuro — lo más brillante de la
     pantalla sería el bloque de código. Contraste interno: 17,45:1 en claro y
     15,11:1 en oscuro. Un fondo que no se invirtiera deja el texto a 1,07:1. */
  pre: (p) => {
    const codigo = (p.node as unknown as MarkdownNode).children?.[0];
    if (codigo && tieneClase(codigo, "math-display")) return <Formula tex={textoDe(codigo)} bloque />;
    const definition = diagramaMermaid(p.node as unknown as MarkdownNode);
    return definition ? (
      <LazyWidgetBoundary
        fallback={
          <BloqueDeCodigo texto={textoDelBloque(p.node as unknown as MarkdownNode)}>
            {p.children}
          </BloqueDeCodigo>
        }
      >
        <MermaidDiagram definition={definition} />
      </LazyWidgetBoundary>
    ) : (
      <BloqueDeCodigo texto={textoDelBloque(p.node as unknown as MarkdownNode)}>
        {p.children}
      </BloqueDeCodigo>
    );
  },
  blockquote: (p) => (
    <blockquote class="my-3 border-l-2 border-border-strong pl-3 text-neutral-700">
      {p.children}
    </blockquote>
  ),
  hr: () => <hr class="my-4 border-0 border-t border-border" />,
  input: (p) => (
    <input
      type={p.type}
      checked={p.checked}
      disabled={p.disabled}
      class="mr-1.5 align-middle"
    />
  ),
  table: (p) => <MarkdownTable>{p.children}</MarkdownTable>,
  th: (p) => (
    <th class="relative border-b border-r border-border bg-neutral-950/[0.045] px-3 py-2 text-[0.72rem] font-bold uppercase text-neutral-700 last:border-r-0">
      {p.children}
      <BordeDeColumna />
    </th>
  ),
  td: (p) => (
    <td class="border-b border-r border-border px-3 py-2 align-top last:border-r-0">
      {p.children}
    </td>
  ),
} satisfies ComponentProps<typeof SolidMarkdown>["components"];
