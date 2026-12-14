import { createSignal, Show } from "solid-js";
import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Lock from "lucide-solid/icons/lock";
import Square from "lucide-solid/icons/square";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { CuaMark } from "../../../../ui/src/toolMarks";
import type { TaskComputerUseControl, TaskComputerUseMode } from "../model/computer-use";

function modeLabel(mode: TaskComputerUseMode): string {
  if (mode === "act") return t("chat.cua.mode_act");
  if (mode === "observe") return t("chat.cua.mode_observe");
  return t("chat.cua.mode_off");
}

export default function ComputerUseToggle(props: {
  control: TaskComputerUseControl;
  disabled?: boolean;
}) {
  const [open, setOpen] = createSignal(false);

  return (
    <Show when={props.control.kind !== "hidden"}>
      <Show
        when={props.control.kind === "ready"}
        fallback={
          <Show when={props.control.kind === "setup_needed"}>
            <Pressable
              disabled={props.disabled}
              data-composer-cua="setup"
              class="flex min-h-8 min-w-0 items-center gap-1 rounded-sm px-1.5 text-xs text-neutral-500 outline-none transition-colors hover:bg-neutral-100 hover:text-neutral-950 disabled:cursor-not-allowed disabled:opacity-60"
              title={t("chat.cua.setup_title")}
              aria-label={t("chat.cua.setup_title")}
              onClick={() => {
                if (props.control.kind === "setup_needed") props.control.onOpenSettings();
              }}
            >
              <CuaMark size={14} />
              <span class="truncate">{t("chat.cua.label")}</span>
            </Pressable>
          </Show>
        }
      >
        {(() => {
          const ready = () => props.control as Extract<TaskComputerUseControl, { kind: "ready" }>;
          const isOn = () => ready().mode !== "off";
          const canAct = () => ready().ceiling === "act";
          const pick = (mode: TaskComputerUseMode) => {
            setOpen(false);
            ready().onSelectMode(mode);
          };

          return (
            <div class="inline-flex min-w-0 items-center" data-composer-cua={ready().mode}>
              <Pressable
                disabled={props.disabled || ready().busy}
                class={cn(
                  "flex min-h-8 min-w-0 items-center gap-1 rounded-l-sm px-1.5 text-xs outline-none transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-60",
                  !canAct() && !ready().active && "rounded-r-sm",
                  isOn()
                    ? ready().mode === "act"
                      ? "bg-warning/15 font-medium text-warning-strong"
                      : "bg-info/15 font-medium text-info-strong"
                    : "text-neutral-500 hover:text-neutral-950",
                )}
                title={
                  ready().lockedByOtherTask
                    ? t("chat.cua.locked_other_task")
                    : t("chat.cua.toggle_aria", { mode: modeLabel(ready().mode) })
                }
                aria-pressed={isOn()}
                aria-label={t("chat.cua.toggle_aria", { mode: modeLabel(ready().mode) })}
                onClick={() => ready().onToggle()}
              >
                <CuaMark size={14} />
                <span class="truncate">
                  {ready().lockedByOtherTask
                    ? t("chat.cua.busy_other")
                    : isOn()
                      ? modeLabel(ready().mode)
                      : t("chat.cua.label")}
                </span>
                <Show when={ready().lockedByOtherTask}>
                  <Lock size={11} class="shrink-0" aria-hidden="true" />
                </Show>
              </Pressable>

              <Show when={canAct() || ready().active}>
                <Popover open={open()} onOpenChange={setOpen}>
                  <PopoverTrigger
                    as={(triggerProps: object) => (
                      <Pressable
                        {...triggerProps}
                        disabled={props.disabled || ready().busy}
                        class={cn(
                          "flex min-h-8 items-center justify-center rounded-r-sm px-1 text-xs outline-none transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-60",
                          isOn()
                            ? ready().mode === "act"
                              ? "bg-warning/15 text-warning-strong"
                              : "bg-info/15 text-info-strong"
                            : "text-neutral-500 hover:text-neutral-950",
                        )}
                        aria-label={t("chat.cua.menu_aria")}
                      >
                        <ChevronDown size={12} aria-hidden="true" />
                      </Pressable>
                    )}
                  />
                  <PopoverContent class="w-56 p-1">
                    <div role="listbox" aria-label={t("chat.cua.menu_aria")} class="grid gap-0.5">
                      <Show when={ready().lockedByOtherTask}>
                        <p class="m-0 px-2 py-1 text-caption text-warning-strong">
                          {t("chat.cua.locked_other_task")}
                        </p>
                      </Show>
                      {(["off", "observe", "act"] as const).map((option) => {
                        const blockedByCeiling = () => option === "act" && !canAct();
                        return (
                          <Pressable
                            role="option"
                            aria-selected={ready().mode === option}
                            disabled={blockedByCeiling()}
                            class={cn(
                              "grid w-full grid-cols-[16px_minmax(0,1fr)] items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-neutral-950 outline-none",
                              !blockedByCeiling() && "hover:bg-surface-muted",
                              blockedByCeiling() && "cursor-not-allowed opacity-50",
                            )}
                            onClick={() => {
                              if (!blockedByCeiling()) pick(option);
                            }}
                          >
                            <span class="text-primary">
                              <Show when={ready().mode === option}>
                                <Check size={14} aria-hidden="true" />
                              </Show>
                            </span>
                            <span class="truncate">{modeLabel(option)}</span>
                          </Pressable>
                        );
                      })}
                      <Show when={ready().active && ready().onStop}>
                        <div class="mt-1 border-t border-border pt-1">
                          <Pressable
                            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm font-medium text-error-strong outline-none hover:bg-surface-muted"
                            onClick={() => {
                              setOpen(false);
                              ready().onStop?.();
                            }}
                          >
                            <Square size={12} aria-hidden="true" />
                            <span>{t("chat.cua.stop_now")}</span>
                          </Pressable>
                        </div>
                      </Show>
                    </div>
                  </PopoverContent>
                </Popover>
              </Show>
            </div>
          );
        })()}
      </Show>
    </Show>
  );
}
