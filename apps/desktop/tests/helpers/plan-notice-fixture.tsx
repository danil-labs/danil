import "../../src/locales/catalogs";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { aplicarLengua } from "../../src/lib/i18n";
import { PlanNotice } from "../../../../packages/features/chat/src/screens/PlanNotice";
import { peekPlanNotice, readPlanNotice, type PlanNoticeReader } from "../../../../packages/features/chat/src/queries/plan-notice";
import { clearPlanAccessCache } from "../../../../packages/platform-client/src/organization-access";
import { setActiveWorkspaceContext } from "../../../../packages/session/src/workspace-context";

type Reply = { status: number; body: unknown };

/**
 * El aviso montado como lo monta la celda del chat: `workspace` sale de los grupos del riel, que se emiten de
 * nuevo (objeto nuevo) con cada cambio ajeno. La lectura es la real (`readPlanNotice`, caché compartida de 30 s)
 * con el transporte y el reloj de la prueba.
 */
export function createPlanNoticeHarness() {
  aplicarLengua();
  clearPlanAccessCache();
  setActiveWorkspaceContext("ctx_A");
  let clock = 1_000_000;
  const sends: Array<{ path: string; context: string | undefined }> = [];
  const signals: AbortSignal[] = [];
  let waiting: Array<(reply: Reply) => void> = [];
  const send = ((_method: string, path: string, _body?: unknown, _key?: string, context?: string) => {
    sends.push({ path, context });
    return new Promise<Reply>((resolve) => waiting.push(resolve));
  }) as never;
  const reader: PlanNoticeReader = {
    read: (context, signal) => {
      signals.push(signal);
      return readPlanNotice(context, signal, { send, now: () => clock });
    },
    peek: (context) => peekPlanNotice(context, () => clock),
  };
  const [rail, setRail] = createSignal({ workspace: "w1" as string | null }, { equals: false });
  return {
    sends,
    signals,
    advance: (ms: number) => { clock += ms; },
    reply: (reply: Reply) => { const pending = waiting; waiting = []; for (const resolve of pending) resolve(reply); },
    reemit: (workspace: string | null) => setRail({ workspace }),
    setContext: setActiveWorkspaceContext,
    mount: (root: HTMLElement) => render(() => <PlanNotice workspace={rail().workspace} reader={reader} />, root),
  };
}
