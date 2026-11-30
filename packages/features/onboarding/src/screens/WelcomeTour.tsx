import Bot from "lucide-solid/icons/bot";
import LayoutGrid from "lucide-solid/icons/layout-grid";
import ListChecks from "lucide-solid/icons/list-checks";
import MessagesSquare from "lucide-solid/icons/messages-square";
import { type Component, createSignal, For, onMount, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { WELCOME_STEPS, type WelcomeStep } from "../model/welcome-tour";
import { markWelcomeSeen, readWelcome } from "../queries/welcome-tour";

const ICONS: Record<WelcomeStep, Component<{ size?: number; "aria-hidden"?: boolean | "true" }>> = {
  workspaces: LayoutGrid,
  agents: Bot,
  channels: MessagesSquare,
  tasks: ListChecks,
};

/**
 * La bienvenida de la primera vez (una por persona, guardada en identity): un
 * saludo y cuatro pasos cortos —workspaces, agentes de IA, canales y
 * tareas—. Se monta con un workspace abierto; si no se puede leer a la persona,
 * no sale. Cerrarla en cualquier paso cuenta como vista.
 */
export default function WelcomeTour() {
  const [person, setPerson] = createSignal<string | null>(null);
  // -1 es el saludo; 0..3, los pasos.
  const [step, setStep] = createSignal(-1);
  onMount(() => {
    void readWelcome().then((welcome) => {
      if (welcome?.show) setPerson(welcome.person);
    });
  });
  function close() {
    const who = person();
    setPerson(null);
    if (who) void markWelcomeSeen(who);
  }
  const current = () => WELCOME_STEPS[step()];
  const last = () => step() === WELCOME_STEPS.length - 1;
  return (
    <Show when={person()}>
      <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
        <DialogContent class="flex max-w-[460px] flex-col gap-4 p-6" data-welcome-tour={current() ?? "hello"}>
          <Show
            when={current()}
            fallback={
              <>
                <DialogTitle class="m-0 text-lg font-semibold tracking-[-0.01em]">{t("onboarding.welcome.hello.title")}</DialogTitle>
                <p class="m-0 text-body leading-[1.55] text-neutral-700">{t("onboarding.welcome.hello.body")}</p>
              </>
            }
          >
            {(id) => (
              <>
                <span class="grid size-10 place-items-center rounded-lg border border-border bg-bg text-neutral-700">
                  <Dynamic component={ICONS[id()]} size={18} aria-hidden="true" />
                </span>
                <DialogTitle class="m-0 text-base font-semibold">{t(`onboarding.welcome.${id()}.title`)}</DialogTitle>
                <p class="m-0 text-body leading-[1.55] text-neutral-700">{t(`onboarding.welcome.${id()}.body`)}</p>
              </>
            )}
          </Show>
          <div class="flex items-center gap-3 pt-2">
            <Show when={step() >= 0}>
              <nav class="flex gap-1.5" aria-label={t("onboarding.phases.label")}>
                <For each={WELCOME_STEPS}>
                  {(_, i) => (
                    <span
                      class={cn("size-1.5 rounded-full", i() === step() ? "bg-neutral-950" : "bg-neutral-300")}
                      aria-current={i() === step() ? "step" : undefined}
                    />
                  )}
                </For>
              </nav>
            </Show>
            <span class="flex-1" />
            <Button size="sm" variant="ghost" onClick={close} data-welcome-skip="">
              {t(step() < 0 ? "onboarding.welcome.later" : "onboarding.welcome.skip")}
            </Button>
            <Button size="sm" onClick={() => (last() ? close() : setStep(step() + 1))} data-welcome-next="">
              {t(step() < 0 ? "onboarding.welcome.start" : last() ? "onboarding.welcome.done" : "onboarding.welcome.next")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Show>
  );
}
