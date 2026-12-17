/** Entradas de cajón del núcleo (Terminal y Navegador) en el riel izquierdo. */
import { Globe, Terminal } from "lucide-solid";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";

export function CoreToolsRow(props: {
  active: "terminal" | "browser" | null;
  onOpenTerminal?: () => void;
  onOpenBrowser?: () => void;
}) {
  return (
    <div class="grid shrink-0 grid-cols-2 gap-1.5 px-2 pt-0.5" data-core-tools-row="">
      <button
        type="button"
        data-rail-core="terminal"
        aria-pressed={props.active === "terminal"}
        class={cn(
          "inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
          props.active === "terminal"
            ? "border-accent/40 bg-accent/10 font-medium text-ink"
            : "border-transparent bg-surface-muted/60 text-neutral-600 hover:bg-neutral-200/70 hover:text-ink",
        )}
        onClick={() => props.onOpenTerminal?.()}
      >
        <Terminal size={13} aria-hidden="true" class="shrink-0" />
        <span class="truncate">{t("shell.terminal.title")}</span>
      </button>
      <button
        type="button"
        data-rail-core="browser"
        aria-pressed={props.active === "browser"}
        class={cn(
          "inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
          props.active === "browser"
            ? "border-accent/40 bg-accent/10 font-medium text-ink"
            : "border-transparent bg-surface-muted/60 text-neutral-600 hover:bg-neutral-200/70 hover:text-ink",
        )}
        onClick={() => props.onOpenBrowser?.()}
      >
        <Globe size={13} aria-hidden="true" class="shrink-0" />
        <span class="truncate">{t("shell.browser.title")}</span>
      </button>
    </div>
  );
}
