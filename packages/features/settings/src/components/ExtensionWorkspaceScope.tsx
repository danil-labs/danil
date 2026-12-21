/**
 * «Disponible en»: en qué workspaces de la organización se puede usar un plugin instalado
 * (`PUT /v1/extensions/{id}/installation/workspaces`, solo admin). «Todos» guarda `null`.
 * El dueño de la conexión no cambia; los agentes de Danil Agents no se filtran por workspace.
 */
import { createEffect, createSignal, For, on, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Toggle } from "../../../../ui/src/Toggle";
import { initialExtensionWorkspaceScope, nextExtensionWorkspaceScope } from "../model/extensions";
import {
  loadExtensionWorkspaceOptions,
  saveExtensionWorkspaces,
  type ExtensionCatalogItem,
  type ExtensionsCallOptions,
  type ExtensionWorkspaceOption,
} from "../queries/extensions";

export function ExtensionWorkspaceScope(props: {
  item: ExtensionCatalogItem | null;
  name: string;
  activeWorkspaceId: string | null;
  callOptions: () => ExtensionsCallOptions;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [options, setOptions] = createSignal<ExtensionWorkspaceOption[] | null>(null);
  const [all, setAll] = createSignal(true);
  const [checked, setChecked] = createSignal<string[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);

  // IDs guardados que quien administra no ve en su lista: se conservan al guardar.
  const hiddenKept = () => {
    const visible = new Set((options() ?? []).map((o) => o.id));
    return (props.item?.workspace_ids ?? []).filter((id) => !visible.has(id));
  };

  createEffect(
    on(
      () => props.item?.id ?? null,
      (id) => {
        setFailure(null);
        setOptions(null);
        if (!id) return;
        const current = props.item?.workspace_ids ?? null;
        setAll(current === null);
        setChecked(current ?? initialExtensionWorkspaceScope(props.activeWorkspaceId) ?? []);
        loadExtensionWorkspaceOptions(props.callOptions())
          .then((rows) => {
            if (props.item?.id === id) setOptions(rows);
          })
          .catch((error) => {
            if (props.item?.id === id) {
              setOptions([]);
              setFailure(asFailure(error));
            }
          });
      },
    ),
  );

  const toggle = (id: string, on: boolean) =>
    setChecked((prev) => (on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));

  const close = () => {
    if (busy()) return;
    props.onClose();
  };

  async function save() {
    const item = props.item;
    if (!item || busy()) return;
    const next = nextExtensionWorkspaceScope(all(), checked(), hiddenKept());
    if (!next.ok) {
      setFailure({ what: t("settings.extensions.workspaces.error_empty"), detail: "empty_selection" });
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await saveExtensionWorkspaces(item.id, next.value, props.callOptions());
      await props.onSaved();
      props.onClose();
    } catch (error) {
      setFailure(asFailure(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(props.item)} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent class="grid max-w-[480px] gap-4" data-extension-workspaces-dialog="">
        <div class="grid gap-1">
          <DialogTitle class="m-0 text-base font-semibold text-neutral-950">
            {t("settings.extensions.workspaces.dialog_title", { name: props.name })}
          </DialogTitle>
          <Dialog.Description class="m-0 text-ui text-neutral-500">
            {t("settings.extensions.workspaces.dialog_summary")}
          </Dialog.Description>
        </div>

        <div class="grid gap-1 rounded-md border border-border">
          <div class="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <span class="text-ui font-medium text-neutral-950">{t("settings.extensions.workspaces.all")}</span>
            <Toggle
              checked={all()}
              label={t("settings.extensions.workspaces.all")}
              disabled={busy()}
              onChange={setAll}
              data-extension-workspaces-all=""
            />
          </div>
          <Show when={!all()}>
            <Show
              when={options()}
              fallback={<p class="m-0 border-t border-border px-3.5 py-2.5 text-xs text-neutral-500">{t("settings.extensions.loading")}</p>}
            >
              {(rows) => (
                <ul class="m-0 grid list-none border-t border-border p-0" data-extension-workspaces-list="">
                  <For each={rows()}>
                    {(row) => (
                      <li class="flex items-center justify-between gap-3 px-3.5 py-2" data-extension-workspace-option={row.id}>
                        <span class="min-w-0 truncate text-ui text-neutral-950">
                          {row.name}
                          <Show when={row.id === props.activeWorkspaceId}>
                            <span class="ml-1.5 text-xs text-neutral-500">{t("settings.extensions.workspaces.this_one")}</span>
                          </Show>
                        </span>
                        <Toggle
                          checked={checked().includes(row.id)}
                          label={row.name}
                          disabled={busy()}
                          onChange={(value) => toggle(row.id, value)}
                        />
                      </li>
                    )}
                  </For>
                  <Show when={hiddenKept().length > 0}>
                    <li class="px-3.5 py-2 text-xs text-neutral-500">
                      {hiddenKept().length === 1
                        ? t("settings.extensions.workspaces.hidden_kept_one")
                        : t("settings.extensions.workspaces.hidden_kept_many", { count: hiddenKept().length })}
                    </li>
                  </Show>
                </ul>
              )}
            </Show>
          </Show>
        </div>

        <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>

        <div class="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={close}>
            {t("settings.extensions.action.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy() || (!all() && options() === null)}
            onClick={() => void save()}
          >
            {busy() ? t("settings.extensions.action.working") : t("settings.extensions.workspaces.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
