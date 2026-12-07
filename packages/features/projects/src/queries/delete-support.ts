import { isUnknownCommand } from "../../../../engine-client/src/support.ts";

export const TASK_LIFECYCLE_FEATURE = "task_lifecycle_v1";

/**
 * What the machine's feature list says about deletion with review. An empty or missing list means the window does
 * not know (the web can receive an empty one for an engine that has the feature), not that the engine lacks it.
 */
export type LifecycleSupport = "yes" | "no" | "unknown";

export function lifecycleSupport(features: readonly string[] | null | undefined): LifecycleSupport {
  if (!features?.length) return "unknown";
  return features.includes(TASK_LIFECYCLE_FEATURE) ? "yes" : "no";
}

/**
 * The preview, or `"unsupported"` when deletion with review is not possible there: the known feature list lacks
 * it, or the engine answered that it does not know the command. With an unknown list the engine is asked; the
 * preview changes nothing. Any other failure is thrown.
 */
export async function previewOrUnsupported<P>(target: { support: LifecycleSupport }, preview: () => Promise<P>): Promise<P | "unsupported"> {
  if (target.support === "no") return "unsupported";
  try {
    return await preview();
  } catch (failure) {
    if (isUnknownCommand(failure)) return "unsupported";
    throw failure;
  }
}
