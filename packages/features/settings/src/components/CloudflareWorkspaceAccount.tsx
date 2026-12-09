/**
 * Cuenta de Cloudflare fijada en el motor para el workspace actual.
 * Solo se renderiza si el motor conectado expone `cloudflare_account_status`.
 */
import { createEffect, createSignal, For, on, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { detalleDe, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Input } from "../../../../ui/src/Input";
import { Select } from "../../../../ui/src/Select";
import { t } from "../../../../ui/src/lib/i18n";
import {
  cloudflareAccountOptions,
  isCloudflareEngineCacheStale,
  isValidCloudflareAccountId,
  pinnedCloudflareAccountLabel,
} from "../model/connectors";
import {
  type CloudflareEngineStatus,
  invalidateCloudflareEngineAccount,
  readCloudflareEngineStatus,
  selectCloudflareEngineAccount,
} from "../queries/cloudflare";
import type { MaquinasDeAjustes } from "../model/machines-port";
import { isCalmMachinePhase } from "../model/settings-machine-state";
import { ensureMachineReady, onMachineReady, useSettingsMachinePhase } from "../queries/machine-ready";
import { MachineOfflineBanner } from "./MachineOfflineBanner";

export function CloudflareWorkspaceAccount(props: { connectedSince?: string | null; syncVersion?: number; maquinas?: MaquinasDeAjustes }) {
  const machinePhase = useSettingsMachinePhase(() => props.maquinas);
  const [status, setStatus] = createSignal<CloudflareEngineStatus | null>(null);
  const [value, setValue] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  let generation = 0;

  async function load(allowStaleRefresh = true) {
    const mine = ++generation;
    let next = await readCloudflareEngineStatus();
    if (mine !== generation) return;
    if (allowStaleRefresh && isCloudflareEngineCacheStale(props.connectedSince, next)) {
      await invalidateCloudflareEngineAccount();
      next = await readCloudflareEngineStatus();
      if (mine !== generation) return;
    }
    setStatus(next);
    if (!next) return;
    setValue(next.account_id ?? next.accounts?.[0]?.id ?? "");
    if (next.account_id) setEditing(false);
  }

  createEffect(
    on(
      () => props.syncVersion ?? 0,
      () => {
        void load();
      },
    ),
  );

  onMachineReady(() => props.maquinas, () => {
    setFailure(null);
    void load();
  });

  async function save(e: Event) {
    e.preventDefault();
    const id = value().trim();
    if (!isValidCloudflareAccountId(id) || saving()) return;
    setSaving(true);
    setFailure(null);
    try {
      await ensureMachineReady(props.maquinas);
      await selectCloudflareEngineAccount(id);
      await load(false);
      setEditing(false);
    } catch (err) {
      setFailure({
        what: t("settings.connectors.cloudflare.workspace_account.save_failed"),
        detail: detalleDe(err),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Show
      when={status()}
      fallback={
        <Show when={isCalmMachinePhase(machinePhase())}>
          <div class="border-b border-border py-3">
            <MachineOfflineBanner maquinas={props.maquinas} />
          </div>
        </Show>
      }
    >
      {(s) => {
        const accounts = () => s().accounts ?? [];
        const pinnedId = () => s().account_id;
        const fallbackLabel = () => t("settings.connectors.cloudflare.workspace_account.selected");
        const accountOptions = () => cloudflareAccountOptions(accounts(), fallbackLabel());
        const pinnedLabel = () => pinnedCloudflareAccountLabel(pinnedId(), accounts(), fallbackLabel());

        return (
          <div class="grid gap-2 border-b border-border py-3" data-cloudflare-workspace-account="">
            <div class="flex items-center justify-between gap-2">
              <p class="m-0 text-caption font-medium uppercase tracking-wide text-neutral-500">
                {t("settings.connectors.cloudflare.workspace_account.title")}
              </p>
              <Badge tone={pinnedId() ? "success" : "warning"}>
                {pinnedId()
                  ? t("settings.connectors.cloudflare.workspace_account.active")
                  : t("settings.connectors.cloudflare.workspace_account.missing")}
              </Badge>
            </div>

            <Show
              when={!pinnedId() || editing()}
              fallback={
                <div class="flex min-w-0 items-center justify-between gap-2">
                  <span class="min-w-0 truncate text-ui text-neutral-950">{pinnedLabel()}</span>
                  <Button
                    variant="secondary"
                    size="compact"
                    onClick={() => {
                      setValue(pinnedId() ?? accounts()[0]?.id ?? "");
                      setFailure(null);
                      setEditing(true);
                    }}
                  >
                    {t("settings.connectors.cloudflare.workspace_account.change")}
                  </Button>
                </div>
              }
            >
              <form class="grid gap-2" onSubmit={(e) => void save(e)}>
                <div class="flex items-center gap-2">
                  <Show
                    when={accounts().length > 0}
                    fallback={
                      <Input
                        class="min-w-0 flex-1"
                        aria-label={t("settings.connectors.cloudflare.workspace_account.field")}
                        placeholder={t("settings.connectors.cloudflare.workspace_account.placeholder")}
                        value={value()}
                        onInput={(e) => setValue(e.currentTarget.value)}
                      />
                    }
                  >
                    <Select
                      class="min-w-0 flex-1"
                      aria-label={t("settings.connectors.cloudflare.workspace_account.field")}
                      value={value()}
                      onChange={(e) => setValue(e.currentTarget.value)}
                    >
                      <For each={accountOptions()}>
                        {(acc) => <option value={acc.id}>{acc.label}</option>}
                      </For>
                    </Select>
                  </Show>
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    disabled={saving() || !isValidCloudflareAccountId(value())}
                  >
                    {t("settings.connectors.cloudflare.workspace_account.save")}
                  </Button>
                  <Show when={pinnedId()}>
                    <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
                      {t("settings.connectors.cancel")}
                    </Button>
                  </Show>
                </div>
                <Show when={accounts().length === 0}>
                  <p class="m-0 text-caption text-neutral-500">
                    {t("settings.connectors.cloudflare.workspace_account.help")}
                  </p>
                </Show>
              </form>
            </Show>

            <Show when={!s().connected && s().error}>
              {(errCode) => (
                <p class="m-0 text-xs text-warning-strong" role="status">
                  {t("settings.connectors.cloudflare.workspace_account.engine_error", { code: errCode() })}
                </p>
              )}
            </Show>
            <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
          </div>
        );
      }}
    </Show>
  );
}
