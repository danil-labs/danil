import { createMemo, createSignal, For, Show } from "solid-js";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import Copy from "lucide-solid/icons/copy";
import ExternalLinkIcon from "lucide-solid/icons/external-link";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import { createCopied } from "../../../../host/src/clipboard";
import type { ComputerUseStore } from "../../../../session/src/computer-use";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { Pressable } from "../../../../ui/src/Pressable";
import { SettingsBlock, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";

function checkBool(
  direct: boolean | undefined,
  checks: readonly { id: string; status: string }[] | undefined,
  id: string,
): boolean | null {
  if (typeof direct === "boolean") return direct;
  const found = checks?.find((item) => item.id === id);
  if (!found) return null;
  return found.status === "pass";
}

function statusBadge(value: boolean | null) {
  if (value === true) {
    return <Badge tone="success">{t("settings.computer_use.permission_granted")}</Badge>;
  }
  if (value === false) {
    return <Badge tone="warning">{t("settings.computer_use.permission_missing")}</Badge>;
  }
  return <Badge tone="neutral">{t("settings.computer_use.permission_unknown")}</Badge>;
}

export default function ComputerUseMacPermissions(props: { store: ComputerUseStore }) {
  const store = () => props.store;
  const readiness = () => store().readiness();
  const busy = () => store().busy().readiness;
  const [diagOpen, setDiagOpen] = createSignal(false);
  const resetCopy = createCopied();

  const screenRecording = createMemo(() =>
    checkBool(readiness()?.screen_recording, readiness()?.checks, "screen_recording"),
  );
  const accessibility = createMemo(() =>
    checkBool(readiness()?.accessibility, readiness()?.checks, "accessibility"),
  );
  const identity = () => readiness()?.identity ?? null;
  const resetCommand = () => readiness()?.reset_command ?? null;

  return (
    <SettingsSection
      title={t("settings.computer_use.permissions_section")}
      aside={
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
      }
    >
      <SettingsRow
        label={
          <span class="flex flex-wrap items-center gap-2">
            <span>{t("settings.computer_use.screen_recording_label")}</span>
            {statusBadge(screenRecording())}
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

      <SettingsRow
        label={
          <span class="flex flex-wrap items-center gap-2">
            <span>{t("settings.computer_use.accessibility_label")}</span>
            {statusBadge(accessibility())}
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

      <Show when={readiness()?.session_state.screen_locked || readiness()?.session_state.secure_input}>
        <SettingsBlock>
          <div class="flex flex-wrap items-center gap-2 text-xs text-warning-strong">
            <Show when={readiness()?.session_state.screen_locked}>
              <Badge tone="warning">{t("settings.computer_use.screen_locked_badge")}</Badge>
            </Show>
            <Show when={readiness()?.session_state.secure_input}>
              <Badge tone="warning">{t("settings.computer_use.secure_input_badge")}</Badge>
            </Show>
          </div>
        </SettingsBlock>
      </Show>

      <SettingsBlock>
        <Pressable
          class="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-sm font-medium text-neutral-950 outline-none hover:text-neutral-700"
          aria-expanded={diagOpen()}
          onClick={() => setDiagOpen((open) => !open)}
        >
          <span>{t("settings.computer_use.diagnostics_title")}</span>
          <Show when={diagOpen()} fallback={<ChevronRight size={15} aria-hidden="true" />}>
            <ChevronDown size={15} aria-hidden="true" />
          </Show>
        </Pressable>

        <Show when={diagOpen()}>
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
        </Show>
      </SettingsBlock>
    </SettingsSection>
  );
}
