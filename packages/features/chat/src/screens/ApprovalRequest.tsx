/**
 * Una aprobación que espera a una persona, en el chat y en la vista `?approval`. El título lo escribe el
 * autor del plugin; los hechos los pone el servidor: el objeto y dónde, a la vista; lo técnico, en «Ver detalle».
 * Decidida, se ve resuelta: el aviso a la tarea sale solo y no se le pide nada más a la persona.
 */
import ShieldAlert from "lucide-solid/icons/shield-alert";
import { createSignal, Show } from "solid-js";
import { type ApprovalRow, approvalNoticeKey, approvalText } from "../../../../platform-client/src/approval-text.ts";
import { type Approval, approvalView, decideApproval } from "../../../../platform-client/src/extension-approvals.ts";
import type { ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { ApprovalCard } from "../../../../ui/src/ApprovalCard";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, detalleDe, statusFromFailure, type Failure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";

export type ApprovalDecision = "approve" | "reject" | "continue";

export default function ApprovalRequest(props: {
  approval: Approval;
  options: ExtensionsCallOptions;
  now: number;
  /** Ya decidida: avisa a la tarea. `false` si no se le pudo avisar. Sin él, la vista no tiene tarea a la que escribir. */
  onDecided?: (decision: ApprovalDecision, approval: Approval) => Promise<boolean>;
  /** La tarea ya lo sabe o está trabajando: no hay nada que avisarle. */
  quiet?: boolean;
  /** Decidida aquí antes de recargar y la tarea no se enteró: ofrece avisarle. */
  untold?: boolean;
  /** Tras decidir, o si el servidor dice que ya no estaba pendiente: hay que releer. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = createSignal<ApprovalDecision | null>(null);
  const [failure, setFailure] = createSignal<{ failure: Failure; notice: boolean } | null>(null);
  /** Lo que decidió aquí la persona: manda hasta que la lectura del servidor lo confirme. */
  const [decided, setDecided] = createSignal<"approve" | "reject" | null>(null);
  const [untold, setUntold] = createSignal(false);
  const view = () => {
    const read = approvalView(props.approval, props.now);
    return read === "decide" && decided() ? (decided() === "reject" ? "rejected" : "continue") : read;
  };
  const text = () => approvalText(props.approval, t, lengua());

  async function run(decision: ApprovalDecision) {
    if (busy()) return;
    setBusy(decision);
    setFailure(null);
    try {
      if (decision !== "continue") {
        await decideApproval(props.approval.approval_id, decision, props.options);
        setDecided(decision);
      }
      // Decidir ya valió. El aviso espera en la cola si la tarea está ocupada; solo si ni eso se pudo queda un botón.
      let why: unknown = null;
      const told = (await props.onDecided?.(decided() ?? decision, props.approval).catch((error) => { why = error; return false; })) ?? true;
      setUntold(!told);
      if (!told) setFailure({ failure: { what: t("chat.approval.not_told"), detail: why ? detalleDe(why) : "" }, notice: true });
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

  /** Aprobada sin usar ya está decidida, aunque la tarea no la haya repetido todavía. */
  const state = () => (view() === "continue" ? "approved" : view());
  const canTell = () => Boolean(props.onDecided) && !busy() && (untold() || props.untold || (view() === "continue" && !props.quiet));
  const facts = (rows: ApprovalRow[]) => rows.map((row) => ({ label: row.label, value: row.code ? <code class="font-mono">{row.value}</code> : row.value }));
  const settled = () => ["approved", "rejected", "expired", "consumed"].includes(state());
  return (
    <ApprovalCard
      data-approval={props.approval.approval_id}
      icon={<ShieldAlert size={18} />}
      title={text().title}
      subtitle={settled() ? undefined : t("chat.approval.needed")}
      status={<Show when={settled()}><Badge tone={state() === "approved" || state() === "consumed" ? "success" : "neutral"}>{t(`chat.approval.state.${state()}`)}</Badge></Show>}
      detail={settled() ? undefined : text().effect ?? undefined}
      facts={settled() ? undefined : facts(text().rows)}
      more={{ label: t("chat.approval.details"), facts: facts(settled() ? [...text().rows, ...text().details] : text().details) }}
      notice={
        <>
          <Show when={view() === "waiting_admin" || view() === "waiting_other"}>
            <StatusNote status={statusFromFailure({ what: t(`chat.approval.${view()}`), detail: "" }, "notice")} />
          </Show>
          <Show when={props.untold && !failure() && !busy()}>
            <StatusNote status={statusFromFailure({ what: t("chat.approval.not_told"), detail: "" }, "notice")} />
          </Show>
          <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f().failure, f().notice ? "notice" : undefined)} />}</Show>
        </>
      }
      actions={view() === "decide" || canTell() ? (
          <Show
            when={view() === "decide"}
            fallback={<Button variant="secondary" size="sm" onClick={() => void run("continue")}>{t("chat.approval.continue")}</Button>}
          >
            <Button variant="secondary" size="sm" disabled={Boolean(busy())} onClick={() => void run("reject")}>{t("chat.approval.reject")}</Button>
            <Button size="sm" disabled={Boolean(busy())} onClick={() => void run("approve")}>{t("chat.approval.approve")}</Button>
          </Show>
      ) : undefined}
    />
  );
}
