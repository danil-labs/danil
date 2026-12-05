/**
 * El panel de consumo (cuentas, barras, refrescar e ir a proveedores). Trozo
 * aparte: solo se baja al abrir el consumo, desde el riel o la ventana de la tarea.
 */
import X from "lucide-solid/icons/x";
import { For, Show } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";
import { cn } from "../../../ui/src/lib/utils";
import { capabilities } from "../../../host/src/platform";
import { HEADER_HEIGHT } from "../../../host/src/window";
import { Button } from "../../../ui/src/Button";
import { MarcaAgente } from "../../../ui/src/icons";
import { RefreshSpinner } from "../../../ui/src/Spinner";
import { type Usage, usageKey } from "./usage";
import { hasDanilCreditsCapability } from "./UsageTool";

const AccountCard = sharedLazy(() => import("../../../features/settings/src/screens/AccountCard"));
const DanilCredits = sharedLazy(() => import("../../../features/chat/src/screens/DanilCredits"));

function orderedCards(usage: Usage, agent: string) {
  const all = usage.activeCards();
  return [...all.filter((c) => c.agent === agent), ...all.filter((c) => c.agent !== agent)];
}

/** Cuentas, barras, refrescar e ir a proveedores, en la ventana de la tarea. */
export default function UsagePanel(props: { usage: Usage; agent: string; onManage: () => void; onClose?: () => void }) {
  const cards = () => orderedCards(props.usage, props.agent);
  return (
    <>
      <div class={cn("flex shrink-0 items-center justify-between gap-2 border-b border-border px-3", HEADER_HEIGHT)}>
        <span class="text-xs font-semibold text-neutral-950">{t("usage.heading")}</span>
        <Show when={props.onClose}>
          {(close) => (
            <Button variant="ghost" size="iconCompact" class="size-6 text-neutral-500" title={t("chat.delegation.close_panel")} aria-label={t("chat.delegation.close_panel")} onClick={() => close()()}>
              <X size={14} />
            </Button>
          )}
        </Show>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <Show when={hasDanilCreditsCapability()}>
          <CreditsSection />
        </Show>
        <For each={cards()}>
          {(p) => (
            <section class="border-b border-border last:border-b-0">
              <h3 class="m-0 flex items-center gap-1.5 px-3 pt-2.5 pb-1 text-xs font-semibold text-neutral-500">
                <MarcaAgente id={p.agent} size={14} />
                {p.label}
              </h3>
              <div class="px-3 pb-2.5 pt-1">
                <AccountCard
                  account={p.cuenta}
                  active
                  status={props.usage.statuses()[usageKey(p.agent, p.cuenta.id)]}
                  limits={props.usage.reads()[usageKey(p.agent, p.cuenta.id)]}
                  lastGood={props.usage.lastGoodReads()[usageKey(p.agent, p.cuenta.id)]}
                  loadingLimits={props.usage.inProgress()[usageKey(p.agent, p.cuenta.id)]}
                  refreshingLimits={props.usage.inProgress()[usageKey(p.agent, p.cuenta.id)]}
                  onRefreshLimits={() => props.usage.refresh(p.agent, p.cuenta.id)}
                  onRename={(label) => props.usage.rename(p.agent, p.cuenta.id, label)}
                />
                {/* Dónde tiene sesión esta cuenta. La misma cuenta en varias máquinas ya llega unida (`mergeAccounts`). */}
                {capabilities().accountMachines?.({ account: p.cuenta, provider: p.agent, readOnly: true, add: async () => {}, refresh: () => {} })}
              </div>
            </section>
          )}
        </For>
      </div>
      <div class="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 pt-2 pb-3">
        <Button variant="ghost" size="compact" class="gap-1.5" title={t("usage.refresh")} disabled={props.usage.updating()} onClick={props.usage.refreshAll}>
          <RefreshSpinner size={12} spinning={props.usage.updating()} />
          {t("usage.refresh_all")}
        </Button>
        <Button variant="ghost" size="compact" class="font-semibold hover:text-neutral-950" onClick={props.onManage}>
          {t("usage.manage_accounts")}
        </Button>
      </div>
    </>
  );
}

/** Solo Danil Credits: el Router gratuito no consume de la cuenta. */
function CreditsSection() {
  return (
    <section class="border-b border-border">
      <h3 class="m-0 flex items-center gap-1.5 px-3 pt-2.5 pb-1 text-xs font-semibold text-neutral-500">
        <MarcaAgente id="danil" size={14} />
        {t("chat.services.label")}
      </h3>
      <div class="px-3 pb-2.5 pt-1">
        <DanilCredits />
      </div>
    </section>
  );
}
