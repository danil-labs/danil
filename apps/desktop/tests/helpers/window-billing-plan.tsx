import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { windowBilling } from "../../../../packages/session/src/window-billing";
import { aplicarLengua } from "../../src/lib/i18n";
import "../../src/web/phrases";

type Transport = { call: (path: string, init?: RequestInit) => Promise<Response>; mutation: (path: string, init?: RequestInit) => Promise<Response> };

/**
 * Settings' plan (`windowBilling().account.plan`) mounted once with the window's active organization as a signal:
 * the test switches the organization and watches which organization's billing is read and painted (P1-6).
 */
export function mountPlan(root: HTMLElement, options: { initial: string | null; mountedProfileOrg: string | null; transportFor: (org: string) => Transport; roles: Record<string, string> }) {
  aplicarLengua();
  const [active, setActive] = createSignal<string | null>(options.initial);
  const unused = options.transportFor("unused");
  const organizations = {
    state: () => ({ kind: "ready", items: Object.entries(options.roles).map(([id, role]) => ({ id, name: id, role })), active: active() }),
    load: async () => {}, choose: async () => {}, subscribe: () => () => {},
  };
  const profile = { id: "user_A", active_organization_id: options.mountedProfileOrg };
  const billing = windowBilling(unused as never, profile as never, organizations as never, () => undefined, async () => null, options.transportFor as never, active);
  const dispose = render(() => billing.account!.plan!(), root);
  return { setActive, dispose };
}
