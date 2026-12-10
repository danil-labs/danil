import { getTaskHistory } from "../queries";
import { listen } from "../../../../host/src/serviceEvents.ts";
import { createMemo, createResource, onCleanup, onMount } from "solid-js";
import { asFailure, type Failure } from "../../../../ui/src/Failure";

export function createTaskWork(
  scope: () => { project: string; id: string } | undefined,
  onFailure?: (failure: Failure) => void,
) {
  const target = createMemo(scope, undefined, {
    equals: (a, b) => a?.project === b?.project && a?.id === b?.id,
  });
  const result = createResource(target, (value) =>
    getTaskHistory(value)
      .catch((e) => {
        onFailure?.(asFailure(e));
        return undefined;
      }),
  );
  onMount(() => {
    const stop = listen<{ project: string; session: string }>("session", (e) => {
      const current = target();
      if (current && e.payload.project === current.project && e.payload.session === current.id) void result[1].refetch();
    });
    onCleanup(() => void stop.then((f) => f()));
    const tasksChanged = (event: Event) => {
      const project = (event as CustomEvent<{ project: string }>).detail?.project;
      if (target()?.project === project) void result[1].refetch();
    };
    window.addEventListener("harness:tasks-changed", tasksChanged);
    onCleanup(() => window.removeEventListener("harness:tasks-changed", tasksChanged));
  });
  return result;
}
