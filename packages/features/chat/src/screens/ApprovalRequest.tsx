/**
 * Una aprobación que espera a una persona, en el chat y en la vista `?approval`. El título lo escribe el
 * autor del plugin; los hechos (herramienta, plugin y objeto) los pone el servidor y se muestran siempre.
 */
import ShieldAlert from "lucide-solid/icons/shield-alert";
import { createSignal, Show } from "solid-js";
import { approvalNoticeKey, approvalText } from "../../../../platform-client/src/approval-text.ts";
import { type Approval, approvalView, decideApproval } from "../../../../platform-client/src/extension-approvals.ts";
import type { ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { ApprovalCard } from "../../../../ui/src/ApprovalCard";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure, type Failure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";

export type ApprovalDecision = "approve" | "reject" | "continue";

export default function ApprovalRequest(props: {
  approval: Approval;
  options: ExtensionsCallOptions;
  now: number;
  /** Ya decidida: avisa a la tarea. `false` si no se le pudo avisar. Sin él, la vista no tiene tarea a la que escribir. */
  onDecided?: (decision: ApprovalDecision, approval: Approval) => Promise<boolean>;
  /** Tras decidir, o si el servidor dice que ya no estaba pendiente: hay que releer. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = createSignal<ApprovalDecision | null>(null);
  const [failure, setFailure] = createSignal<{ failure: Failure; notice: boolean } | null>(null);
  const view = () => approvalView(props.approval, props.now);
  const text = () => approvalText(props.approval, t, lengua());

  async function run(decision: ApprovalDecision) {
    if (busy()) return;
    setBusy(decision);
    setFailure(null);
    try {
      if (decision !== "continue") await decideApproval(props.approval.approval_id, decision, props.options);
      // Decidir ya valió: si el aviso no sale, queda «Continuar» y no se pierde la decisión.
      const told = (await props.onDecided?.(decision, props.approval).catch(() => false)) ?? true;
      if (!told) setFailure({ failure: { what: t("chat.approval.not_told"), detail: "" }, notice: true });
      props.onChanged();
    } catch (error) {
      const known = approvalNoticeKey(error);
      if (known) {
        setFailure({ failure: { what: t(known), detail: "" }, notice: true });
        props.onChanged();
      } else setFailure({ failure: asFailure(error), notice: false });
    } finally {
      setBusy(null);
    }
  }

  /** En la vista del enlace no hay «Continuar»: una aprobada sin usar ya está decidida. */
  const state = () => (view() === "continue" && !props.onDecided ? "approved" : view());
  const settled = () => ["approved", "rejected", "expired", "consumed"].includes(state());
  return (
    <ApprovalCard
      data-approval={props.approval.approval_id}
      icon={<ShieldAlert size={18} />}
      title={text().title}
      subtitle={settled() ? undefined : t("chat.approval.needed")}
      status={<Show when={settled()}><Badge tone={state() === "approved" || state() === "consumed" ? "success" : "neutral"}>{t(`chat.approval.state.${state()}`)}</Badge></Show>}
      detail={text().effect ?? undefined}
      facts={text().rows.map((row) => ({ label: row.label, value: row.code ? <code class="font-mono">{row.value}</code> : row.value }))}
      notice={
        <>
          <Show when={view() === "waiting_admin" || view() === "waiting_other"}>
            <StatusNote status={statusFromFailure({ what: t(`chat.approval.${view()}`), detail: "" }, "notice")} />
          </Show>
          <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f().failure, f().notice ? "notice" : undefined)} />}</Show>
        </>
      }
      actions={
        <Show when={view() === "decide" || (view() === "continue" && props.onDecided)}>
          <Show
            when={view() === "decide"}
            fallback={<Button size="sm" disabled={Boolean(busy())} onClick={() => void run("continue")}>{t("chat.approval.continue")}</Button>}
          >
            <Button variant="secondary" size="sm" disabled={Boolean(busy())} onClick={() => void run("reject")}>{t("chat.approval.reject")}</Button>
            <Button size="sm" disabled={Boolean(busy())} onClick={() => void run("approve")}>{t("chat.approval.approve")}</Button>
          </Show>
        </Show>
      }
    />
  );
}
