import Plus from "lucide-solid/icons/plus";
import Puzzle from "lucide-solid/icons/puzzle";
import { Show, type JSX } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { EmptyState } from "../../../../ui/src/EmptyState";

/**
 * Una sección de Configuración › Extensiones (Propuestas, Instaladas, Catálogo):
 * título, lista en rejilla de tarjetas y el hueco de `EmptyState` cuando no hay nada.
 */
export function ExtensionSection(props: {
  title: string;
  empty?: string;
  count: number;
  /** `grid`: tarjetas en dos columnas; `rows`: filas con divisor. */
  layout: "grid" | "rows";
  divided?: boolean;
  /** Marca la sección como `data-extensions-<marker>` (pruebas y recetas de paridad). */
  marker: "proposals" | "installed" | "catalog";
  children: JSX.Element;
}) {
  return (
    <section
      class={props.divided ? "grid min-w-0 gap-3 border-t border-border pt-6" : "grid min-w-0 gap-3"}
      {...{ [`data-extensions-${props.marker}`]: "" }}
    >
      <h3 class="m-0 text-base font-semibold text-neutral-950">{props.title}</h3>
      <Show when={props.count > 0} fallback={<EmptyState title={props.empty ?? ""} />}>
        <ul
          class={
            props.layout === "grid"
              ? "m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 sm:grid-cols-2"
              : "m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised p-0"
          }
        >
          {props.children}
        </ul>
      </Show>
    </section>
  );
}

/** Plugins privados de la org: registrar uno (solo admin) y, con Mensajería, abrir sus conectores HTTP. */
export function PrivateExtensionsSection(props: {
  isAdmin: boolean;
  onOpenConnectors?: () => void;
  onRegister: () => void;
}) {
  return (
    <section class="grid min-w-0 gap-3 border-t border-border pt-6" data-extensions-private="">
      <header class="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div class="grid min-w-0 flex-1 gap-0.5">
          <h3 class="m-0 text-base font-semibold text-neutral-950">
            {t("settings.extensions.section.private")}
          </h3>
          <p class="m-0 text-ui text-neutral-500">
            {t("settings.extensions.private.summary")}
          </p>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <Show when={props.onOpenConnectors}>
            <Button type="button" variant="outline" size="sm" onClick={() => props.onOpenConnectors?.()}>
              <Puzzle size={14} aria-hidden="true" />
              {t("settings.extensions.private.manage_connectors")}
            </Button>
          </Show>
          <Show when={props.isAdmin}>
            <Button type="button" variant="secondary" size="sm" onClick={() => props.onRegister()}>
              <Plus size={14} aria-hidden="true" />
              {t("settings.extensions.private.register")}
            </Button>
          </Show>
        </div>
      </header>
    </section>
  );
}
