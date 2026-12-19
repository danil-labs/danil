/**
 * La propuesta de instalar un plugin que hizo un agente (`plugins_propose`), en el chat. Admin:
 * «Instalar plugin» / «Rechazar». Free: aviso de plan. Quien no administra: pendiente del admin.
 * El estado se relee del Hub para no ofrecer botones viejos.
 */
import Blocks from "lucide-solid/icons/blocks";
import { createResource, createSignal, Show } from "solid-js";
import { openUpgradePlan } from "../../../../host/src/channels-upgrade";
import type { ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { ApprovalCard } from "../../../../ui/src/ApprovalCard";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure, type Failure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { findLiveProposal, proposalView, readProposal } from "../model/pluginProposal";
import type { McpAppCall } from "../model/transcript";
import { approveProposal, loadProposalContext, proposalErrorCode, rejectProposal } from "../queries/plugin-proposals";

/** Rechazos del Hub que son avisos y no fallos. */
const NOTICE_CODES = new Set(["organization_admin_required", "extension_auth_provider_unavailable", "extension_proposal_not_found"]);

export default function PluginProposalCard(props: { call: McpAppCall; options: ExtensionsCallOptions }) {
  const ref = readProposal(props.call);
  const [ctx, { refetch }] = createResource(
    () => ref?.extensionId,
    (extensionId) => loadProposalContext(extensionId, props.options),
  );
  const [statusOverride, setStatusOverride] = createSignal<"approved" | "rejected" | null>(null);
  const [planLocked, setPlanLocked] = createSignal(false);
  const [busy, setBusy] = createSignal<"approve" | "reject" | null>(null);
  const [failure, setFailure] = createSignal<{ f: Failure; notice: boolean } | null>(null);

  const live = () => (ref && ctx() ? findLiveProposal(ref, ctx()!.proposals) : null);
  const proposalId = () => live()?.proposal_id ?? ref?.proposalId ?? null;
  const view = () =>
    proposalView({
      status: statusOverride() ?? live()?.status ?? ref?.status ?? null,
      isAdmin: ctx()?.isAdmin ?? false,
      plan: ctx()?.plan ?? null,
      planLocked: planLocked(),
    });

  const act = async (kind: "approve" | "reject") => {
    const id = proposalId();
    if (!id || busy()) return;
    setBusy(kind);
    setFailure(null);
    try {
      if (kind === "approve") await approveProposal(id, props.options);
      else await rejectProposal(id, props.options);
      setStatusOverride(kind === "approve" ? "approved" : "rejected");
    } catch (error) {
      const code = proposalErrorCode(error);
      if (code === "plan_upgrade_required") setPlanLocked(true);
      else if (code && NOTICE_CODES.has(code)) {
        setFailure({ f: { what: t(`chat.plugin_proposal.error.${code}`), detail: "" }, notice: true });
        if (code === "extension_proposal_not_found") void refetch();
      } else setFailure({ f: asFailure(error), notice: false });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Show when={ref}>
      {(r) => (
        <ApprovalCard
          data-approval={`plugin:${r().extensionId}`}
          icon={<Blocks size={18} />}
          title={ctx()?.name(lengua()) ?? r().extensionId}
          subtitle={t("chat.plugin_proposal.subtitle")}
          detail={r().reason ?? undefined}
          status={
            <Show when={ctx()}>
              <Show when={view().kind === "approved"}>
                <Badge tone="success">{t("chat.plugin_proposal.state.approved")}</Badge>
              </Show>
              <Show when={view().kind === "rejected"}>
                <Badge>{t("chat.plugin_proposal.state.rejected")}</Badge>
              </Show>
            </Show>
          }
          notice={
            <>
              <Show when={ctx.error}>{(e) => <StatusNote status={statusFromFailure(asFailure(e()))} />}</Show>
              <Show when={ctx() && view().kind === "waiting_admin"}>
                <StatusNote status={statusFromFailure({ what: t("chat.plugin_proposal.waiting_admin"), detail: "" }, "notice")} />
              </Show>
              <Show when={ctx() && view().kind === "plan_required"}>
                <StatusNote status={statusFromFailure({ what: t("chat.plugin_proposal.plan_required"), detail: "" }, "notice")} />
              </Show>
              <Show when={failure()}>
                {(f) => <StatusNote status={statusFromFailure(f().f, f().notice ? "notice" : undefined)} />}
              </Show>
            </>
          }
          actions={
            <Show when={ctx() && (view().kind === "review" || view().kind === "plan_required")}>
              <Show
                when={view().kind === "review"}
                fallback={
                  <Button variant="secondary" size="sm" onClick={() => void openUpgradePlan(props.options.orgId)}>
                    {t("chat.plugin_proposal.upgrade")}
                  </Button>
                }
              >
                <Button variant="outline" size="sm" disabled={Boolean(busy())} onClick={() => void act("reject")}>
                  {t("chat.plugin_proposal.reject")}
                </Button>
                <Button variant="primary" size="sm" disabled={Boolean(busy()) || !proposalId()} onClick={() => void act("approve")}>
                  {busy() === "approve" ? t("chat.plugin_proposal.installing") : t("chat.plugin_proposal.install")}
                </Button>
              </Show>
            </Show>
          }
        />
      )}
    </Show>
  );
}
