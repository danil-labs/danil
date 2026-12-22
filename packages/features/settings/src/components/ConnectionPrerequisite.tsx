/**
 * Lo que alguien tiene que dejar listo en el proveedor antes de «Conectar» (`connections[].prerequisite`):
 * la frase del manifiesto, el valor que hay que copiar y la guía. Nada fijo por proveedor.
 */
import Info from "lucide-solid/icons/info";
import { Show } from "solid-js";
import { createCopied } from "../../../../host/src/clipboard";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { ExternalLink } from "../../../../ui/src/ExternalLink";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import type { ExtensionConnectionPrerequisite } from "../../../../platform-client/src/extension-connections.ts";
import { localizedExtensionText } from "../model/extensions";

export function ConnectionPrerequisite(props: { prerequisite: ExtensionConnectionPrerequisite }) {
  const { copied, copy } = createCopied();
  return (
    <Callout
      icon={<Info size={14} />}
      title={localizedExtensionText(props.prerequisite.summary, lengua())}
      class="wrap-anywhere"
      data-extension-prerequisite=""
    >
      <Show when={props.prerequisite.copy_value}>
        {(value) => (
          <span class="flex min-w-0 flex-wrap items-center gap-2">
            <code class="min-w-0 break-all font-mono text-xs text-neutral-950 select-all">{value()}</code>
            <Button type="button" variant="outline" size="compact" onClick={() => void copy(value())}>
              {copied() ? t("settings.extensions.prerequisite.copied") : t("settings.extensions.prerequisite.copy")}
            </Button>
          </span>
        )}
      </Show>
      <Show when={props.prerequisite.guide_url}>
        {(guide) => (
          <ExternalLink url={localizedExtensionText(guide(), lengua())}>{t("settings.extensions.prerequisite.guide")}</ExternalLink>
        )}
      </Show>
    </Callout>
  );
}
