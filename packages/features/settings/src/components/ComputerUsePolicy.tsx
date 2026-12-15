import { createMemo, createSignal, For, Show } from "solid-js";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronRight from "lucide-solid/icons/chevron-right";
import Lock from "lucide-solid/icons/lock";
import Plus from "lucide-solid/icons/plus";
import X from "lucide-solid/icons/x";
import {
  DEFAULT_MACHINE_POLICY,
  type AppPolicyMode,
  type MachinePolicy,
} from "../../../../engine-client/src/computerUse";
import type { ComputerUseStore } from "../../../../session/src/computer-use";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { Pressable } from "../../../../ui/src/Pressable";
import { Select } from "../../../../ui/src/Select";
import { SettingsBlock, SettingsRow } from "../../../../ui/src/SettingsLayout";
import { looksLikeInternalBinaryPath } from "../model/computer-use-port";

export { looksLikeInternalBinaryPath };

function addNormalized(list: readonly string[], candidate: string): string[] | null {
  const clean = candidate.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (list.some((item) => item.toLowerCase() === lower)) return null;
  return [...list, clean];
}

export default function ComputerUsePolicy(props: { store: ComputerUseStore }) {
  const store = () => props.store;
  const policy = createMemo<MachinePolicy>(
    () => store().policyView()?.policy ?? DEFAULT_MACHINE_POLICY,
  );
  const builtin = createMemo(() => store().policyView()?.builtin_blocked_apps ?? []);
  const busy = () => store().busy().policy;
  const controlsDisabled = () => busy() || store().busy().refresh || !store().policyView();

  const [blockedDraft, setBlockedDraft] = createSignal("");
  const [allowedDraft, setAllowedDraft] = createSignal("");
  const [capa0Open, setCapa0Open] = createSignal(false);

  const blockedPathWarn = createMemo(() => looksLikeInternalBinaryPath(blockedDraft()));
  const allowedPathWarn = createMemo(() => looksLikeInternalBinaryPath(allowedDraft()));

  const save = (next: MachinePolicy): Promise<boolean> => {
    if (!store().policyView()) return Promise.resolve(false);
    return store().savePolicy(next);
  };

  const setAppMode = (appMode: AppPolicyMode) => {
    void save({ ...policy(), app_mode: appMode });
  };

  const addBlocked = async () => {
    if (controlsDisabled() || blockedPathWarn()) return;
    const next = addNormalized(policy().blocked_apps, blockedDraft());
    if (!next) return;
    if (await save({ ...policy(), blocked_apps: next })) {
      setBlockedDraft("");
    }
  };

  const removeBlocked = (entry: string) => {
    if (controlsDisabled()) return;
    void save({
      ...policy(),
      blocked_apps: policy().blocked_apps.filter((item) => item !== entry),
    });
  };

  const addAllowed = async () => {
    if (controlsDisabled() || allowedPathWarn()) return;
    const next = addNormalized(policy().allowed_apps, allowedDraft());
    if (!next) return;
    if (await save({ ...policy(), allowed_apps: next })) {
      setAllowedDraft("");
    }
  };

  const removeAllowed = (entry: string) => {
    if (controlsDisabled()) return;
    void save({
      ...policy(),
      allowed_apps: policy().allowed_apps.filter((item) => item !== entry),
    });
  };

  return (
    <div class="grid min-w-0 gap-0.5 border-t border-border pt-3">
      <h4 class="m-0 text-sm font-semibold text-neutral-950">
        {t("settings.computer_use.policy_section")}
      </h4>
      <SettingsRow
        label={t("settings.computer_use.app_mode_label")}
        description={t("settings.computer_use.app_mode_status")}
      >
        <Select
          aria-label={t("settings.computer_use.app_mode_label")}
          value={policy().app_mode}
          disabled={controlsDisabled()}
          onChange={(event) => setAppMode(event.currentTarget.value as AppPolicyMode)}
        >
          <option value="denylist_only">{t("settings.computer_use.app_mode_denylist")}</option>
          <option value="allowlist_only">{t("settings.computer_use.app_mode_allowlist")}</option>
        </Select>
      </SettingsRow>

      <Show when={policy().app_mode === "allowlist_only"}>
        <SettingsBlock>
          <div class="grid gap-1">
            <span class="text-sm font-medium text-neutral-950">
              {t("settings.computer_use.allowed_apps_label")}
            </span>
            <span class="text-xs text-neutral-500">
              {t("settings.computer_use.bundle_id_format")}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <Input
              value={allowedDraft()}
              placeholder={t("settings.computer_use.app_placeholder")}
              disabled={controlsDisabled()}
              onInput={(event) => setAllowedDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void addAllowed();
                }
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={controlsDisabled() || !allowedDraft().trim() || allowedPathWarn()}
              onClick={() => void addAllowed()}
            >
              <Plus size={14} aria-hidden="true" />
              {t("settings.computer_use.add_app")}
            </Button>
          </div>
          <Show when={allowedPathWarn()}>
            <p class="m-0 text-xs text-warning-strong">
              {t("settings.computer_use.binary_path_warning")}
            </p>
          </Show>
          <div class="flex flex-wrap gap-1.5">
            <For each={policy().allowed_apps}>
              {(entry) => (
                <Badge forma="dato" tone="neutral" class="gap-1">
                  <span>{entry}</span>
                  <Pressable
                    class="inline-flex size-4 items-center justify-center rounded-sm text-neutral-500 outline-none hover:text-neutral-950"
                    aria-label={t("settings.computer_use.remove_app", { app: entry })}
                    disabled={controlsDisabled()}
                    onClick={() => removeAllowed(entry)}
                  >
                    <X size={11} aria-hidden="true" />
                  </Pressable>
                </Badge>
              )}
            </For>
            <Show when={policy().allowed_apps.length === 0}>
              <span class="text-xs text-neutral-500">
                {t("settings.computer_use.allowed_empty")}
              </span>
            </Show>
          </div>
        </SettingsBlock>
      </Show>

      <SettingsBlock>
        <div class="grid gap-1">
          <span class="text-sm font-medium text-neutral-950">
            {t("settings.computer_use.blocked_apps_label")}
          </span>
          <span class="text-xs text-neutral-500">
            {t("settings.computer_use.bundle_id_format")}
          </span>
        </div>
        <div class="flex items-center gap-2">
          <Input
            value={blockedDraft()}
            placeholder={t("settings.computer_use.app_placeholder")}
            disabled={controlsDisabled()}
            onInput={(event) => setBlockedDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void addBlocked();
              }
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={controlsDisabled() || !blockedDraft().trim() || blockedPathWarn()}
            onClick={() => void addBlocked()}
          >
            <Plus size={14} aria-hidden="true" />
            {t("settings.computer_use.add_app")}
          </Button>
        </div>
        <Show when={blockedPathWarn()}>
          <p class="m-0 text-xs text-warning-strong">
            {t("settings.computer_use.binary_path_warning")}
          </p>
        </Show>
        <div class="flex flex-wrap gap-1.5">
          <For each={policy().blocked_apps}>
            {(entry) => (
              <Badge forma="dato" tone="neutral" class="gap-1">
                <span>{entry}</span>
                <Pressable
                  class="inline-flex size-4 items-center justify-center rounded-sm text-neutral-500 outline-none hover:text-neutral-950"
                  aria-label={t("settings.computer_use.remove_app", { app: entry })}
                  disabled={controlsDisabled()}
                  onClick={() => removeBlocked(entry)}
                >
                  <X size={11} aria-hidden="true" />
                </Pressable>
              </Badge>
            )}
          </For>
          <Show when={policy().blocked_apps.length === 0}>
            <span class="text-xs text-neutral-500">
              {t("settings.computer_use.blocked_empty")}
            </span>
          </Show>
        </div>
      </SettingsBlock>

      <SettingsBlock>
        <Pressable
          class="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-sm font-medium text-neutral-950 outline-none hover:text-neutral-700"
          aria-expanded={capa0Open()}
          onClick={() => setCapa0Open((open) => !open)}
        >
          <span class="flex items-center gap-2">
            <Lock size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
            <span>{t("settings.computer_use.builtin_blocked_title")}</span>
            <Badge forma="dato" tone="neutral">
              {builtin().length}
            </Badge>
          </span>
          <Show when={capa0Open()} fallback={<ChevronRight size={15} aria-hidden="true" />}>
            <ChevronDown size={15} aria-hidden="true" />
          </Show>
        </Pressable>
        <Show when={capa0Open()}>
          <div class="grid gap-1.5 rounded-md border border-border bg-surface-muted p-3">
            <For each={builtin()}>
              {(entry) => (
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span class="font-mono text-neutral-950">{entry.id}</span>
                  <span class="flex items-center gap-1.5">
                    <Badge forma="dato" tone="neutral">{entry.category}</Badge>
                    <Show when={entry.act_only}>
                      <Badge forma="dato" tone="warning">
                        {t("settings.computer_use.scope_act")}
                      </Badge>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </SettingsBlock>
    </div>
  );
}
