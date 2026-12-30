import { createMemo, createResource, createSignal, Show } from "solid-js";
import { capabilities } from "../../../../host/src/platform";
import { createOrganizationHref } from "../../../../platform-client/src/billing-route";
import { readPlanAccess } from "../../../../platform-client/src/organization-access";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsBlock, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";
import {
  type AccountPlanState,
  planLabelKey,
  resolveAccountPlanState,
} from "../model/account-plan";
import type { SesionesDeAjustes } from "../model/sessions-port";
import { createAccountSessionContext } from "../queries/account-session";
import { openExternal } from "../queries/engine-open";

const webOrigin = import.meta.env.VITE_DANIL_WEB_ORIGIN || "https://app.danil.ai";

type VisiblePlanState = Exclude<AccountPlanState, { kind: "hidden" }>;

/**
 * Bloque de plan en Configuración → Cuenta (Desk y Web).
 * - Plan pagado activo (`owner`/`admin`): muestra el plan y «Administrar plan».
 * - Sin plan pagado activo (Free, organización inactiva/cancelada o cuenta sin organizaciones):
 *   muestra estado y «Activar plan» / «Ver planes» para evitar callejones sin salida.
 * - Oculto sin sesión o para miembros confirmados sin rol admin.
 */
export default function AccountPlan(props: {
  workspace: string | null;
  context?: string | null;
  sesiones: SesionesDeAjustes;
  signedIn: boolean;
}) {
  const [failed, setFailed] = createSignal(false);

  const session = createAccountSessionContext({
    sesiones: props.sesiones,
    workspace: () => props.workspace,
    context: () => props.context ?? null,
  });

  const planState = createMemo(() =>
    resolveAccountPlanState({
      workspace: props.workspace,
      context: props.context ?? null,
      groups: session.railGroups(),
      webGroup: session.webGroup() ?? null,
      organizations: session.organizations()?.items ?? null,
      activeOrganizationId: session.organizations()?.active ?? null,
      catalogOrganizations: session.catalogOrganizations(),
      signedIn: props.signedIn,
      nativeWindow: capabilities().nativeWindow,
      webOrigin,
    }),
  );

  const visibleState = createMemo<VisiblePlanState | null>(() => {
    const state = planState();
    return state.kind === "hidden" ? null : state;
  });

  // La sesión dice «team» también para Business. La edición está en la lectura de cobro; mientras no llegue, «Plan actual».
  const teamOrg = () => {
    const state = planState();
    return state.kind === "manage" && state.plan.trim().toLowerCase() === "team" ? { org: state.org, context: props.context ?? null } : false;
  };
  const [access] = createResource(teamOrg, ({ org, context }) => readPlanAccess(context, org));

  const planLabel = (state: VisiblePlanState) => {
    if (state.kind === "activate") {
      return state.reason === "free"
        ? t("settings.account.plan_free")
        : t("settings.account.plan_inactive");
    }
    const team = teamOrg();
    // Al cambiar de organización, la lectura anterior sigue ahí hasta que llega la nueva: no se le pone a esta.
    const read = access();
    const key = planLabelKey(state.plan, team ? (read?.organization_id === team.org ? read?.edition : undefined) : null);
    if (key) return t(key);
    if (state.plan.trim() && !team) return state.plan.trim();
    return t("settings.account.plan_current");
  };

  const planDescription = (state: VisiblePlanState) => {
    if (state.kind === "manage") return state.orgName ?? undefined;
    return state.orgName ?? t("settings.account.plan_activate_hint");
  };

  const actionLabel = (state: VisiblePlanState) => {
    if (state.kind === "manage") return t("settings.billing.manage_plan");
    return state.cta === "activate_plan"
      ? t("settings.billing.activate_plan")
      : t("settings.billing.view_plans");
  };

  async function openDeskUrl(target: string) {
    setFailed(false);
    try {
      await openExternal({ target });
    } catch {
      setFailed(true);
    }
  }

  return (
    <Show when={visibleState()}>
      {(state) => (
        <SettingsSection title={t("settings.account.plan_title")} data-account-plan="">
          <SettingsRow label={planLabel(state())} description={planDescription(state())}>
            <Show
              when={capabilities().nativeWindow}
              fallback={
                <Button
                  as="a"
                  size="sm"
                  variant={state().kind === "activate" ? "primary" : "secondary"}
                  href={state().href}
                  data-manage-plan={state().kind === "manage" ? "" : undefined}
                  data-activate-plan={state().kind === "activate" ? "" : undefined}
                >
                  {actionLabel(state())}
                </Button>
              }
            >
              <Button
                size="sm"
                variant={state().kind === "activate" ? "primary" : "secondary"}
                onClick={() => void openDeskUrl(state().href)}
                data-manage-plan={state().kind === "manage" ? "" : undefined}
                data-activate-plan={state().kind === "activate" ? "" : undefined}
              >
                {actionLabel(state())}
              </Button>
            </Show>
          </SettingsRow>
          <Show when={state().personal}>
            <SettingsRow
              label={t("settings.account.create_organization")}
              description={t("settings.account.create_organization_hint")}
            >
              <Show
                when={capabilities().nativeWindow}
                fallback={
                  <Button
                    as="a"
                    size="sm"
                    variant="secondary"
                    href={createOrganizationHref()}
                    data-create-organization=""
                  >
                    {t("settings.account.create_organization")}
                  </Button>
                }
              >
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void openDeskUrl(createOrganizationHref(webOrigin, state().org))}
                  data-create-organization=""
                >
                  {t("settings.account.create_organization")}
                </Button>
              </Show>
            </SettingsRow>
          </Show>
          <Show when={failed()}>
            <SettingsBlock>
              <p role="alert" class="m-0 text-caption text-error-strong">
                {t("settings.billing.unavailable")}
              </p>
            </SettingsBlock>
          </Show>
        </SettingsSection>
      )}
    </Show>
  );
}
