/** Attaching and queueing from Desk to a cloud task, bundled with one Solid for `queue-attachments.test.ts`. */
export { createRoot, createSignal } from "solid-js";
export { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
export { createAttachments } from "../../../../packages/features/chat/src/queries/attachments.ts";
export { createSendGates } from "../../../../packages/features/chat/src/queries/send-gates.ts";
export { createDraftsStore } from "../../../../packages/features/drafts/src/index.ts";
export { createDeskStrip } from "../../../../packages/features/projects/src/queries/desk-strip.ts";
export { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";
export { adjuntador } from "../../../../packages/features/chat/src/model/browserFiles.ts";
export { mayUseFeature } from "../../../../packages/host/src/machine.ts";
