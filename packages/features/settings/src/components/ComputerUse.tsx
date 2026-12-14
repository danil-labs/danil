import { createMemo, onMount, Show } from "solid-js";
import AlertTriangle from "lucide-solid/icons/triangle-alert";
import {
  DEFAULT_MACHINE_POLICY,
  type CuaScope,
  type MachinePolicy,
} from "../../../../engine-client/src/computerUse";
import type { ComputerUseStore } from "../../../../session/src/computer-use";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { Select } from "../../../../ui/src/Select";
import {
  SettingsBlock,
  SettingsPanel,
  SettingsRow,
  SettingsSection,
} from "../../../../ui/src/SettingsLayout";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Toggle } from "../../../../ui/src/Toggle";
import { CuaMark } from "../../../../ui/src/toolMarks";
import ComputerUseMacPermissions from "./ComputerUseMacPermissions";
import ComputerUsePolicy from "./ComputerUsePolicy";

export default function ComputerUse(props: {
  store: ComputerUseStore;
  workspace: string | null;
}) {
  const store = () => props.store;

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

  const updateCeiling = (scope: CuaScope) => {
    const current = policy();
    const allowAct = scope === "act";
    const next: MachinePolicy = {
      ...current,
      allow_act: allowAct,
      default_mode: allowAct ? current.default_mode : "observe",
    };
    void store().savePolicy(next);
  };

  const updateDefaultMode = (mode: CuaScope) => {
    const current = policy();
    if (mode === "act" && !current.allow_act) return;
    void store().savePolicy({ ...current, default_mode: mode });
  };

  return (
    <SettingsPanel data-settings-computer-use="">
      <Show when={unsupportedEngine()}>
        <SettingsSection title={t("settings.computer_use.unsupported_title")}>
          <SettingsBlock>
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted px-3.5 py-3">
              <div class="grid gap-1">
                <p class="m-0 text-sm font-medium text-neutral-950">
                  {t("settings.computer_use.unsupported_status")}
                </p>
                <p class="m-0 text-ui text-neutral-500">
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
        </SettingsSection>
      </Show>

      <Show when={!unsupportedEngine()}>
        <Show when={killSwitch()?.conflict}>
          <div
            role="alert"
            data-cua-killswitch-conflict=""
            class="flex items-start gap-2.5 rounded-md border border-warning-strong/40 bg-warning/10 px-3.5 py-3 text-ui text-neutral-950"
          >
            <AlertTriangle size={16} class="mt-0.5 shrink-0 text-warning-strong" aria-hidden="true" />
            <div class="grid min-w-0 gap-1">
              <p class="m-0 font-medium">
                {t("settings.computer_use.killswitch_conflict_title", {
                  shortcut: killSwitch()?.shortcut || "Cmd+Shift+Esc",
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
        </Show>

        <Show when={store().error()}>
          {(err) => (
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
          )}
        </Show>

        <SettingsSection title={t("settings.computer_use.install_section")}>
          <SettingsRow
            lead={
              <span class="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted text-neutral-950">
                <CuaMark size={18} />
              </span>
            }
            label={
              <span class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-neutral-950">
                  {t("settings.computer_use.driver_name")}
                </span>
                <Show when={integration()?.installed}>
                  <Badge tone="success">
                    {integration()?.version
                      ? t("settings.computer_use.version_badge", { version: integration()!.version! })
                      : t("settings.computer_use.installed")}
                  </Badge>
                </Show>
                <Show when={integration() && !integration()!.installed}>
                  <Badge tone="neutral">{t("settings.computer_use.not_installed")}</Badge>
                </Show>
                <Show when={integration()?.update_available}>
                  <Badge tone="info">{t("settings.computer_use.update_available")}</Badge>
                </Show>
              </span>
            }
            description={
              integration() && !integration()!.supported
                ? t("settings.computer_use.platform_unsupported")
                : t("settings.computer_use.on_demand_status")
            }
          >
            <Show when={integration() && !integration()!.installed && integration()!.supported}>
              <Button
                variant="primary"
                size="sm"
                disabled={busy().install || busy().refresh || Boolean(integration()?.installing)}
                onClick={() => void store().install()}
              >
                {busy().install || integration()?.installing
                  ? t("settings.computer_use.installing")
                  : t("settings.computer_use.install")}
              </Button>
            </Show>
            <Show when={integration()?.installed && integration()?.update_available}>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy().install}
                onClick={() => void store().update()}
              >
                {t("settings.computer_use.update")}
              </Button>
            </Show>
            <Show when={integration()?.installed}>
              <Button
                variant="outline"
                size="sm"
                disabled={busy().install || store().isActive()}
                onClick={() => void store().uninstall()}
              >
                {t("settings.computer_use.uninstall")}
              </Button>
            </Show>
          </SettingsRow>

          <Show when={integration()?.installed}>
            <SettingsRow
              label={t("settings.computer_use.enable_label")}
              description={t("settings.computer_use.enable_status")}
            >
              <Toggle
                checked={store().enabledOnMachine()}
                disabled={busy().toggle || busy().install}
                label={t("settings.computer_use.enable_label")}
                onChange={(checked) => void store().setMachineEnabled(checked, props.workspace)}
              />
            </SettingsRow>
          </Show>

          <Show when={integration()?.installed}>
            <SettingsRow
              label={t("settings.computer_use.ceiling_label")}
              description={t("settings.computer_use.ceiling_status")}
            >
              <Select
                aria-label={t("settings.computer_use.ceiling_label")}
                value={policy().allow_act ? "act" : "observe"}
                disabled={busy().policy}
                onChange={(event) => updateCeiling(event.currentTarget.value as CuaScope)}
              >
                <option value="observe">{t("settings.computer_use.scope_observe")}</option>
                <option value="act">{t("settings.computer_use.scope_act")}</option>
              </Select>
            </SettingsRow>
          </Show>

          <Show when={integration()?.installed && policy().allow_act}>
            <SettingsRow
              label={t("settings.computer_use.default_mode_label")}
              description={t("settings.computer_use.default_mode_status")}
            >
              <Select
                aria-label={t("settings.computer_use.default_mode_label")}
                value={policy().default_mode}
                disabled={busy().policy}
                onChange={(event) => updateDefaultMode(event.currentTarget.value as CuaScope)}
              >
                <option value="observe">{t("settings.computer_use.scope_observe")}</option>
                <option value="act">{t("settings.computer_use.scope_act")}</option>
              </Select>
            </SettingsRow>
          </Show>

          <Show when={killSwitch()?.supported}>
            <SettingsRow
              label={t("settings.computer_use.killswitch_label")}
              description={
                killSwitch()?.registered
                  ? t("settings.computer_use.killswitch_active")
                  : t("settings.computer_use.killswitch_inactive")
              }
            >
              <Badge forma="dato" tone={killSwitch()?.conflict ? "warning" : "neutral"}>
                {killSwitch()?.shortcut || "Cmd+Shift+Esc"}
              </Badge>
            </SettingsRow>
          </Show>
        </SettingsSection>

        <Show when={integration()?.installed}>
          <ComputerUseMacPermissions store={store()} />
          <ComputerUsePolicy store={store()} />
        </Show>
      </Show>
    </SettingsPanel>
  );
}
