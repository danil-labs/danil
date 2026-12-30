/**
 * Limitaciones declaradas por el plugin (`manifest.limitations[]`) en su ficha de Configuración › Plugins:
 * en la lista muestra una sola línea discreta plegada («Qué no puede hacer»); al abrirla despliega el
 * detalle, la etiqueta («Límite de {servicio}» o «Todavía no disponible en Danil») y la documentación opcional.
 */
import ChevronRight from "lucide-solid/icons/chevron-right";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { ExternalLink } from "../../../../ui/src/ExternalLink";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { localizedExtensionText, type ExtensionLimitation } from "../model/extensions";

export function ExtensionLimitations(props: {
  limitations: readonly ExtensionLimitation[];
  /** Nombre legible del servicio o plugin para mostrar «Límite de {name}». */
  serviceName: string;
}) {
  const [open, setOpen] = createSignal(false);
  const panelId = createUniqueId();
  const providerLabel = () => {
    const clean = props.serviceName.trim();
    return clean
      ? t("settings.extensions.limitations.reason_provider", { name: clean })
      : t("settings.extensions.limitations.reason_provider_generic");
  };
  return (
    <Show when={props.limitations.length > 0}>
      <div class="grid min-w-0" data-extension-limitations="" data-expanded={open() ? "true" : "false"}>
        <Button
          variant="ghost"
          size="compact"
          muted
          type="button"
          class="-ml-2 w-fit"
          data-extension-limitations-toggle=""
          aria-expanded={open()}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight
            size={12}
            aria-hidden
            class={cn("shrink-0 transition-transform duration-150 motion-reduce:transition-none", open() && "rotate-90")}
          />
          {t("settings.extensions.limitations.title")}
        </Button>
        <Show when={open()}>
          <section
            id={panelId}
            class="mt-1.5 grid min-w-0 gap-2 rounded-md border border-border bg-surface-muted px-3 py-2.5"
            data-extension-limitations-panel=""
          >
            <ul class="m-0 grid list-none gap-2 p-0">
              <For each={props.limitations}>
                {(limitation) => (
                  <li class="grid min-w-0 gap-1 text-xs" data-extension-limitation={limitation.id}>
                    <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span class="min-w-0 font-medium text-neutral-950 wrap-anywhere">
                        {localizedExtensionText(limitation.summary, lengua())}
                      </span>
                      <Badge tone="neutral">
                        {limitation.reason === "provider"
                          ? providerLabel()
                          : t("settings.extensions.limitations.reason_decision")}
                      </Badge>
                    </div>
                    <p class="m-0 leading-relaxed text-neutral-500 wrap-anywhere">
                      {localizedExtensionText(limitation.why, lengua())}
                    </p>
                    <Show when={limitation.doc_url}>
                      {(url) => (
                        <div class="w-fit">
                          <ExternalLink url={url()}>{t("settings.extensions.limitations.doc_link")}</ExternalLink>
                        </div>
                      )}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>
      </div>
    </Show>
  );
}
