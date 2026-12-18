import ArrowUp from "lucide-solid/icons/arrow-up";
import Square from "lucide-solid/icons/square";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { Show } from "solid-js";
import { t } from "../../../../../ui/src/lib/i18n";
import { cn } from "../../../../../ui/src/lib/utils";
import { Pressable } from "../../../../../ui/src/Pressable";

export type ComposerConnectAction = {
  label: string;
  tooltip?: string;
  onConnect: () => void;
};

/** A draft is submitted to the existing sender; busy never grants direct runtime admission. */
export function ComposerAction(props: {
  busy: boolean;
  stopping: boolean;
  hasMessage: boolean;
  canSend: boolean;
  connectAccount?: ComposerConnectAction | null;
  onStop: () => void | Promise<unknown>;
}) {
  const stop = () => props.busy && !props.hasMessage;
  const connect = () => (!stop() ? props.connectAccount ?? null : null);
  const disabled = () => (stop() ? props.stopping : connect() ? false : !props.canSend || !props.hasMessage);
  return (
    <span class="composer-action-wrap relative inline-flex shrink-0">
      <Pressable
        type={stop() || connect() ? "button" : "submit"}
        class={cn(
          "group inline-flex h-[34px] shrink-0 items-center justify-center rounded-full border outline-none transition-[max-width,padding,background-color,border-color,color,transform,box-shadow] duration-250 ease-spring focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong motion-reduce:transition-none",
          connect()
            ? "cursor-pointer gap-1.5 border-warning/35 bg-warning/12 px-3 text-xs font-semibold whitespace-nowrap text-warning-strong hover:bg-warning/20 active:scale-[0.98]"
            : cn(
                "w-[34px]",
                disabled()
                  ? "cursor-default border-border bg-neutral-100 text-neutral-500 opacity-75"
                  : "cursor-pointer border-neutral-950 bg-neutral-950 text-neutral-50 shadow-sm hover:-translate-y-px hover:scale-[1.03] active:scale-95",
              ),
        )}
        disabled={disabled()}
        aria-label={
          stop()
            ? (props.stopping ? t("chat.turn.stopping_aria") : t("chat.turn.stop"))
            : connect()
              ? connect()!.label
              : t("chat.composer.send")
        }
        title={
          stop()
            ? (props.stopping ? t("chat.turn.stopping") : t("chat.turn.stop"))
            : connect()
              ? undefined
              : t("chat.composer.send")
        }
        onClick={
          stop()
            ? () => void props.onStop()
            : connect()
              ? () => connect()!.onConnect()
              : undefined
        }
      >
        <Show
          when={stop()}
          fallback={
            <Show
              when={connect()}
              fallback={
                <ArrowUp
                  size={16}
                  stroke-width={2.4}
                  class="transition-transform duration-150 ease-spring group-hover:-translate-y-0.5 motion-reduce:transition-none"
                />
              }
            >
              {(action) => (
                <>
                  <TriangleAlert size={13} stroke-width={2.2} class="shrink-0" aria-hidden="true" />
                  <span>{action().label}</span>
                </>
              )}
            </Show>
          }
        >
          <Square size={10} fill="currentColor" stroke-width={2} />
        </Show>
      </Pressable>
      <Show when={connect()?.tooltip}>
        {(tip) => (
          <span
            role="tooltip"
            class="effort-tip absolute right-0 bottom-[calc(100%+8px)] z-30 w-64 rounded-xl border border-border-strong bg-surface-raised px-2.5 py-2 text-left text-[11.5px] leading-snug font-medium whitespace-normal text-neutral-950 shadow-lg"
          >
            {tip()}
          </span>
        )}
      </Show>
    </span>
  );
}
