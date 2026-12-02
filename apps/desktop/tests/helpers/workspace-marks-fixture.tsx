import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { MarcaDeWorkspace } from "../../../../packages/shell/src/shell/WorkspaceMarks";

export function mountWorkspaceMark(
  root: HTMLElement,
  getProps: () => Parameters<typeof MarcaDeWorkspace>[0],
) {
  return render(() => <MarcaDeWorkspace {...getProps()} />, root);
}

export { createSignal };
