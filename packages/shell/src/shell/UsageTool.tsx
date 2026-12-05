import AlertTriangle from "lucide-solid/icons/triangle-alert";
import { Show } from "solid-js";
import { immediateWindow } from "../../../ui/src/lib/account-usage.ts";
import { t } from "../../../ui/src/lib/i18n";
import { left, legible, tono } from "../../../ui/src/lib/limits";
import { cn } from "../../../ui/src/lib/utils";
import { capabilities } from "../../../host/src/platform";
import { Button } from "../../../ui/src/Button";
import { MarcaAgente } from "../../../ui/src/icons";
import { ProgressBar } from "../../../ui/src/ProgressBar";
import { type Usage, usageKey } from "./usage";
import { isDanilCreditsModel } from "../../../ui/src/lib/tasks/danil-services.ts";
import { createDanilCreditsBalance } from "../../../features/chat/src/queries/danil-credits-balance";

export function hasDanilCreditsCapability() {
  return Boolean(capabilities().danilCredits || capabilities().nativeWindow);
}

export function useDanilCreditsStatus(enabled: () => boolean) {
  return createDanilCreditsBalance({ enabled });
}

/** El consumo de la cuenta del agente de esta ventana. El detalle vive en la ventana de la tarea. */
export default function UsageTool(props: {
  usage: Usage;
  agent: string;
  model?: string | null;
  pressed: boolean;
  onToggle: () => void;
}) {
  const showingCredits = () => isDanilCreditsModel(props.model) && hasDanilCreditsCapability();
  const creditsBalance = createDanilCreditsBalance({ enabled: showingCredits });
  const card = () => props.usage.activeCards().find((c) => c.agent === props.agent) ?? props.usage.activeCards()[0];
  const read = () => {
    const c = card();
    if (!c) return null;
    const k = usageKey(c.agent, c.cuenta.id);
    const fresh = legible(props.usage.reads()[k]);
    if (fresh) return { read: fresh, stale: false };
    const old = props.usage.lastGoodReads()[k];
    return old ? { read: old, stale: true } : null;
  };
  // La barra mide la ventana que corre ahora, no la que va más apretada.
  const running = () => immediateWindow(read()?.read.windows ?? []);
  const restante = () => {
    const window = running();
    return window ? left(window) : null;
  };
  const failed = () => {
    const c = card();
    if (!c || read()) return false;
    const mode = props.usage.reads()[usageKey(c.agent, c.cuenta.id)]?.mode;
    return mode === "failed" || mode === "revoked" || mode === "waiting";
  };
  const title = () => {
    if (showingCredits()) return t("usage.tool.credits_title", { balance: creditsBalance.label() });
    const c = card();
    const value = restante();
    return c && value !== null
      ? t("usage.tool.title", { agent: c.label, left: value })
      : t("usage.bar.aria");
  };

  return (
    <Show when={showingCredits() || props.usage.activeCards().length > 0}>
      <Button
        variant={props.pressed ? "secondary" : "chrome"}
        size="iconCompact"
        class="size-auto h-[30px] shrink-0 gap-1.5 px-2 text-neutral-500 focus-visible:outline-none"
        aria-label={title()}
        title={title()}
        aria-pressed={props.pressed}
        onClick={props.onToggle}
      >
        <Show
          when={showingCredits()}
          fallback={
            <Show when={card()}>
              {(c) => (
                <>
                  <span class="flex size-4 shrink-0 items-center justify-center text-neutral-950">
                    <MarcaAgente id={c().agent} size={13} />
                  </span>
                  <Show when={restante() !== null}>
                    {/* Sin número: el porcentaje y cuándo vuelve van en el detalle. */}
                    <ProgressBar
                      class={cn("h-1 w-6 shrink-0 bg-neutral-200", read()?.stale && "opacity-60")}
                      value={restante() ?? 0}
                      max={100}
                      barClass={tono(restante() ?? 0)}
                      label={title()}
                    />
                  </Show>
                  <Show when={failed()}>
                    <AlertTriangle size={12} class="shrink-0 text-warning-strong" aria-hidden />
                  </Show>
                </>
              )}
            </Show>
          }
        >
          <span class="flex size-4 shrink-0 items-center justify-center text-neutral-950">
            <MarcaAgente id="danil" size={13} />
          </span>
          <Show
            when={creditsBalance.compact()}
            fallback={
              <Show
                when={creditsBalance.amount() === undefined}
                fallback={<AlertTriangle size={12} class="shrink-0 text-warning-strong" aria-hidden />}
              >
                <span class="text-xs tabular-nums text-neutral-400">…</span>
              </Show>
            }
          >
            {(saldo) => (
              <span class="text-xs font-medium tabular-nums text-neutral-700" data-danil-credits-balance="">
                {saldo()}
              </span>
            )}
          </Show>
        </Show>
      </Button>
    </Show>
  );
}
