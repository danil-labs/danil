import { createMemo, createSignal, onMount, Show } from "solid-js";
import AlertTriangle from "lucide-solid/icons/triangle-alert";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import {
  DEFAULT_MACHINE_POLICY,
  type MachinePolicy,
} from "../../../../engine-client/src/computerUse";
import type { ComputerUseStore } from "../../../../session/src/computer-use";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import "../../../../ui/src/locales/settingsPhrases";
import { Pressable } from "../../../../ui/src/Pressable";
import {
  SettingsBlock,
  SettingsRow,
  SettingsSection,
} from "../../../../ui/src/SettingsLayout";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Toggle } from "../../../../ui/src/Toggle";
import { applyObserveOnlyToggle } from "../model/computer-use-port";
import ComputerUseMacPermissions, {
  ComputerUseDiagnostics,
} from "./ComputerUseMacPermissions";
import ComputerUsePolicy from "./ComputerUsePolicy";

export default function ComputerUse(props: {
  store: ComputerUseStore;
  workspace: string | null;
}) {
  const store = () => props.store;
  const [advancedOpen, setAdvancedOpen] = createSignal(false);

  onMount(() => {
    void store().refresh({ includeReadiness: true });
  });

  const policy = createMemo<MachinePolicy>(
    () => store().policyView()?.policy ?? DEFAULT_MACHINE_POLICY,
  );
  const integration = () => store().integration();
  const unsupportedEngine = () => store().engineSupport() === "unsupported_engine";
  const killSwitch = () => store().killSwitch();
  const busy = () => store().busy();
  const installing = () => busy().install || Boolean(integration()?.installing);
  const shortcut = () =>
    killSwitch()?.shortcut || store().runtime()?.kill_switch_shortcut || "Cmd+Shift+Esc";

  const toggleObserveOnly = (observeOnly: boolean) => {
    const next = applyObserveOnlyToggle(store().policyView(), observeOnly);
    if (!next) return;
    void store().savePolicy(next);
  };

  return (
    <SettingsSection
      data-settings-computer-use=""
      title={t("settings.computer_use.section_title")}
    >
      <Show when={unsupportedEngine()}>
        <SettingsBlock>
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted px-3.5 py-3">
            <div class="grid gap-1">
              <p class="m-0 text-sm font-medium text-neutral-950">
                {t("settings.computer_use.unsupported_title")}
              </p>
              <p class="m-0 text-ui text-neutral-500">
                {t("settings.computer_use.unsupported_status")}{" "}
                {t("settings.computer_use.unsupported_action")}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy().refresh}
              onClick={() => void store().refresh({ includeReadiness: true })}
            >
              {t("settings.computer_use.retry")}
            </Button>
          </div>
        </SettingsBlock>
      </Show>

      <Show when={!unsupportedEngine()}>
        <Show when={killSwitch()?.conflict}>
          <SettingsBlock>
            <div
              role="alert"
              data-cua-killswitch-conflict=""
              class="flex items-start gap-2.5 rounded-md border border-warning-strong/40 bg-warning/10 px-3.5 py-3 text-ui text-neutral-950"
            >
              <AlertTriangle size={16} class="mt-0.5 shrink-0 text-warning-strong" aria-hidden="true" />
              <div class="grid min-w-0 gap-1">
                <p class="m-0 font-medium">
                  {t("settings.computer_use.killswitch_conflict_title", {
                    shortcut: shortcut(),
                  })}
                </p>
                <p class="m-0 text-xs text-neutral-600">
                  {t("settings.computer_use.killswitch_conflict_fallback")}
                </p>
                <Show when={killSwitch()?.detail}>
                  {(detail) => (
                    <p class="m-0 break-words font-mono text-caption text-neutral-500">{detail()}</p>
                  )}
                </Show>
              </div>
            </div>
          </SettingsBlock>
        </Show>

        <Show when={store().error()}>
          {(err) => (
            <SettingsBlock>
              <StatusNote
                status={{
                  code: store().errorCode() ?? "cua_error",
                  clase: "error",
                  what: err(),
                  detail: err(),
                  reportable: false,
                }}
                text={err()}
                extra={
                  <Button variant="ghost" size="compact" onClick={() => store().clearError()}>
                    {t("settings.computer_use.dismiss")}
                  </Button>
                }
              />
            </SettingsBlock>
          )}
        </Show>

        <SettingsRow
          label={
            <span class="flex flex-wrap items-center gap-2">
              <span>{t("settings.computer_use.section_title")}</span>
              <Show when={installing()}>
                <Badge tone="info">{t("settings.computer_use.installing")}</Badge>
              </Show>
            </span>
          }
          description={
            integration() && !integration()!.supported
              ? t("settings.computer_use.platform_unsupported")
              : t("settings.computer_use.switch_description", { shortcut: shortcut() })
          }
        >
          <Toggle
            checked={store().enabledOnMachine()}
            disabled={
              busy().toggle
              || installing()
              || (busy().refresh && !integration())
              || Boolean(integration() && !integration()!.supported)
            }
            label={t("settings.computer_use.section_title")}
            onChange={(checked) => void store().setMachineEnabled(checked, props.workspace)}
          />
        </SettingsRow>

        <ComputerUseMacPermissions store={store()} />

        <Show when={integration()?.installed}>
          <SettingsBlock>
            <Pressable
              data-cua-advanced-toggle=""
              class="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-medium text-neutral-500 outline-none hover:text-neutral-950 focus:outline-none focus-visible:outline-none"
              aria-expanded={advancedOpen()}
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              <span>{t("settings.computer_use.advanced_title")}</span>
              <Show when={advancedOpen()} fallback={<ChevronRight size={15} aria-hidden="true" />}>
                <ChevronDown size={15} aria-hidden="true" />
              </Show>
            </Pressable>

            <Show when={advancedOpen()}>
              <div data-cua-advanced-content="" class="grid min-w-0 gap-3 pt-1">
                <SettingsRow
                  label={t("settings.computer_use.observe_only_label")}
                  description={t("settings.computer_use.observe_only_description")}
                >
                  <Toggle
                    checked={!policy().allow_act}
                    disabled={busy().policy || busy().refresh || !store().policyView()}
                    label={t("settings.computer_use.observe_only_label")}
                    onChange={(observeOnly) => toggleObserveOnly(observeOnly)}
                  />
                </SettingsRow>

                <ComputerUsePolicy store={store()} />

                <ComputerUseDiagnostics store={store()} />

                <SettingsRow
                  class="border-t border-border pt-3.5"
                  label={
                    <span class="flex flex-wrap items-center gap-2">
                      <span>{t("settings.computer_use.driver_name")}</span>
                      <Show when={integration()?.version}>
                        {(ver) => (
                          <Badge tone="neutral">
                            {t("settings.computer_use.version_badge", { version: ver() })}
                          </Badge>
                        )}
                      </Show>
                      <Show when={integration()?.update_available}>
                        <Badge tone="info">{t("settings.computer_use.update_available")}</Badge>
                      </Show>
                    </span>
                  }
                >
                  <Show when={integration()?.update_available}>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy().install}
                      onClick={() => void store().update()}
                    >
                      {t("settings.computer_use.update")}
                    </Button>
                  </Show>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy().install || store().isActive()}
                    onClick={() => void store().uninstall()}
                  >
                    {t("settings.computer_use.uninstall")}
                  </Button>
                </SettingsRow>
              </div>
            </Show>
          </SettingsBlock>
        </Show>
      </Show>
    </SettingsSection>
  );
}
