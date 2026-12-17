import { type Component, createResource, ErrorBoundary, type JSX, Suspense } from "solid-js";
import { Dynamic } from "solid-js/web";
import { notifyChunkFailure, reloadForNewVersion } from "./lib/new-version";
import { classifyLazyError } from "./lib/status/index";
import { StatusNote } from "./StatusNote";

export { classifyLazyError };

/**
 * Como `lazy`, pero un fallo de carga no queda guardado: al remontarse vuelve a importar.
 * `lazy` de Solid conserva la promesa rechazada y su reintento fallaría siempre.
 */
export function retryableLazy<P extends object>(load: () => Promise<{ default: Component<P> }>): Component<P> {
  let loaded: Component<P> | undefined;
  return (props: P) => {
    const [part] = createResource(() => loaded ?? load().then((m) => (loaded = m.default)));
    return <Dynamic component={part() as Component<P> | undefined} {...props} />;
  };
}

/**
 * Un trozo perezoso con su propia espera y aviso clasificado (nunca rojo para chunks obsoletos).
 * @layer molecule — Trozo de UI cargado bajo demanda con su espera y su aviso de fallo.
 */
export function LazyPart(props: { children: JSX.Element; fallback?: JSX.Element }) {
  return (
    <ErrorBoundary
      fallback={(err, reset) => {
        notifyChunkFailure(err);
        const status = classifyLazyError(err);
        return (
          <div class="self-start p-4">
            <StatusNote
              variant="block"
              status={status}
              class="py-0 pr-0"
              actions={{
                retry: reset,
                reload: reloadForNewVersion,
              }}
            />
          </div>
        );
      }}
    >
      <Suspense fallback={props.fallback}>{props.children}</Suspense>
    </ErrorBoundary>
  );
}

/**
 * Frontera aislada para widgets perezosos dentro de Markdown u otros bloques:
 * si falla el chunk o el render, degrada a `fallback` sin tirar el mensaje entero.
 * @layer molecule — Frontera que aísla un widget perezoso para que su fallo no tire el mensaje.
 */
export function LazyWidgetBoundary(props: { children: JSX.Element; fallback: JSX.Element; loading?: JSX.Element }) {
  return (
    <ErrorBoundary
      fallback={(err) => {
        notifyChunkFailure(err);
        return props.fallback;
      }}
    >
      <Suspense fallback={props.loading ?? props.fallback}>{props.children}</Suspense>
    </ErrorBoundary>
  );
}
