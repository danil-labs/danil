import { Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { Spinner } from "../../../../ui/src/Spinner";
import type { MaquinasDeAjustes } from "../model/machines-port";
import {
  isCalmMachinePhase,
  settingsMachineBadgeKey,
  type SettingsMachinePhase,
} from "../model/settings-machine-state";
import { useSettingsMachinePhase } from "../queries/machine-ready";

function openSettings(panel: string) {
  window.dispatchEvent(new window.CustomEvent("harness:open-settings", { detail: panel }));
}

export type MachineOfflineBannerProps = {
  maquinas?: MaquinasDeAjustes;
  phase?: SettingsMachinePhase;
  /** `true` si el panel muestra datos guardados / espejo offline de la máquina. */
  hasCachedData?: boolean;
  compact?: boolean;
};

/**
 * Indicador discreto del estado de la máquina en Configuración.
 * Nunca ofrece un botón «Encender» ni un aviso «Máquina apagada»: las lecturas
 * salen del espejo offline y cualquier acción despierta la VM automáticamente.
 */
export function MachineOfflineBanner(props: MachineOfflineBannerProps) {
  const derived = useSettingsMachinePhase(() => props.maquinas);
  const phase = (): SettingsMachinePhase => props.phase ?? derived();

  const machineName = () => {
    const p = phase();
    return "machineName" in p && p.machineName ? p.machineName : t("settings.machine.default_name");
  };

  const isStarting = () => phase().kind === "starting";
  const isSuspended = () => phase().kind === "suspended";
  const isStopped = () => phase().kind === "stopped";

  const statusText = () => {
    const name = machineName();
    if (isStarting()) return t("settings.machine.waking_body");
    if (isStopped()) {
      return props.hasCachedData
        ? t("settings.machine.asleep_cached", { name })
        : t("settings.machine.asleep_idle", { name });
    }
    return t("settings.machine.unreachable_body", { name });
  };

  return (
    <Show when={isCalmMachinePhase(phase())}>
      <Show
        when={isSuspended()}
        fallback={
          <p
            role="status"
            data-settings-machine-state={phase().kind}
            class="m-0 flex items-center gap-2 text-xs text-neutral-500"
          >
            <Show
              when={isStarting()}
              fallback={<span class="size-1.5 shrink-0 rounded-full bg-neutral-500" aria-hidden="true" />}
            >
              <Spinner size={12} />
            </Show>
            <span class="min-w-0">{statusText()}</span>
          </p>
        }
      >
        <div
          role="status"
          data-settings-machine-state="suspended"
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-strong/30 bg-warning/10 px-3.5 py-2.5"
        >
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <Badge tone="warning">{t(settingsMachineBadgeKey(phase()))}</Badge>
            <span class="min-w-0 text-xs text-neutral-500">{t("web.machines.plan_blocked", { name: machineName() })}</span>
          </div>
          <Show when={!props.compact}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              class="shrink-0 outline-none focus:outline-none focus-visible:outline-none focus-visible:bg-surface-muted"
              onClick={() => openSettings("cuenta-danil")}
            >
              {t("settings.no_machines.manage_plan")}
            </Button>
          </Show>
        </div>
      </Show>
    </Show>
  );
}
