import Sparkles from "lucide-solid/icons/sparkles";
import { Show } from "solid-js";
import { Button } from "./Button";
import { Callout } from "./Callout";
import { t } from "./lib/i18n";

export type ChannelsUpgradeNoticeProps = {
  onSwitchOrganization?: () => void;
  onUpgradePlan: () => void;
  compact?: boolean;
  class?: string;
};

/**
 * Aviso operacional-crisp que se muestra únicamente cuando el servidor rechaza conectar un canal
 * con `403 plan_upgrade_required`.
 * @layer organism — Aviso de plan cuando el servidor rechaza conectar un canal por `plan_upgrade_required`.
 */
export function ChannelsUpgradeNotice(props: ChannelsUpgradeNoticeProps) {
  const size = () => (props.compact ? "compact" : "sm");
  return (
    <Callout
      role="status"
      tone="raised"
      layout="stacked"
      data-channels-upgrade-notice=""
      class={props.class}
      icon={<Sparkles size={15} class="text-primary" />}
      title={<span data-channels-upgrade-message="">{t("shell.channels_upgrade.message")}</span>}
      actions={
        <>
          <Show when={props.onSwitchOrganization}>
            {(onSwitch) => (
              <Button
                size={size()}
                variant="secondary"
                data-channels-upgrade-switch=""
                onClick={() => onSwitch()()}
              >
                {t("shell.channels_upgrade.switch_organization")}
              </Button>
            )}
          </Show>
          <Button
            size={size()}
            variant="terminal"
            data-channels-upgrade-plan=""
            onClick={() => props.onUpgradePlan()}
          >
            {t("shell.channels_upgrade.upgrade_plan")}
          </Button>
        </>
      }
    />
  );
}
