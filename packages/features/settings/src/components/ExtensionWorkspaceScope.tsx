/**
 * «Disponible en»: en qué workspaces de la organización se puede usar un plugin instalado
 * (`PUT /v1/extensions/{id}/installation/workspaces`, solo admin). «Todos» guarda `null`.
 * El dueño de la conexión no cambia; los agentes de Danil Agents no se filtran por workspace.
 */
import { createSignal, For, onCleanup, Show } from "solid-js";
import { ActionDialog } from "../../../../ui/src/ActionDialog";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { FieldNote } from "../../../../ui/src/Field";
import { t } from "../../../../ui/src/lib/i18n";
import { PluginMark } from "../../../../ui/src/PluginMark.tsx";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { ToggleRow } from "../../../../ui/src/ToggleRow";
import { extensionMarkSource, initialExtensionWorkspaceScope, nextExtensionWorkspaceScope } from "../model/extensions";
import {
  loadExtensionWorkspaceOptions,
  saveExtensionWorkspaces,
  type ExtensionCatalogItem,
  type ExtensionsCallOptions,
  type ExtensionWorkspaceOption,
} from "../queries/extensions";

export function ExtensionWorkspaceScope(props: {
  item: ExtensionCatalogItem;
  name: string;
  activeWorkspaceId: string | null;
  callOptions: () => ExtensionsCallOptions;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const current = props.item.workspace_ids ?? null;
  const [options, setOptions] = createSignal<ExtensionWorkspaceOption[] | null>(null);
  const [loadFailure, setLoadFailure] = createSignal<Failure | null>(null);
  const [all, setAll] = createSignal(current === null);
  const [checked, setChecked] = createSignal<string[]>(current ?? initialExtensionWorkspaceScope(props.activeWorkspaceId) ?? []);
  const [busy, setBusy] = createSignal(false);
  const [empty, setEmpty] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  // IDs guardados que quien administra no ve en su lista: se conservan al guardar.
  const hiddenKept = () => {
    const visible = new Set((options() ?? []).map((o) => o.id));
    return (props.item.workspace_ids ?? []).filter((id) => !visible.has(id));
  };

  async function load() {
    setLoadFailure(null);
    setOptions(null);
    try {
      const rows = await loadExtensionWorkspaceOptions(props.callOptions());
      if (alive) setOptions(rows);
    } catch (error) {
      if (alive) setLoadFailure({ what: t("settings.extensions.workspaces.load_failed"), detail: asFailure(error).detail });
    }
  }
  void load();

  const toggle = (id: string, on: boolean) => {
    setEmpty(false);
    setChecked((prev) => (on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  async function save() {
    const item = props.item;
    if (busy()) return;
    const next = nextExtensionWorkspaceScope(all(), checked(), hiddenKept());
    setFailure(null);
    setEmpty(!next.ok);
    if (!next.ok) return;
    setBusy(true);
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
    <ActionDialog
      open
      onClose={props.onClose}
      busy={busy()}
      lead={<PluginMark source={extensionMarkSource(props.item)} />}
      title={t("settings.extensions.workspaces.dialog_title", { name: props.name })}
      description={t("settings.extensions.workspaces.dialog_summary")}
      onSubmit={() => void save()}
      data-extension-workspaces-dialog=""
      actions={
        <>
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={props.onClose}>
            {t("settings.extensions.action.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={busy() || (!all() && options() === null)}>
            {busy() ? t("settings.extensions.action.working") : t("settings.extensions.workspaces.save")}
          </Button>
        </>
      }
    >
      <div class="grid min-w-0 divide-y divide-border rounded-md border border-border">
        <ToggleRow
          label={t("settings.extensions.workspaces.all")}
          checked={all()}
          disabled={busy()}
          onChange={(value) => {
            setEmpty(false);
            setAll(value);
          }}
          data-extension-workspaces-all=""
        />
        <Show when={!all()}>
          <Show
            when={options()}
            fallback={
              <div class="px-3 py-2.5">
                <Show when={loadFailure()} fallback={<Skeleton filas={3} class="h-6" live />}>
                  {(f) => <StatusNote class="py-0 pr-0" status={{ ...statusFromFailure(f()), action: "retry" }} actions={{ retry: () => void load() }} />}
                </Show>
              </div>
            }
          >
            {(rows) => (
              <ul class="m-0 grid list-none divide-y divide-border p-0" data-extension-workspaces-list="">
                <For each={rows()}>
                  {(row) => (
                    <li data-extension-workspace-option={row.id}>
                      <ToggleRow
                        label={row.name}
                        note={row.id === props.activeWorkspaceId ? t("settings.extensions.workspaces.this_one") : undefined}
                        checked={checked().includes(row.id)}
                        disabled={busy()}
                        onChange={(value) => toggle(row.id, value)}
                      />
                    </li>
                  )}
                </For>
                <Show when={hiddenKept().length > 0}>
                  <li class="px-3 py-2.5 text-xs text-neutral-500">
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
      <FieldNote error={empty() ? t("settings.extensions.workspaces.error_empty") : null} />
      <Show when={failure()}>{(f) => <StatusNote class="py-0 pr-0" status={statusFromFailure(f())} />}</Show>
    </ActionDialog>
  );
}
