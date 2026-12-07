import "../../../../ui/src/locales/onboardingPhrases";
import { onMount, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { Eyebrow, INK, SECONDARY } from "../../../../session/src/BillingPageView";

/**
 * Retomar el alta pagada al volver a `/` (F7): el servidor dice que a la organización le falta su nombre o su primer
 * workspace. «Continuar» abre la bienvenida en ese paso (`/billing?org=…&welcome=1`); «Ahora no» la deja para la
 * próxima carga. Como los planes de Free, vive dentro de la superficie y no tapa el riel de organizaciones.
 */
export default function PlanWelcomeResume(props: { organization: string | null; step: "name" | "workspace"; href: string; onDismiss: () => void }) {
  let card: HTMLElement | undefined;
  onMount(() => card?.querySelector<HTMLElement>("[data-plan-resume-continue]")?.focus({ preventScroll: true }));
  return (
    <div
      class="absolute inset-0 z-40 grid place-items-center overflow-y-auto bg-black/40 p-6"
      data-plan-resume={props.step}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); props.onDismiss(); } }}
    >
      <section ref={card} role="dialog" aria-labelledby="plan-resume-title" class="grid w-full max-w-[460px] gap-5 rounded-2xl border border-border bg-surface p-6 text-neutral-950 shadow-lg">
        <header class="grid gap-2">
          <Eyebrow>{t("onboarding.plan_resume.eyebrow")}</Eyebrow>
          <h2 id="plan-resume-title" class="m-0 text-xl leading-[1.2] font-semibold tracking-[-0.02em] text-neutral-950">
            <Show when={props.organization} fallback={t("onboarding.plan_resume.title")}>{(name) => t("onboarding.plan_resume.title_named", { name: name() })}</Show>
          </h2>
          <p class="m-0 text-body leading-[1.55] text-neutral-700">{t(props.step === "name" ? "onboarding.plan_resume.lead_name" : "onboarding.plan_resume.lead_workspace")}</p>
        </header>
        <div class="flex flex-wrap gap-2">
          <Button as="a" class={INK} href={props.href} data-plan-resume-continue="">{t("onboarding.plan_resume.continue")}</Button>
          <Button variant="ghost" class={SECONDARY} onClick={() => props.onDismiss()} data-plan-resume-later="">{t("onboarding.plan_resume.later")}</Button>
        </div>
      </section>
    </div>
  );
}
