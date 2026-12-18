import { cn } from "./lib/utils";
import { LazyWidgetBoundary, retryableLazy } from "./LazyPart";
import type { PintarTexto } from "./markdown-text";

export * from "./markdown-widgets";

type MarkdownProps = {
  children: string;
  /** Se compone con el envoltorio. Deja a quien lo usa cambiar la escala. */
  class?: string;
  /** Pinta cada texto que no es código ni enlace. */
  texto?: PintarTexto;
};

const MarkdownRender = retryableLazy<MarkdownProps>(() =>
  import("./markdown-render").then((m) => ({ default: m.Markdown })),
);

/** @layer organism — Texto Markdown de una respuesta con código, tablas, fórmulas y diagramas. */
export function Markdown(props: MarkdownProps) {
  const plain = () => (
    <div
      class={cn(
        "min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] text-[0.9rem] leading-[1.55] text-neutral-900",
        props.class,
      )}
    >
      {props.children}
    </div>
  );
  return (
    <LazyWidgetBoundary fallback={plain()} loading={plain()}>
      <MarkdownRender class={props.class} texto={props.texto}>
        {props.children}
      </MarkdownRender>
    </LazyWidgetBoundary>
  );
}
