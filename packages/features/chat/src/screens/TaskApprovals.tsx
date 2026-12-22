/**
 * Las aprobaciones que espera la tarea abierta, sobre la caja. Se piden al abrir la tarea, cuando una
 * herramienta responde `approval_required` y al terminar un turno que usó herramientas MCP (no todos los
 * proveedores entregan el resultado). No hay sondeo. Al decidir se relee.
 */
import { createEffect, createMemo, createSignal, For, on, onCleanup, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { approvalMessage, approvalNoticeId } from "../../../../platform-client/src/approval-text.ts";
import { type Approval, taskApprovals } from "../../../../platform-client/src/extension-approvals.ts";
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
  /** Hay un turno en marcha. */
  busy: boolean;
  /** Manda el aviso o lo deja en la cola de la tarea; `id` es el mismo en cada intento. */
  send: (text: string, id: string) => Promise<boolean>;
}) {
  const [state, setState] = createStore<{ items: Approval[] }>({ items: [] });
  /** Con la misma identidad entre lecturas: la tarjeta conserva su aviso. */
  const setItems = (items: Approval[]) => setState("items", reconcile(items, { key: "approval_id" }));
  /** De las que la tarea ya sabe, o cuyo aviso espera en su cola. Se ven resueltas hasta que cierra un turno. */
  const [told, setTold] = createSignal<ReadonlySet<string>>(new Set());
  /** Avisadas y con un turno ya cerrado: la tarjeta se retira. */
  const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set());
  /** La clave del aviso de una aprobada en otro lado: no es la de la decisión, que pudo haber salido ya. */
  const again = new Map<string, string>();
  /** Las que la persona tocó y ya no estaban pendientes: se quedan con su estado y el motivo. */
  const [touched, setTouched] = createSignal<ReadonlySet<string>>(new Set());
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => { if (state.items.length) setNow(Date.now()); }, TICK_MS);
  let flight: AbortController | null = null;
  let gone = false;
  onCleanup(() => { gone = true; clearInterval(clock); flight?.abort(); });

  const asked = createMemo(() => requiredApprovalIds(props.msgs).join(","));

  async function load() {
    flight?.abort();
    const mine = (flight = new AbortController());
    try {
      const items = await taskApprovals(props.taskId, [...touched()].filter((id) => !closed().has(id)), { ...props.options, signal: mine.signal });
      if (mine.signal.aborted) return;
      setNow(Date.now());
      setItems(items);
    } catch {
      // Lo ya pintado se queda. Sin lista no hay tarjeta, y el agente trae el enlace en `approve_url`.
    }
  }

  createEffect(on(() => props.taskId, () => { setItems([]); setTold(new Set<string>()); setClosed(new Set<string>()); again.clear(); setTouched(new Set<string>()); }, { defer: true }));
  createEffect(on([() => props.taskId, () => props.options.context, () => props.options.workspaceId, asked], ([task]) => { if (task) void load(); }));

  createEffect(on(() => props.busy, (busy, before) => {
    if (!before || busy) return;
    setClosed(told());
    if (props.msgs.some((msg) => msg.paso?.mcpApp)) void load();
  }, { defer: true }));

  /** `task` es la de la tarjeta: `send` escribe en la abierta, y la persona pudo cambiar mientras se decidía. */
  async function tell(task: string, decision: ApprovalDecision, approval: Approval): Promise<boolean> {
    if (gone || task !== props.taskId) return false;
    const id = approval.approval_id, rejected = decision === "reject";
    if (decision === "continue" && !again.has(id)) again.set(id, `${approvalNoticeId(id, false)}-${crypto.randomUUID()}`);
    const sent = await props.send(approvalMessage(id, rejected, t), decision === "continue" ? again.get(id)! : approvalNoticeId(id, rejected));
    if (sent) setTold((ids) => new Set([...ids, approval.approval_id]));
    return sent;
  }

  function changed(id: string) {
    setTouched((ids) => new Set([...ids, id]));
    void load();
  }

  const open = () => state.items.filter((item) => !closed().has(item.approval_id) && (touched().has(item.approval_id) || isOpenApproval(item, now())));
  return (
    <For each={open()}>
      {(approval) => {
        const task = untrack(() => props.taskId);
        return <ApprovalRequest approval={approval} options={props.options} now={now()} quiet={props.busy || told().has(approval.approval_id)} onDecided={(decision, item) => tell(task, decision, item)}
          onChanged={() => { if (!gone && task === props.taskId) changed(approval.approval_id); }} />;
      }}
    </For>
  );
}
