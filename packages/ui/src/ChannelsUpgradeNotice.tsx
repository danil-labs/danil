import Sparkles from "lucide-solid/icons/sparkles";
import { Show } from "solid-js";
import { Button } from "./Button";
import { t } from "./lib/i18n";
import { cn } from "./lib/utils";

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
    <div
      role="status"
      data-channels-upgrade-notice=""
      class={cn(
        "flex flex-col gap-2.5 rounded-lg border border-border bg-surface-raised p-3 shadow-sm",
        props.class,
      )}
    >
      <div class="flex items-start gap-2">
        <Sparkles size={15} aria-hidden="true" class="mt-0.5 shrink-0 text-primary" />
        <p class="m-0 text-ui leading-[1.45] font-medium text-neutral-950" data-channels-upgrade-message="">
          {t("shell.channels_upgrade.message")}
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2">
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
      </div>
    </div>
  );
}
