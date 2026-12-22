/**
 * La vista de `?approval`: una aprobación por su id (el enlace que da el agente) o todas las pendientes que
 * puede ver la persona, con la misma tarjeta del chat. Aquí no hay tarea a la que avisar: al decidir se dice
 * que vuelva a ella, y allí la tarjeta ofrece «Continuar».
 */
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { type Approval, findApproval, getApproval, listApprovals } from "../../../../platform-client/src/extension-approvals.ts";
import type { ExtensionsCallOptions } from "../../../../platform-client/src/extensions.ts";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { asFailure, statusFromFailure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import type { Status } from "../../../../ui/src/lib/status/index";
import { StatusNote } from "../../../../ui/src/StatusNote";
import ApprovalRequest from "./ApprovalRequest";

/** `approval` cambia dentro de la fila: la tarjeta no se vuelve a montar y conserva su aviso. */
type Row = { approval: () => Approval; show: (approval: Approval) => void; options: ExtensionsCallOptions };
const rowOf = (first: Approval, options: ExtensionsCallOptions): Row => {
  const [approval, show] = createSignal(first);
  return { approval, show: (next) => void show(next), options };
};

export default function ApprovalsView(props: {
  /** `""`: todas las pendientes. */
  id: string;
  /** La organización abierta primero; el enlace no dice de cuál es y se busca también en las demás. */
  scopes: () => ExtensionsCallOptions[];
  onClose: () => void;
}) {
  const [rows, setRows] = createSignal<Row[] | null>(null);
  const [status, setStatus] = createSignal<Status | null>(null);
  const [now, setNow] = createSignal(Date.now());
  const [next, setNext] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const flight = new AbortController();
  onCleanup(() => flight.abort());

  const notice = (what: string) => statusFromFailure({ what, detail: "" }, "notice");

  async function load(cursor?: string) {
    if (busy()) return;
    setBusy(true);
    setStatus(null);
    try {
      if (props.id) {
        const found = await findApproval(props.id, props.scopes().map((scope) => ({ ...scope, signal: flight.signal })));
        setRows(found ? [rowOf(found.approval, found.scope)] : []);
        if (!found) setStatus(notice(t("chat.approval.error.approval_not_found")));
      } else {
        const options = { ...props.scopes()[0], signal: flight.signal };
        const page = await listApprovals({ status: "pending", cursor }, options);
        const fresh = page.items.map((approval) => rowOf(approval, options));
        setRows((shown) => (cursor ? [...(shown ?? []), ...fresh] : fresh));
        setNext(page.nextCursor);
      }
      setNow(Date.now());
    } catch (error) {
      if (!flight.signal.aborted) setStatus(statusFromFailure(asFailure(error)));
    } finally {
      setBusy(false);
    }
  }

  /** Decidida o ya no pendiente: se relee solo esa. */
  async function refresh(row: Row) {
    const approval = await getApproval(row.approval().approval_id, row.options).catch(() => null);
    if (!approval || flight.signal.aborted) return;
    setNow(Date.now());
    row.show(approval);
    if (approval.status === "approved") setStatus(notice(t("chat.approval.back_to_task")));
  }

  onMount(() => void load());

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent class="flex max-h-[80vh] max-w-[560px] flex-col gap-3 overflow-y-auto" data-approvals-view="">
        <DialogTitle class="m-0 text-sm font-semibold">{t(props.id ? "chat.approval.view.one" : "chat.approval.view.list")}</DialogTitle>
        <Show when={rows() === null && !status()}><p class="m-0 text-sm text-neutral-500" role="status">{t("chat.approval.view.loading")}</p></Show>
        <For each={rows() ?? []}>
          {(row) => <ApprovalRequest approval={row.approval()} options={row.options} now={now()} onChanged={() => void refresh(row)} />}
        </For>
        <Show when={!props.id && rows()?.length === 0 && !status()}><p class="m-0 text-sm text-neutral-500">{t("chat.approval.view.empty")}</p></Show>
        <Show when={status()}>{(s) => <StatusNote status={s()} />}</Show>
        <div class="flex justify-end gap-2">
          <Show when={rows() === null && status()}><Button variant="secondary" size="sm" disabled={busy()} onClick={() => void load()}>{t("chat.approval.view.retry")}</Button></Show>
          <Show when={next()}>{(cursor) => <Button variant="secondary" size="sm" disabled={busy()} onClick={() => void load(cursor())}>{t("chat.approval.view.more")}</Button>}</Show>
          <Button variant="ghost" size="sm" onClick={props.onClose}>{t("chat.approval.view.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
