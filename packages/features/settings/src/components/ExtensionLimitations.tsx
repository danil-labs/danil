/**
 * Limitaciones declaradas por el plugin (`manifest.limitations[]`) en su ficha de Configuración › Plugins:
 * qué no puede hacer, por qué (límite del servicio o todavía no disponible en Danil) y documentación opcional.
 */
import { For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { ExternalLink } from "../../../../ui/src/ExternalLink";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { localizedExtensionText, type ExtensionLimitation } from "../model/extensions";

export function ExtensionLimitations(props: {
  limitations: readonly ExtensionLimitation[];
  /** Nombre legible del servicio o plugin para mostrar «Límite de {name}». */
  serviceName: string;
}) {
  const providerLabel = () => {
    const clean = props.serviceName.trim();
    return clean
      ? t("settings.extensions.limitations.reason_provider", { name: clean })
      : t("settings.extensions.limitations.reason_provider_generic");
  };
  return (
    <Show when={props.limitations.length > 0}>
      <section
        class="grid min-w-0 gap-2 rounded-md border border-border bg-surface-muted px-3 py-2.5"
        data-extension-limitations=""
      >
        <h5 class="m-0 text-xs font-medium text-neutral-950">{t("settings.extensions.limitations.title")}</h5>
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
  );
}
