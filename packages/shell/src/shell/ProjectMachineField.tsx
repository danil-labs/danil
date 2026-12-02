import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import { createSignal, For, Show } from "solid-js";
import {
  type Machine,
  machineName,
  unavailable,
  wakesOf,
} from "../../../features/machines/src/queries/store";
import { t } from "../../../ui/src/lib/i18n";
import { MachineIcon } from "../../../ui/src/MachineIcon";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { SignalDot } from "../../../ui/src/SignalDot";

/**
 * Machine selector field inside New/Edit Workspace Project dialog.
 * Renders whenever at least one machine is available (both Desktop and Web),
 * styled consistently with `MachinePicker.tsx` and Danil's monochrome palette.
 */
export function ProjectMachineField(props: {
  options: Machine[];
  allMachines: Machine[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const chosen = () =>
    props.options.find((m) => m.id === props.selectedId) ?? props.options[0] ?? null;
  const labelOf = (m: Machine) => machineName(m.id, m.local);
  const unlinkedReason = (m: Machine) =>
    unavailable(m, undefined, props.allMachines) === "workspace"
      ? {
          label: t("shell.machines.unlinked"),
          hint: t("shell.machines.unlinked_hint", { name: labelOf(m) }),
        }
      : null;

  return (
    <Show when={props.options.length > 0}>
      <div class="grid gap-1.5" data-project-machine-field="">
        <span class="text-caption font-medium text-neutral-500">
          {t("shell.machines.label")}
        </span>
        <Popover
          open={open()}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) props.onOpen?.();
          }}
          placement="bottom-start"
          gutter={4}
        >
          <PopoverTrigger
            data-project-machine-trigger=""
            aria-label={t("shell.machines.label")}
            class="flex h-9 w-full items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-left text-ui text-neutral-950 transition-colors hover:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Show when={chosen()}>
              {(m) => (
                <>
                  <MachineIcon wakes={wakesOf(m())} size={13} />
                  <SignalDot tone={m().on ? "success" : "off"} />
                  <span class="min-w-0 flex-1 truncate">{labelOf(m())}</span>
                  <span class="shrink-0 text-2xs text-neutral-500">
                    {m().on ? t("shell.machines.on") : t("shell.machines.off")}
                  </span>
                </>
              )}
            </Show>
            <ChevronDown size={13} class="shrink-0 text-neutral-500" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent class="w-[320px] overflow-hidden p-0 text-caption text-neutral-500 shadow-lg">
            <p class="m-0 border-b border-border px-2.5 py-1.5">{t("shell.machines.label")}</p>
            <div class="py-1">
              <For each={props.options}>
                {(m) => {
                  const reason = () => unlinkedReason(m);
                  const selected = () => chosen()?.id === m.id;
                  return (
                    <Pressable
                      class={`${ITEM_DE_MENU} flex items-center gap-2 disabled:opacity-50`}
                      data-project-machine-option={m.id}
                      disabled={Boolean(reason())}
                      title={reason()?.hint}
                      onClick={() => {
                        props.onSelect(m.id);
                        setOpen(false);
                      }}
                    >
                      <MachineIcon wakes={wakesOf(m)} size={12} />
                      <SignalDot tone={m.on ? "success" : "off"} />
                      <span class="min-w-0 flex-1 truncate">{labelOf(m)}</span>
                      <span class="shrink-0 text-2xs">
                        {reason()?.label ?? (m.on ? t("shell.machines.on") : t("shell.machines.off"))}
                      </span>
                      <span class="flex w-3 shrink-0">
                        <Show when={selected()}>
                          <Check size={12} aria-hidden="true" />
                        </Show>
                      </span>
                    </Pressable>
                  );
                }}
              </For>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </Show>
  );
}
