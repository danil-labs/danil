/** The cold start of Desk with the machines router installed late, bundled with one Solid for `workspace-startup-org-context.test.ts`. */
export { createEffect, createRoot, createSignal } from "solid-js";
export { callEngine, setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
export { createAttachments } from "../../../../packages/features/chat/src/queries/attachments.ts";
export { createAttachmentsMount } from "../../../../packages/features/chat/src/queries/attachments-mount.ts";
export { createWorkspaceStore, reconciliar } from "../../../../packages/features/workspace/src/index.ts";
export { createWorkspaces } from "../../../../packages/features/settings/src/queries/workspaces-store.ts";
export { Fleet } from "../../../../packages/features/machines/src/model/fleet/index.ts";
export { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
export { createDeskAutoWakeController } from "../../../../packages/features/machines/src/model/desk-cloud-sync.ts";
export { refresh, relistRestoredContext, slicesChanged } from "../../../../packages/features/machines/src/queries/account-events.ts";
export { sessionRefresh } from "../../../../packages/session/src/sessionRefresh.ts";
export { saveLastTask } from "../../../../packages/session/src/lastTask.ts";
export { confirmWorkspaceSelection, displayWorkspaceContext, setDisplayWorkspaceContext } from "../../../../packages/session/src/workspace-context.ts";
export { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";
