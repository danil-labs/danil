import Download from "lucide-solid/icons/download";
import { downloadsFor, DOWNLOAD_PAGE } from "../../../../host/src/downloads";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { ENLACE } from "../../../../ui/src/ExternalLink";

/**
 * La web de una cuenta Free sin workspace: Free es personal y corre en la
 * computadora de la persona (Danil Desk con su motor), sin VM. Aquí no se
 * ofrece «Crear workspace»: se invita a descargar Desk. El «+» del riel sigue
 * llevando a elegir Pro o Team.
 */
export default function FreeEmptyState() {
  const mine = () => downloadsFor()[0];
  return (
    <div class="grid min-h-0 flex-1 place-items-center bg-bg p-8" data-free-empty="">
      <div class="grid max-w-[460px] justify-items-center gap-4 text-center">
        <h1 class="m-0 text-xl font-semibold tracking-[-0.02em] text-neutral-950">{t("onboarding.free_empty.title")}</h1>
        <p class="m-0 text-body leading-[1.55] text-neutral-700">{t("onboarding.free_empty.body")}</p>
        <Button as="a" href={mine().url} rel="noopener" download="" data-free-empty-download={mine().platform}>
          <Download size={14} aria-hidden="true" />
          {t("onboarding.free_empty.download")}
        </Button>
        <div class="flex flex-wrap justify-center gap-4">
          <a class={ENLACE + " text-ui"} href={DOWNLOAD_PAGE} target="_blank" rel="noopener">
            {t("web.download.all")}
          </a>
          {/* Free solo sube a Pro (o abre un Team): se elige en /billing, igual que el «+» del riel. */}
          <a class={ENLACE + " text-ui"} href="/billing" data-free-empty-plans="">
            {t("onboarding.free_empty.plans")}
          </a>
        </div>
      </div>
    </div>
  );
}
