import { render } from "solid-js/web";
import { WebWorkspacePicker } from "../../../../packages/shell/src/shell/WebWorkspacePicker";
import type { WorkspacePicker } from "../../../../packages/session/src/workspace-picker";

/** El «+» de la web (paso «danil») con un selector falso: lo que ve cada tipo de cuenta. */
export function mountPicker(root: HTMLElement, picker: WorkspacePicker) {
  return render(() => <WebWorkspacePicker picker={picker} close={() => {}} add={async () => {}} />, root);
}
