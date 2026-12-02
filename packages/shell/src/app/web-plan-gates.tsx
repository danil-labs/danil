import { createEffect, createSignal, onCleanup, Show, Suspense, type Accessor } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { interceptSend } from "../../../host/src/send-guard";
import { createPlanHref, planWelcomeHref } from "../../../platform-client/src/billing-route.ts";
import { sessionRailState } from "../shell/session-groups";
import { freeWithoutWorkspaces, pendingPlanWelcome } from "../shell/session-rail-view";
import { FreePlansDialog, PlanWelcomeResume } from "./lazy-screens";

/**
 * Lo que la ventana web pone encima de la app real según el plan, siempre dentro de la superficie (#1421: el riel de
 * organizaciones queda libre para admitir otra o cerrar sesión):
 * - F3, Free sin suscripción ni workspaces: los planes abiertos al entrar. Se cierran para explorar; mientras aplique,
 *   enviar desde el composer los reabre y conserva el borrador (`interceptSend`). El servidor también rechaza el turno.
 * - F7, un alta pagada a medias (nombre provisional o sin primer workspace, según el servidor): ofrece retomarla.
 * Desk no pasa por aquí: su alta es la de `features/onboarding/Onboarding`.
 */
export function WebPlanGates(props: { workspaceActivo: Accessor<string | null> }) {
  const catalog = () => {
    const rail = capabilities().webRailCatalog;
    return rail ? { status: rail.status?.() ?? "pending", organizations: rail.organizations?.() ?? [] } : null;
  };
  const web = () => !capabilities().nativeWindow;
  const free = () => web() && !props.workspaceActivo() && freeWithoutWorkspaces(sessionRailState()?.groups(), catalog());
  const pending = () => {
    if (!web() || free()) return null;
    const found = pendingPlanWelcome(sessionRailState()?.groups(), catalog());
    // Sin workspace abierto se ofrece cualquier paso; con uno abierto, solo el nombre (el «+» ya ofrece crear otro).
    return found && (found.step === "name" || !props.workspaceActivo()) ? found : null;
  };
  const [plansOpen, setPlansOpen] = createSignal(true);
  const [withDraft, setWithDraft] = createSignal(false);
  const [dismissed, setDismissed] = createSignal<string | null>(null);
  createEffect(() => {
    if (!free()) return;
    onCleanup(interceptSend(() => { setWithDraft(true); setPlansOpen(true); }));
  });
  return (
    <>
      <Show when={free() && plansOpen()}>
        <Suspense fallback={null}>
          <FreePlansDialog draft={withDraft()} plansHref={createPlanHref} onClose={() => setPlansOpen(false)} />
        </Suspense>
      </Show>
      <Show when={pending()} keyed>
        {(step) => (
          <Show when={dismissed() !== `${step.org}:${step.step}`}>
            <Suspense fallback={null}>
              <PlanWelcomeResume organization={step.name} step={step.step} href={planWelcomeHref(step.org, step.step)} onDismiss={() => setDismissed(`${step.org}:${step.step}`)} />
            </Suspense>
          </Show>
        )}
      </Show>
    </>
  );
}
