import "../../../../ui/src/locales/onboardingPhrases";
import Download from "lucide-solid/icons/download";
import X from "lucide-solid/icons/x";
import { onMount, Show } from "solid-js";
import { downloadsFor } from "../../../../host/src/downloads";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { Eyebrow, INK, PlanStrip, SECONDARY } from "../../../../session/src/BillingPageView";

export type FreePlanChoice = "pro" | "team";

/**
 * Los planes encima de la app real para una cuenta Free en la web sin suscripción (F3, decisión de Mauricio del
 * 2026-12-01; sustituye a la pantalla dedicada a descargar Desk). Vive dentro de la superficie y no tapa el riel de
 * organizaciones (#1421): desde ahí se admite una organización de pago o se cierra sesión.
 * Se cierra para explorar la app; al intentar enviar, el shell lo reabre con el borrador intacto (`draft`).
 * Elegir Pro o Team lleva a `/billing?create=1` (precios, tipo Team/Business y pago con el catálogo de treasury);
 * descargar Danil Desktop es la acción secundaria.
 */
export default function FreePlansDialog(props: { draft: boolean; plansHref: (plan: FreePlanChoice) => string; onClose: () => void }) {
  const mine = () => downloadsFor()[0];
  let card: HTMLElement | undefined;
  // El foco entra al primer plan: con teclado se elige o se cierra con `Escape` sin buscar el diálogo.
  onMount(() => card?.querySelector<HTMLElement>("[data-free-plans-choose]")?.focus({ preventScroll: true }));
  const choose = (plan: FreePlanChoice) => (
    <Button as="a" href={props.plansHref(plan)} class={plan === "team" ? INK : SECONDARY} variant={plan === "team" ? undefined : "secondary"} data-free-plans-choose={plan}>
      {t("web.billing_v2.choose")}
    </Button>
  );
  return (
    <div
      class="absolute inset-0 z-40 grid place-items-center overflow-y-auto bg-black/40 p-6"
      data-free-plans=""
      onClick={(event) => { if (event.target === event.currentTarget) props.onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); props.onClose(); } }}
    >
      <section ref={card} role="dialog" aria-labelledby="free-plans-title" class="relative grid w-full max-w-[560px] gap-5 rounded-2xl border border-border bg-surface p-6 text-neutral-950 shadow-lg">
        <Button variant="ghost" size="iconCompact" class="absolute top-3 right-3" aria-label={t("onboarding.free_plans.close")} title={t("onboarding.free_plans.close")} onClick={() => props.onClose()} data-free-plans-close="">
          <X size={16} aria-hidden="true" />
        </Button>
        <header class="grid gap-2 pr-8">
          <Eyebrow>{t("onboarding.free_plans.eyebrow")}</Eyebrow>
          <h2 id="free-plans-title" class="m-0 text-xl leading-[1.2] font-semibold tracking-[-0.02em] text-neutral-950">{t("onboarding.free_plans.title")}</h2>
          <p class="m-0 text-body leading-[1.55] text-neutral-700" data-free-plans-lead={props.draft ? "draft" : ""}>
            {t(props.draft ? "onboarding.free_plans.lead_draft" : "onboarding.free_plans.lead")}
          </p>
        </header>
        <div class="grid gap-3">
          <PlanStrip id="pro" action={choose("pro")} />
          <PlanStrip id="team" action={choose("team")} />
        </div>
        <footer class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p class="m-0 min-w-0 flex-1 text-ui text-neutral-700">{t("onboarding.free_plans.desktop")}</p>
          <Show when={mine()}>{(download) => (
            <Button as="a" variant="secondary" size="sm" href={download().url} rel="noopener" download="" data-free-plans-download={download().platform}>
              <Download size={14} aria-hidden="true" />
              {t("onboarding.free_plans.download")}
            </Button>
          )}</Show>
        </footer>
      </section>
    </div>
  );
}
