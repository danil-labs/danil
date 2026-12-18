import remarkGfm from "remark-gfm";
import {
  createMemo,
  ErrorBoundary,
  Index,
  Show,
} from "solid-js";
import { SolidMarkdown } from "solid-markdown";
import { notifyChunkFailure, reloadForNewVersion } from "./lib/new-version";
import { classifyLazyError } from "./lib/status/index";
import { cn } from "./lib/utils";
import { StatusNote } from "./StatusNote";
import { COMPONENTES } from "./markdown-components";
import { partidorDeBloques } from "./markdown-blocks";
import { remarkMatematicas } from "./markdown-math";
import { conTexto, type PintarTexto, preserveSoftBreaks } from "./markdown-text";

const REMARK_PLUGINS = [remarkGfm, remarkMatematicas];
const REMARK_PLUGINS_NO_MATH = [remarkGfm];
const REHYPE_PLUGINS = [preserveSoftBreaks];
const HAS_MATH = /\$|\\\(|\\\[/;
const HAS_MARKDOWN = /[*_`~#[\]()<>|\\!\n-]|www\.|https?:|^\d+[.)]\s/m;

/** @layer organism — Texto Markdown de una respuesta con código, tablas, fórmulas y diagramas. */
export function Markdown(props: {
  children: string;
  /** Se compone con el envoltorio. Deja a quien lo usa cambiar la escala. */
  class?: string;
  /** Pinta cada texto que no es código ni enlace. */
  texto?: PintarTexto;
}) {
  /** Sin el memo, el texto entero se volvería a partir en cada lectura; el partidor solo lee lo que llegó. */
  const partir = partidorDeBloques();
  const bloques = createMemo(() => partir(props.children));
  const componentes = createMemo(() => (props.texto ? conTexto(COMPONENTES, props.texto) : COMPONENTES));

  return (
    <ErrorBoundary
      fallback={(err, reset) => {
        notifyChunkFailure(err);
        console.error("[Markdown] falló al pintar, cae a texto plano:", err);
        const status = classifyLazyError(err);
        return (
          <div class="flex flex-col gap-2">
            <StatusNote
              variant="block"
              status={status}
              class="py-1 pr-0"
              actions={{ retry: reset, reload: reloadForNewVersion }}
            />
            <p class="m-0 whitespace-pre-wrap text-[0.9rem] leading-[1.55] text-neutral-900">
              {props.children}
            </p>
          </div>
        );
      }}
    >
      <div
        class={cn(
          // El primer y el último elemento **de dentro del envoltorio de
          // `SolidMarkdown`**, que es uno por bloque: `[&>:first-child]` a secas
          // apuntaría a ese envoltorio, que no tiene margen que quitar.
          "min-w-0 max-w-full [overflow-wrap:anywhere] text-[0.9rem] leading-[1.55] text-neutral-900 [&>:first-child>:first-child]:mt-0 [&>:last-child>:last-child]:mb-0",
          props.class,
        )}
      >
        <Index each={bloques()}>
          {(b) => (
            <Show
              when={!props.texto && !HAS_MARKDOWN.test(b())}
              fallback={
                /* `display: contents`: `SolidMarkdown` envuelve en un `<div>`, y
                   uno por bloque impediría colapsar márgenes entre bloques
                   vecinos. Con `contents` ese `div` no genera caja. */
                <SolidMarkdown
                  class="contents"
                  remarkPlugins={HAS_MATH.test(b()) ? REMARK_PLUGINS : REMARK_PLUGINS_NO_MATH}
                  rehypePlugins={REHYPE_PLUGINS}
                  components={componentes()}
                >
                  {b()}
                </SolidMarkdown>
              }
            >
              <div class="contents">
                <p class="m-0 mb-3">{b()}</p>
              </div>
            </Show>
          )}
        </Index>
      </div>
    </ErrorBoundary>
  );
}
