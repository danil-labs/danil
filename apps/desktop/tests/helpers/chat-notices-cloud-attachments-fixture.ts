/** Bundled chat query factories and StatusNote for `chat-notices-cloud-attachments.test.ts`. */
export { createRoot, createSignal } from "solid-js";
export { render } from "solid-js/web";
export { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
export { createHandover } from "../../../../packages/features/chat/src/queries/handover.ts";
export { createSend } from "../../../../packages/features/chat/src/queries/send.ts";
export { handleSendFailure } from "../../../../packages/features/chat/src/queries/send-failure.ts";
export { createSendGates } from "../../../../packages/features/chat/src/queries/send-gates.ts";
export { createAttachments } from "../../../../packages/features/chat/src/queries/attachments.ts";
export { StatusNote } from "../../../../packages/ui/src/StatusNote.tsx";
export { statusOf } from "../../../../packages/ui/src/lib/status/index.ts";
export { elegirLengua, registrarCatalogo } from "../../../../packages/ui/src/lib/i18n.ts";
export { WORDS } from "../../../../packages/ui/src/words.ts";
