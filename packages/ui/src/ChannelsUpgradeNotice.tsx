import Sparkles from "lucide-solid/icons/sparkles";
import X from "lucide-solid/icons/x";
import { onMount, Show } from "solid-js";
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
 * Aviso operacional-crisp para acciones de canales o plugins de Danil bloqueadas en plan Free
 * o rechazadas con `403 plan_upgrade_required`.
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

/**
 * Diálogo modal con el mismo aviso cuando se intenta conectar un canal nuevo desde un menú o tarjeta en Free.
 */
export function ChannelsUpgradeDialog(props: {
  open: boolean;
  onClose: () => void;
  onSwitchOrganization: () => void;
  onUpgradePlan: () => void;
}) {
  return (
    <Show when={props.open}>
      <ChannelsUpgradeDialogBody
        onClose={props.onClose}
        onSwitchOrganization={props.onSwitchOrganization}
        onUpgradePlan={props.onUpgradePlan}
      />
    </Show>
  );
}

function ChannelsUpgradeDialogBody(props: {
  onClose: () => void;
  onSwitchOrganization: () => void;
  onUpgradePlan: () => void;
}) {
  let card: HTMLElement | undefined;
  onMount(() => card?.querySelector<HTMLElement>("[data-channels-upgrade-plan]")?.focus({ preventScroll: true }));
  return (
    <div
      class="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      data-channels-upgrade-dialog=""
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <section
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={t("shell.channels_upgrade.message")}
        class="relative grid w-full max-w-[440px] gap-4 rounded-lg border border-border bg-surface p-5 text-neutral-950 shadow-lg"
      >
        <Button
          variant="ghost"
          size="iconCompact"
          class="absolute top-3 right-3"
          aria-label={t("shell.channels_upgrade.close")}
          title={t("shell.channels_upgrade.close")}
          onClick={() => props.onClose()}
          data-channels-upgrade-close=""
        >
          <X size={15} aria-hidden="true" />
        </Button>
        <div class="flex items-start gap-2.5 pr-8">
          <Sparkles size={17} aria-hidden="true" class="mt-0.5 shrink-0 text-primary" />
          <p class="m-0 text-ui leading-[1.5] font-semibold text-neutral-950" data-channels-upgrade-message="">
            {t("shell.channels_upgrade.message")}
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            data-channels-upgrade-switch=""
            onClick={() => {
              props.onClose();
              props.onSwitchOrganization();
            }}
          >
            {t("shell.channels_upgrade.switch_organization")}
          </Button>
          <Button
            size="sm"
            variant="terminal"
            data-channels-upgrade-plan=""
            onClick={() => {
              props.onClose();
              props.onUpgradePlan();
            }}
          >
            {t("shell.channels_upgrade.upgrade_plan")}
          </Button>
        </div>
      </section>
    </div>
  );
}
