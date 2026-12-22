import ArrowUp from "lucide-solid/icons/arrow-up";
import Square from "lucide-solid/icons/square";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { Show } from "solid-js";
import { t } from "../../../../../ui/src/lib/i18n";
import { Button } from "../../../../../ui/src/Button";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../../../ui/src/Tooltip";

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
    <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="top-end" gutter={10}>
    <TooltipTrigger as="span" class="relative inline-flex shrink-0">
      <Button
        type={stop() || connect() ? "button" : "submit"}
        variant={connect() ? "attention" : "send"}
        size={connect() ? "composer" : "composerIcon"}
        class="group"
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
      </Button>
    </TooltipTrigger>
    <Show when={connect()?.tooltip}>
      {(tip) => <TooltipContent class="font-medium">{tip()}</TooltipContent>}
    </Show>
    </TooltipRoot>
  );
}
