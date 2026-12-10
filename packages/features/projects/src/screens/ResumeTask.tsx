import { recreateTaskWork } from "../queries";
import { Show, Suspense, createSignal, lazy } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { statusFromFailure, asFailure, type Failure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";

const BaseBranchPicker = lazy(() => import("./BaseBranchPicker"));

export function ResumeTask(props: { project: string; id: string; onChanged: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  async function resume() {
    if (busy()) return;
    setBusy(true);
    setFailure(null);
    try {
      await recreateTaskWork(props.project, props.id);
      props.onChanged();
    } catch (e) {
      setFailure(asFailure(e));
    } finally {
      setBusy(false);
    }
  }
  return <div class="grid w-full gap-2 p-3 text-sm">
    <p class="m-0 text-neutral-500">{t("history.resume_description")}</p>
    <Suspense fallback={null}><BaseBranchPicker project={props.project} preference disabled={busy()} /></Suspense>
    <Button variant="outline" disabled={busy()} onClick={() => void resume()}>{t("history.resume")}</Button>
    <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
  </div>;
}
