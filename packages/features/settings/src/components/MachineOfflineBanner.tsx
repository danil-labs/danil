import Power from "lucide-solid/icons/power";
import { createEffect, createSignal, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { manifiesto, t } from "../../../../ui/src/lib/i18n";
import { type FormattedMachineFailure, machineFailureView } from "../../../../ui/src/lib/machine-status";
import { Spinner } from "../../../../ui/src/Spinner";
import type { MaquinasDeAjustes } from "../model/machines-port";
import {
  isCalmMachinePhase,
  machineContextFromPhase,
  normalizeExplicitWakeFailure,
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
  /** `true` si el panel muestra datos cacheados / espejo offline de la máquina. */
  hasCachedData?: boolean;
  compact?: boolean;
  /** Se dispara si el encendido termina con éxito para recargar lecturas del panel. */
  onAwake?: () => void;
};

/**
 * Aviso sereno de máquina apagada, encendiéndose o pausada en Configuración.
 * Reemplaza los errores rojos y ofrece «Encender» usando el flujo E4 compartido.
 */
export function MachineOfflineBanner(props: MachineOfflineBannerProps) {
  const derived = useSettingsMachinePhase(() => props.maquinas);
  const phase = (): SettingsMachinePhase => props.phase ?? derived();
  const [waking, setWaking] = createSignal(false);
  const [wakeError, setWakeError] = createSignal<FormattedMachineFailure | null>(null);

  createEffect(() => {
    if (phase().kind === "ready") {
      setWaking(false);
      setWakeError(null);
    }
  });

  const lang = (): "es" | "en" => (manifiesto().codigo.startsWith("en") ? "en" : "es");
  const machineName = () => {
    const p = phase();
    return "machineName" in p && p.machineName ? p.machineName : t("settings.machine.default_name");
  };

  const encender = async () => {
    const wake = props.maquinas?.wake;
    if (!wake || waking()) return;
    const wasReady = phase().kind === "ready";
    setWaking(true);
    setWakeError(null);
    try {
      await wake();
      // Los paneles con `onMachineReady` recargan solos al pasar de no-ready a ready;
      // solo invoca `onAwake` si ya estaba en `ready` para evitar doble recarga.
      if (wasReady) props.onAwake?.();
    } catch (error) {
      const view = machineFailureView(error, lang(), machineContextFromPhase(phase(), lang()));
      setWakeError(normalizeExplicitWakeFailure(view, t("settings.machine.wake_failed", { name: machineName() })));
    } finally {
      setWaking(false);
    }
  };

  const isStarting = () => phase().kind === "starting" || waking();
  const isSuspended = () => phase().kind === "suspended";
  const isStopped = () => phase().kind === "stopped";
  const canWake = () => {
    const p = phase();
    return p.kind === "stopped" && p.wakes && !!props.maquinas?.wake;
  };

  const badgeText = () => t(settingsMachineBadgeKey(isStarting() ? { kind: "starting" } : phase()));

  const bodyText = () => {
    const err = wakeError();
    if (err) return err.message;
    const name = machineName();
    if (isStarting()) return t("settings.machine.waking_body", { name });
    if (isSuspended()) return t("web.machines.plan_blocked");
    if (isStopped()) {
      return props.hasCachedData
        ? t("settings.machine.stopped_cached", { name })
        : t("settings.machine.stopped_body", { name });
    }
    return t("web.machines.off_action", { name });
  };

  return (
    <Show when={isCalmMachinePhase(phase())}>
      <div
        role="status"
        data-settings-machine-state={isStarting() ? "starting" : phase().kind}
        class={
          isSuspended() || Boolean(wakeError())
            ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-strong/30 bg-warning/10 px-3.5 py-2.5"
            : "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 px-3.5 py-2.5"
        }
      >
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Badge tone={isSuspended() ? "warning" : "neutral"}>
            <Show when={isStarting()}>
              <Spinner size={12} />
            </Show>
            {badgeText()}
          </Badge>
          <span class="min-w-0 text-xs text-neutral-500">{bodyText()}</span>
        </div>

        <Show when={!props.compact}>
          <div class="flex shrink-0 items-center gap-2">
            <Show when={isSuspended() || wakeError()?.action === "billing"}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                class="outline-none focus:outline-none focus-visible:outline-none focus-visible:bg-surface-muted"
                onClick={() => openSettings("cuenta-danil")}
              >
                {t("settings.no_machines.manage_plan")}
              </Button>
            </Show>
            <Show when={canWake() && !isStarting()}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-settings-wake=""
                class="outline-none focus:outline-none focus-visible:outline-none focus-visible:bg-surface-muted"
                onClick={() => void encender()}
              >
                <Power size={13} aria-hidden="true" />
                {wakeError() ? t("settings.machine.retry") : t("settings.machine.wake")}
              </Button>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}
