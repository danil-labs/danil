/**
 * Las aprobaciones que espera la tarea abierta, sobre la caja. Se piden al abrir la tarea y cuando una
 * herramienta responde `approval_required`; no hay sondeo. Al decidir se relee.
 */
import { createEffect, createMemo, createSignal, For, on, onCleanup } from "solid-js";
import { type Approval, listApprovals } from "../../../../platform-client/src/extension-approvals.ts";
import type { ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { t } from "../../../../ui/src/lib/i18n";
import { isOpenApproval, requiredApprovalIds } from "../model/approvals";
import type { Msg } from "../model/messageTypes";
import ApprovalRequest, { type ApprovalDecision } from "./ApprovalRequest";

/** El reloj solo quita botones vencidos; medio minuto alcanza. */
const TICK_MS = 30_000;

export default function TaskApprovals(props: {
  taskId: string;
  msgs: readonly Msg[];
  options: ExtensionsCallOptions;
  send: (text: string) => Promise<boolean>;
}) {
  const [items, setItems] = createSignal<Approval[]>([]);
  /** Aprobadas de las que la tarea ya sabe: no se ofrece «Continuar» mientras el agente repite la llamada. */
  const [told, setTold] = createSignal<ReadonlySet<string>>(new Set());
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => { if (items().length) setNow(Date.now()); }, TICK_MS);
  let flight: AbortController | null = null;
  onCleanup(() => { clearInterval(clock); flight?.abort(); });

  const asked = createMemo(() => requiredApprovalIds(props.msgs).join(","));

  async function load() {
    flight?.abort();
    const mine = (flight = new AbortController());
    try {
      const page = await listApprovals({ taskId: props.taskId, limit: 50 }, { ...props.options, signal: mine.signal });
      if (mine.signal.aborted) return;
      setNow(Date.now());
      setItems(page.items);
    } catch {
      // Lo ya pintado se queda. Sin lista no hay tarjeta, y el agente trae el enlace en `approve_url`.
    }
  }

  createEffect(on(() => props.taskId, () => { setItems([]); setTold(new Set<string>()); }, { defer: true }));
  createEffect(on([() => props.taskId, () => props.options.context, () => props.options.workspaceId, asked], ([task]) => { if (task) void load(); }));

  async function tell(decision: ApprovalDecision, approval: Approval): Promise<boolean> {
    const sent = await props.send(t(decision === "reject" ? "chat.approval.message.reject" : "chat.approval.message.approve", { id: approval.approval_id }));
    if (sent) setTold((ids) => new Set([...ids, approval.approval_id]));
    return sent;
  }

  const open = () => items().filter((item) => isOpenApproval(item, now()) && !told().has(item.approval_id));
  return (
    <For each={open()}>
      {(approval) => <ApprovalRequest approval={approval} options={props.options} now={now()} onDecided={tell} onChanged={() => void load()} />}
    </For>
  );
}
