import { createMemo, For, Show } from "solid-js";
import Check from "lucide-solid/icons/check";
import Copy from "lucide-solid/icons/copy";
import ExternalLinkIcon from "lucide-solid/icons/external-link";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import { createCopied } from "../../../../host/src/clipboard";
import type { ComputerUseStore } from "../../../../session/src/computer-use";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsBlock, SettingsRow } from "../../../../ui/src/SettingsLayout";
import { missingMacPermissions } from "../model/computer-use-port";

function missingBadge(value: boolean | null) {
  if (value === false) {
    return <Badge tone="warning">{t("settings.computer_use.permission_missing")}</Badge>;
  }
  return <Badge tone="neutral">{t("settings.computer_use.permission_unknown")}</Badge>;
}

/**
 * Muestra únicamente los permisos de macOS que falten o estén pendientes cuando
 * Control de pantalla está encendido. Si ambos están concedidos, no pinta nada.
 */
export default function ComputerUseMacPermissions(props: { store: ComputerUseStore }) {
  const store = () => props.store;
  const busy = () => store().busy().readiness;
  const missing = createMemo(() =>
    missingMacPermissions(store().enabledOnMachine(), store().readiness()),
  );

  return (
    <Show when={missing().anyMissing}>
      <SettingsBlock data-cua-mac-permissions="">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-sm font-medium text-neutral-950">
            {t("settings.computer_use.permissions_section")}
          </span>
          <Button
            variant="outline"
            size="compact"
            disabled={busy()}
            onClick={() => void store().checkReadiness(true)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {busy()
              ? t("settings.computer_use.rechecking")
              : t("settings.computer_use.recheck")}
          </Button>
        </div>

        <Show when={missing().screenRecordingMissing}>
          <SettingsRow
            class="py-2.5"
            label={
              <span class="flex flex-wrap items-center gap-2">
                <span>{t("settings.computer_use.screen_recording_label")}</span>
                {missingBadge(missing().screenRecording)}
              </span>
            }
            description={t("settings.computer_use.screen_recording_status")}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void store().openPrivacyPane("screen_capture")}
            >
              <ExternalLinkIcon size={13} aria-hidden="true" />
              {t("settings.computer_use.open_system_settings")}
            </Button>
          </SettingsRow>
        </Show>

        <Show when={missing().accessibilityMissing}>
          <SettingsRow
            class="py-2.5"
            label={
              <span class="flex flex-wrap items-center gap-2">
                <span>{t("settings.computer_use.accessibility_label")}</span>
                {missingBadge(missing().accessibility)}
              </span>
            }
            description={t("settings.computer_use.accessibility_status")}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void store().openPrivacyPane("accessibility")}
            >
              <ExternalLinkIcon size={13} aria-hidden="true" />
              {t("settings.computer_use.open_system_settings")}
            </Button>
          </SettingsRow>
        </Show>
      </SettingsBlock>
    </Show>
  );
}

/** Diagnóstico técnico (solo dentro del desplegable Avanzado). */
export function ComputerUseDiagnostics(props: { store: ComputerUseStore }) {
  const store = () => props.store;
  const readiness = () => store().readiness();
  const busy = () => store().busy().readiness;
  const resetCopy = createCopied();
  const identity = () => readiness()?.identity ?? null;
  const resetCommand = () => readiness()?.reset_command ?? null;

  return (
    <div class="grid min-w-0 gap-2.5 border-t border-border pt-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="m-0 text-sm font-semibold text-neutral-950">
          {t("settings.computer_use.diagnostics_title")}
        </h4>
        <Button
          variant="outline"
          size="compact"
          disabled={busy()}
          onClick={() => void store().checkReadiness(true)}
        >
          <RefreshCw size={13} aria-hidden="true" />
          {busy()
            ? t("settings.computer_use.rechecking")
            : t("settings.computer_use.recheck")}
        </Button>
      </div>

      <Show when={readiness()?.session_state.screen_locked || readiness()?.session_state.secure_input}>
        <div class="flex flex-wrap items-center gap-2 text-xs text-warning-strong">
          <Show when={readiness()?.session_state.screen_locked}>
            <Badge tone="warning">{t("settings.computer_use.screen_locked_badge")}</Badge>
          </Show>
          <Show when={readiness()?.session_state.secure_input}>
            <Badge tone="warning">{t("settings.computer_use.secure_input_badge")}</Badge>
          </Show>
        </div>
      </Show>

      <div
        data-cua-diagnostics=""
        class="grid gap-2.5 rounded-md border border-border bg-surface-muted p-3 font-mono text-caption text-neutral-700"
      >
        <Show
          when={identity()}
          fallback={
            <span class="font-sans text-xs text-neutral-500">
              {t("settings.computer_use.diagnostics_empty")}
            </span>
          }
        >
          {(info) => (
            <dl class="m-0 grid gap-1.5">
              <div class="grid gap-0.5">
                <dt class="font-sans text-caption text-neutral-500">
                  {t("settings.computer_use.diag_binary")}
                </dt>
                <dd class="m-0 break-all text-neutral-950">{info().binary_path}</dd>
              </div>
              <Show when={info().bundle_id}>
                {(bundleId) => (
                  <div class="grid gap-0.5">
                    <dt class="font-sans text-caption text-neutral-500">
                      {t("settings.computer_use.diag_bundle_id")}
                    </dt>
                    <dd class="m-0 break-all text-neutral-950">{bundleId()}</dd>
                  </div>
                )}
              </Show>
              <div class="grid gap-0.5">
                <dt class="font-sans text-caption text-neutral-500">
                  {t("settings.computer_use.diag_signing")}
                </dt>
                <dd class="m-0 text-neutral-950">
                  {info().signing_status}
                  <Show when={info().team_id}>
                    {(teamId) => ` · ${teamId()}`}
                  </Show>
                </dd>
              </div>
              <Show when={info().duplicate_registrations.length > 0}>
                <div class="grid gap-0.5">
                  <dt class="font-sans text-caption text-warning-strong">
                    {t("settings.computer_use.diag_duplicates")}
                  </dt>
                  <dd class="m-0 grid gap-1">
                    <For each={info().duplicate_registrations}>
                      {(dup) => <span class="break-all text-warning-strong">{dup}</span>}
                    </For>
                  </dd>
                </div>
              </Show>
            </dl>
          )}
        </Show>

        <Show when={resetCommand()}>
          {(cmd) => (
            <div class="grid gap-1.5 border-t border-border pt-2.5">
              <span class="font-sans text-caption text-neutral-500">
                {t("settings.computer_use.reset_command_label")}
              </span>
              <div class="flex items-center justify-between gap-2 rounded-sm border border-border bg-surface px-2.5 py-2">
                <code class="min-w-0 flex-1 break-all font-mono text-caption text-neutral-950">
                  {cmd()}
                </code>
                <Button
                  variant="outline"
                  size="compact"
                  onClick={() => void resetCopy.copy(cmd())}
                >
                  <Show
                    when={resetCopy.copied()}
                    fallback={<Copy size={12} aria-hidden="true" />}
                  >
                    <Check size={12} aria-hidden="true" />
                  </Show>
                  {resetCopy.copied()
                    ? t("settings.computer_use.copied")
                    : t("settings.computer_use.copy")}
                </Button>
              </div>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
