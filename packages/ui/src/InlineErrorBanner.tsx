import X from "lucide-solid/icons/x";
import { Show } from "solid-js";
import { statusFromFailure, type Failure } from "./Failure";
import { IconButton } from "./IconButton";
import { t } from "./lib/i18n";
import { StatusNote } from "./StatusNote";

/**
 * @layer molecule
 * Aviso descartable para errores no fatales bajo la barra de una pantalla
 * (navegador, terminal, marcos de plugin). El texto lo pinta `StatusNote`, el
 * componente único de estados; aquí solo la franja y el botón de cerrar. Recibe el
 * `Failure` de `asFailure(err)`, nunca un texto armado con `String(err)`.
 */
export function InlineErrorBanner(props: {
  failure: Failure | null;
  onDismiss: () => void;
}) {
  return (
    <Show when={props.failure}>
      {(failure) => (
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-muted px-3 py-1">
          <StatusNote class="py-0 pr-0" status={statusFromFailure(failure())} />
          <IconButton label={t("shell.window.close")} onClick={props.onDismiss}>
            <X size={12} aria-hidden="true" />
          </IconButton>
        </div>
      )}
    </Show>
  );
}
