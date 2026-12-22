/**
 * «Cuenta para los canales» de un plugin instalado con cara Canal y `oauth2`: quién está designado
 * (`agent_oauth_subject`) y el botón para designarse o dejar de estarlo.
 */
import { Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import type { AgentConnectionView } from "../model/extensions";

/** «Usar mi cuenta para los canales»: quién está designado y, si se puede, designarse o dejar de estarlo. */
export type ExtensionAgentConnectionProps = {
  view: AgentConnectionView;
  /** Designarse: persona admin con su cuenta ya conectada. */
  canDesignate: boolean;
  /** Dejar de usar la cuenta: quien está designado o cualquier admin. */
  canClear: boolean;
  busy: boolean;
  onDesignate: () => void;
  onClear: () => void;
};

export function ExtensionAgentConnection(props: ExtensionAgentConnectionProps) {
  const label = () =>
    props.view.kind === "me"
      ? t("settings.extensions.agent_connection.me")
      : props.view.kind === "other"
        ? t("settings.extensions.agent_connection.other")
        : t("settings.extensions.agent_connection.none");
  return (
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500" data-extension-agent-connection={props.view.kind}>
      <span class="grid min-w-0 gap-0.5">
        <span class="font-medium text-neutral-700">{t("settings.extensions.agent_connection.title")}</span>
        <span class="min-w-0">{label()}</span>
      </span>
      <Show
        when={props.view.kind !== "me" && props.canDesignate}
        fallback={
          <Show when={props.view.kind !== "none" && props.canClear}>
            <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onClear()}>
              {t("settings.extensions.agent_connection.clear")}
            </Button>
          </Show>
        }
      >
        <Button type="button" variant="secondary" size="sm" disabled={props.busy} onClick={() => props.onDesignate()}>
          {t("settings.extensions.agent_connection.use_mine")}
        </Button>
      </Show>
    </div>
  );
}
