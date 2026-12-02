import "../../src/locales/catalogs";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { aplicarLengua } from "../../src/lib/i18n";
import { setCapabilities } from "../../../../packages/host/src/platform";
import SidebarUsageBar from "../../../../packages/shell/src/shell/SidebarUsageBar";
import { displayWorkspaceContext, setDisplayWorkspaceContext } from "../../../../packages/session/src/workspace-context";
import { readBootUsageSnapshot, writeBootUsageSnapshot } from "../../../../packages/session/src/rail-boot-hints";

export function mountSidebarUsageBar(
  root: HTMLElement,
  props: Parameters<typeof SidebarUsageBar>[0],
) {
  aplicarLengua();
  return render(() => <SidebarUsageBar {...props} />, root);
}

export {
  createSignal,
  setCapabilities,
  displayWorkspaceContext,
  setDisplayWorkspaceContext,
  readBootUsageSnapshot,
  writeBootUsageSnapshot,
};
