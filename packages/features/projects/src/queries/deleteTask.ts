import { errorCode } from "../../../../ui/src/lib/errorCode.ts";
import { callEngine, type InvokeOptions } from "../../../../engine-client/src/client";
import { type LifecycleSupport, previewOrUnsupported } from "./delete-support.ts";
import { t } from "../../../../ui/src/lib/i18n";
import { detalleDe, prosaDe } from "../../../../ui/src/Failure";

export type DeleteMember = {
  workspace: string;
  project: string;
  id: string;
  title: string;
  working: boolean;
  files: { path: string; hash: string }[];
  inspection: { status: "complete" | "failed"; error?: unknown };
  /** Engines with per-member integration in the preview; older ones omit it. */
  integration?: "none" | "merged" | "unmerged" | "unchecked";
};
export type DeletePreview = { members: DeleteMember[]; consent?: string | null; expires_at?: number };
export type Integration = "merged" | "unmerged" | "unconfirmed";
export type DeleteResult = {
  status: "complete" | "partial";
  applied: { project: string; id: string }[];
  failures: { project: string; id: string; error: unknown }[];
};
/** `members` is the task plus the subtasks the confirmation announced. */
export type DeleteTarget = { project: string; id: string; workspace: string | null; members?: number; support: LifecycleSupport; machineName: string; folderName: (project: string) => string; options: InvokeOptions; panelId: (id: string) => string };

export const memberKey = (member: DeleteMember) => JSON.stringify([member.project, member.id]);

export function failureText(failure: unknown): string {
  if (errorCode(failure) === "task_family_busy") return t("projects.sessions.delete_busy");
  const message = prosaDe(failure);
  const detail = detalleDe(failure);
  return detail && detail !== message ? `${message}\n${detail}` : message;
}

export const previewTaskLifecycle = (
  args: Record<string, unknown>,
  options?: InvokeOptions,
): Promise<(DeletePreview)> =>
  callEngine<(DeletePreview)>("task_lifecycle_preview", args, options);

export { lifecycleSupport, type LifecycleSupport, TASK_LIFECYCLE_FEATURE } from "./delete-support.ts";

/** The engine's preview, or `"unsupported"` (`delete-support.ts`). */
export const previewDeletion = (target: Pick<DeleteTarget, "support" | "options">, args: Record<string, unknown>) =>
  previewOrUnsupported(target, () => previewTaskLifecycle(args, target.options));

export const applyTaskLifecycle = (
  args: Record<string, unknown>,
  options?: InvokeOptions,
): Promise<(DeleteResult)> =>
  callEngine<(DeleteResult)>("task_lifecycle_apply", args, options);

// The preview's `integration` decides. Older engines fall back to the finish check, whose `not_finished` also
// flags a worktree without commits of its own and does not tell unmerged from unchecked: those stay unconfirmed.
export async function integrationChecks(list: DeleteMember[], options: InvokeOptions): Promise<ReadonlyMap<string, Integration>> {
  const result = new Map<string, Integration>();
  for (const member of list) {
    if (member.integration === "none" || member.integration === "merged") result.set(memberKey(member), "merged");
    else if (member.integration === "unmerged") result.set(memberKey(member), "unmerged");
  }
  const deadline = Date.now() + 20_000;
  const queue = list.filter(member => member.inspection.status === "complete" && member.integration === undefined);
  const worker = async () => {
    for (let member = queue.shift(); member && Date.now() < deadline; member = queue.shift()) {
      const blockers = await callEngine<{ not_finished: boolean }>("task_blockers", { project: member.project, id: member.id, finish: true }, options).catch(() => null);
      if (blockers && !blockers.not_finished) result.set(memberKey(member), "merged");
    }
  };
  await Promise.race([Promise.all(Array.from({ length: 4 }, worker)), new Promise(resolve => setTimeout(resolve, Math.max(0, deadline - Date.now())))]);
  return new Map(result);
}

