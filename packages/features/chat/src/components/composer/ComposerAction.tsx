import ArrowUp from "lucide-solid/icons/arrow-up";
import Square from "lucide-solid/icons/square";
import { Show } from "solid-js";
import { t } from "../../../../../ui/src/lib/i18n";
import { cn } from "../../../../../ui/src/lib/utils";
import { Pressable } from "../../../../../ui/src/Pressable";

/** A draft is submitted to the existing sender; busy never grants direct runtime admission. */
export function ComposerAction(props: {
  busy: boolean;
  stopping: boolean;
  hasMessage: boolean;
  canSend: boolean;
  onStop: () => void | Promise<unknown>;
}) {
  const stop = () => props.busy && !props.hasMessage;
  const disabled = () => (stop() ? props.stopping : !props.canSend || !props.hasMessage);
  return (
    <Pressable
      type={stop() ? "button" : "submit"}
      class={cn(
        "group inline-flex size-[34px] shrink-0 items-center justify-center rounded-full border outline-none transition-[background-color,border-color,color,transform,box-shadow] duration-200 ease-spring focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong motion-reduce:transition-none",
        disabled()
          ? "cursor-default border-border bg-neutral-100 text-neutral-500 opacity-75"
          : "cursor-pointer border-neutral-950 bg-neutral-950 text-neutral-50 shadow-sm hover:-translate-y-px hover:scale-[1.03] active:scale-95",
      )}
      disabled={disabled()}
      aria-label={stop() ? (props.stopping ? t("chat.turn.stopping_aria") : t("chat.turn.stop")) : t("chat.composer.send")}
      title={stop() ? (props.stopping ? t("chat.turn.stopping") : t("chat.turn.stop")) : t("chat.composer.send")}
      onClick={stop() ? () => void props.onStop() : undefined}
    >
      <Show
        when={stop()}
        fallback={<ArrowUp size={16} stroke-width={2.4} class="transition-transform duration-150 ease-spring group-hover:-translate-y-0.5 motion-reduce:transition-none" />}
      >
        <Square size={10} fill="currentColor" stroke-width={2} />
      </Show>
    </Pressable>
  );
}
