import { lazy, Suspense } from "solid-js";
import { cn } from "./lib/utils";
import type { PintarTexto } from "./markdown-text";

export * from "./markdown-widgets";

const MarkdownRender = lazy(() =>
  import("./markdown-render").then((m) => ({ default: m.Markdown })),
);

export function Markdown(props: {
  children: string;
  /** Se compone con el envoltorio. Deja a quien lo usa cambiar la escala. */
  class?: string;
  /** Pinta cada texto que no es código ni enlace. */
  texto?: PintarTexto;
}) {
  return (
    <Suspense
      fallback={
        <div
          class={cn(
            "min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] text-[0.9rem] leading-[1.55] text-neutral-900",
            props.class,
          )}
        >
          {props.children}
        </div>
      }
    >
      <MarkdownRender class={props.class} texto={props.texto}>
        {props.children}
      </MarkdownRender>
    </Suspense>
  );
}
