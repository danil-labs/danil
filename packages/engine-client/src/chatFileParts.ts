/**
 * The raw bytes of a file the chat names, when it is outside the task trees:
 * a loose path on the machine (`file_read_part`) or an old relative attachment
 * `entradas/…` (`attachment_read_part`). The engine extension
 * `chat_file_parts_v1` announces both; it sits outside the compatibility hash,
 * like `tree_parts_v1`, and the parts have the same shape as `TreePart`, so
 * `readTreeFile` assembles them. The engine checks that the file belongs to
 * the task and refuses anything else.
 */
import { readTreeFile, type TreePart } from "./treeParts.ts";

/** Announced by the engine that knows `file_read_part` and `attachment_read_part`. */
export const CHAT_FILE_PARTS_FEATURE = "chat_file_parts_v1";

/** The engine refuses more than this per file (`MAX_DOWNLOAD_BYTES`); the client stops before asking. */
export const MAX_CHAT_FILE_BYTES = 100 * 1024 * 1024;

/** Old attachments are named relative to the task's input folder. */
export const isAttachmentRel = (path: string) => path.startsWith("entradas/");

export type ChatFilePartCommand = "file_read_part" | "attachment_read_part";

/** The command and arguments that read one part of `path` for the task. */
export function chatFilePartRequest(
  task: { project: string; session: string },
  path: string,
  offset: number,
  size: number,
  revision?: string,
): { command: ChatFilePartCommand; args: Record<string, unknown> } {
  const base = { project: task.project, session: task.session, offset, size, revision: revision ?? null };
  return isAttachmentRel(path)
    ? { command: "attachment_read_part", args: { ...base, rel: path } }
    : { command: "file_read_part", args: { ...base, path } };
}

/**
 * The whole file, part after part, through `call` (the window's `invoke`, the
 * relay or the phone's host). An engine without the extension rejects the
 * first call: the caller treats that like "no bytes here".
 */
export function readChatFile(
  task: { project: string; session: string },
  path: string,
  call: (command: ChatFilePartCommand, args: Record<string, unknown>) => Promise<TreePart>,
  options: { onProgress?: (done: number, total: number) => void; signal?: { aborted: boolean } } = {},
): Promise<{ bytes: Uint8Array; mime: string }> {
  return readTreeFile((offset, size, revision) => {
    const { command, args } = chatFilePartRequest(task, path, offset, size, revision);
    return call(command, args);
  }, { ...options, max: MAX_CHAT_FILE_BYTES });
}
