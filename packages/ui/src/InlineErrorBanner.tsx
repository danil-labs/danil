import { Show } from "solid-js";
import { t } from "./lib/i18n";

/**
 * Banner compacto y descartable para errores no fatales en pantallas de núcleo
 * (navegador, terminal y visores).
 */
export function InlineErrorBanner(props: {
  message: string | null;
  onDismiss: () => void;
}) {
  return (
    <Show when={props.message}>
      {(msg) => (
        <div
          role="alert"
          class="flex shrink-0 items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-3 py-1 text-xs text-danger"
        >
          <span>{msg()}</span>
          <button
            type="button"
            aria-label={t("shell.window.close")}
            class="border-0 bg-transparent text-xs underline"
            onClick={props.onDismiss}
          >
            ×
          </button>
        </div>
      )}
    </Show>
  );
}
