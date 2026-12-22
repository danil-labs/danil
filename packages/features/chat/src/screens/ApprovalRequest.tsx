/**
 * Una aprobación que espera a una persona, en el chat y en la vista `?approval`. El título lo escribe el
 * autor del plugin; los hechos (herramienta, plugin y objeto) los pone el servidor y se muestran siempre.
 */
import ShieldAlert from "lucide-solid/icons/shield-alert";
import { createSignal, Show } from "solid-js";
import { type Approval, approvalView, decideApproval, type LocalizedOrPlain } from "../../../../platform-client/src/extension-approvals.ts";
import { ExtensionsApiError, resolveLocalizedRailLabel, type ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { ApprovalCard } from "../../../../ui/src/ApprovalCard";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure, type Failure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";

/** Rechazos que son noticia y no fallo: alguien se adelantó, venció o hace falta otra persona. */
const NOTICES = new Set(["approval_already_decided", "approval_already_used", "approval_expired", "approval_not_found", "organization_admin_required"]);

export type ApprovalDecision = "approve" | "reject" | "continue";

const text = (value: LocalizedOrPlain | null) => (value === null ? "" : typeof value === "string" ? value : resolveLocalizedRailLabel(value, lengua()));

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
  const facts = () => props.approval.facts;

  const title = () => text(props.approval.summary.title) || t("chat.approval.generic_title", { tool: facts().tool });
  const objectLabel = () => {
    const object = facts().object;
    if (!object) return null;
    if (object.name && object.name_verified) return object.id ? `${object.name} (${object.id})` : object.name;
    return t("chat.approval.object_unverified", { id: object.id ?? object.type });
  };
  const rows = () => {
    const { summary } = props.approval;
    const object = objectLabel();
    return [
      ...(text(summary.where) ? [{ label: t("chat.approval.fact.where"), value: text(summary.where) }] : []),
      ...(object ? [{ label: t("chat.approval.fact.object"), value: object }] : []),
      ...(summary.quantity !== null ? [{ label: t("chat.approval.fact.quantity"), value: String(summary.quantity) }] : []),
      ...(summary.amount ? [{ label: t("chat.approval.fact.amount"), value: [summary.amount.value, summary.amount.currency].filter(Boolean).join(" ") }] : []),
      { label: t("chat.approval.fact.plugin"), value: `${facts().plugin.name} · ${t(`chat.approval.tier.${facts().plugin.tier ?? "unknown"}`)}` },
      { label: t("chat.approval.fact.tool"), value: <code class="font-mono">{facts().tool}</code> },
      // Sin objeto resuelto, los argumentos son lo único que dice sobre qué actúa.
      ...(object && facts().object?.name_verified ? [] : facts().arguments_preview.map((arg) => ({ label: arg.name, value: arg.value }))),
      ...(props.approval.agent_note ? [{ label: t("chat.approval.fact.agent_note"), value: props.approval.agent_note }] : []),
    ];
  };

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
      const code = error instanceof ExtensionsApiError ? error.code : null;
      if (code && NOTICES.has(code)) {
        setFailure({ failure: { what: t(`chat.approval.error.${code}`), detail: "" }, notice: true });
        props.onChanged();
      } else setFailure({ failure: asFailure(error), notice: false });
    } finally {
      setBusy(null);
    }
  }

  const settled = () => ["approved", "rejected", "expired", "consumed"].includes(view());
  return (
    <ApprovalCard
      data-approval={props.approval.approval_id}
      icon={<ShieldAlert size={18} />}
      title={title()}
      subtitle={t("chat.approval.subtitle")}
      status={<Show when={settled()}><Badge tone={view() === "approved" || view() === "consumed" ? "success" : "neutral"}>{t(`chat.approval.state.${view()}`)}</Badge></Show>}
      detail={text(props.approval.summary.loses) ? t(props.approval.kind === "delete" ? "chat.approval.loses" : "chat.approval.effect", { what: text(props.approval.summary.loses) }) : undefined}
      facts={rows()}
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
