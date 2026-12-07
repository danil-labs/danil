#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem, tmpdir, totalmem } from "node:os";
import { dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { SKIPPED_EXIT_CODE, walkFiles } from "./git.mjs";
import { lowerPriority } from "./priority.mjs";
import { typecheckBin } from "./typescript.mjs";
import { quickRefusal, quickScope } from "./verify-scope.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "src-tauri");
const PLATFORM = { win32: "Windows", darwin: "macOS", linux: "Linux" }[process.platform] ?? process.platform;
const OTHER_PLATFORMS =
  process.platform === "darwin"
    ? "Windows and Linux"
    : process.platform === "win32"
      ? "macOS and Linux"
      : "Windows and macOS";

if (process.argv.includes("--remote")) {
  const { runRemote } = await import("./verify-remote.mjs");
  process.exit(await runRemote(process.argv.slice(2)));
}

const SKIP_RUST = process.argv.includes("--no-cargo");
const QUICK = process.argv.includes("--quick");
const BASE = process.argv.find((argument) => argument.startsWith("--base="))?.slice(7) ?? "origin/dev";
const rustBuild = { command: "cargo", env: process.env };

function undocumentedGuards() {
  const catalog = readFileSync(join(root, "docs/guards.md"), "utf8");
  const documented = new Set(
    catalog.split("\n").filter((line) => line.startsWith("|")).flatMap((line) =>
      [...line.matchAll(/`((?:scripts(?:\/guards)?|tests\/perf)\/[a-z-]+\.mjs)`/g)].map((match) => match[1]),
    ),
  );
  const scheduled = new Set(
    [...steps, ...rustSteps]
      .flatMap(([, , args = []]) => args)
      .filter((argument) => typeof argument === "string")
      .map((argument) => relative(root, argument).replaceAll("\\", "/"))
      .filter((argument) => (argument.startsWith("scripts/") || argument.startsWith("tests/perf/")) && argument.endsWith(".mjs") && !argument.includes(".test.")),
  );
  return [
    ...[...scheduled].filter((path) => !documented.has(path)).map((path) => `Step without a row: ${path}`),
    ...[...documented].filter((path) => !scheduled.has(path)).map((path) => `Row without a step: ${path}`),
  ];
}

const engineStep = ["The bundled engine is in place", process.execPath, [join(root, "scripts/engine.mjs"), "sidecar"], root];
const cliStep = ["The CLI forwards to the engine without opening a window", process.execPath, ["--test", join(root, "tests/unit/cli-forward.test.mjs")], root];
const rustSteps = [
  engineStep,
  ["cargo fmt", "cargo", ["fmt", "--check", "--", "--config-path", "rustfmt.toml"], backend],
  ["cargo check", rustBuild.command, ["check", "--locked", "--all-targets"], backend],
  ["cargo clippy", rustBuild.command, ["clippy", "--locked", "--all-targets"], backend],
  ["The window has permission for what it asks", process.execPath, [join(root, "scripts/guards/permissions.mjs")], root],
  ["cargo test", rustBuild.command, ["test", "--locked"], backend],
];

const steps = [
  ["Live activity shares one disclosure without crossing known turn boundaries", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-activity.test.ts")], root],
  ["Turn activity keeps lifecycle provenance and known start epochs", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/thread-activity.test.ts")], root],
  ["Activity presentation follows observed updates and pending cancellation", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/activity-presentation.test.ts")], root],
  ["Unified turn flow seals live details, keeps chronology and handles failures", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/chat-unified-turn-flow.test.ts")], root],
  ["Activity motion consumes each figure once before repeating", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/activity-motion.test.ts")], root],
  ["Tool rows keep command labels and disclose only additional output", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/step-row.test.ts")], root],
  ["Front modularization debt only decreases", process.execPath, [join(root, "scripts/guards/front-modularization.mjs")], root],
  ["Front modularization gates reject injected regressions", process.execPath, ["--test", join(root, "tests/unit/front-modularization.test.mjs")], root],
  ["Front boundary guard keeps zero R3/R9 violations and zero shell/chat R6 violations", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/front-boundaries-regression.test.mjs")], root],
  ["Solid reactive keys stay primitive (R1-R3) and their debt only decreases", process.execPath, [join(root, "scripts/guards/solid-reactive-keys.mjs")], root],
  ["The solid-reactive-keys guard catches six unstable keys and accepts six stable ones", process.execPath, ["--test", join(root, "tests/unit/solid-reactive-keys.test.mjs")], root],
  ["The activity dropdown starts at the bottom, follows live growth and pauses while scrolled up", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/activity-scroll.test.ts")], root],
  ["Antigravity sign-in tells loopback, hosted and headless OAuth apart and opens the manual code only when needed", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/antigravity-oauth-code.test.ts")], root],
  ["Creating or deleting a cloud task without a folder returns a fresh task list on web and Desk", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/cloud-folderless-tasks.test.ts")], root],
  ["Disk space: only storage_status counts and each level maps to its notice", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/disk-space.test.ts")], root],
  ["Messaging connector chips group channels by type and count their overflow", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/messaging-connectors-model.test.ts")], root],
  ["OAuth returns parse /oauth/return and validate and clear the pending context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/oauth-return.test.ts")], root],
  ["Port tunnels open once, copy a fresh ticket and degrade without the engine feature or the edge route", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/port-tunnels.test.ts")], root],
  ["Rail boot hints sanitize and persist groups, collapsed sections and agent counts", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/rail-boot-hints.test.ts")], root],
  ["Keyboard shortcuts detect the platform and use a browser-safe new-task shortcut on the web", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/shortcuts.test.ts")], root],
  ["Workspace logo assets go through the web and Desk edge", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-logo-assets.test.ts")], root],
  ["Package tests: packages/attention/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/attention/test/channels.test.ts"), join(root, "../../packages/attention/test/customization.test.ts"), join(root, "../../packages/attention/test/inbox.test.ts")], root],
  ["Package tests: packages/computers/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/assets.test.ts"), join(root, "../../packages/computers/test/capabilities.test.ts"), join(root, "../../packages/computers/test/connections.test.ts"), join(root, "../../packages/computers/test/event-recovery.test.ts"), join(root, "../../packages/computers/test/links.test.ts"), join(root, "../../packages/computers/test/memory.test.ts"), join(root, "../../packages/computers/test/registry.test.ts")], root],
  ["Package tests: packages/engine-client/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/engine-client/test/attachments.test.ts"), join(root, "../../packages/engine-client/test/attention.test.ts"), join(root, "../../packages/engine-client/test/background.test.ts"), join(root, "../../packages/engine-client/test/chatFileParts.test.ts"), join(root, "../../packages/engine-client/test/handover.test.ts"), join(root, "../../packages/engine-client/test/history.test.ts"), join(root, "../../packages/engine-client/test/sessionModel.test.ts"), join(root, "../../packages/engine-client/test/support.test.ts"), join(root, "../../packages/engine-client/test/treeParts.test.ts")], root],
  ["Package tests: packages/platform-client/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/edge-context.test.ts"), join(root, "../../packages/platform-client/test/generated.test.ts"), join(root, "../../packages/platform-client/test/idempotency.test.ts"), join(root, "../../packages/platform-client/test/messaging-events.test.ts"), join(root, "../../packages/platform-client/test/shared-read.test.ts")], root],
  ["Package tests: packages/ui/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/ui/test/accounts.test.ts"), join(root, "../../packages/ui/test/activity-narration.test.ts"), join(root, "../../packages/ui/test/astroMotion.test.ts"), join(root, "../../packages/ui/test/command.test.ts"), join(root, "../../packages/ui/test/slash.test.ts"), join(root, "../../packages/ui/test/steps.test.ts"), join(root, "../../packages/ui/test/tasks/agents.test.ts"), join(root, "../../packages/ui/test/tasks/card.test.ts"), join(root, "../../packages/ui/test/tasks/danil-services.test.ts"), join(root, "../../packages/ui/test/tasks/flat.test.ts"), join(root, "../../packages/ui/test/tasks/git.test.ts"), join(root, "../../packages/ui/test/tasks/model-presentation.test.ts"), join(root, "../../packages/ui/test/tasks/preview.test.ts"), join(root, "../../packages/ui/test/tasks/pull.test.ts"), join(root, "../../packages/ui/test/tasks/remote.test.ts"), join(root, "../../packages/ui/test/tasks/surfaces.test.ts"), join(root, "../../packages/ui/test/tasks/view.test.ts"), join(root, "../../packages/ui/test/tasks/workState.test.ts"), join(root, "../../packages/ui/test/toolMarks.test.ts"), join(root, "../../packages/ui/test/tools.test.ts"), join(root, "../../packages/ui/test/webLayout.test.ts")], root],
  ["Service capabilities are optional and versioned", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-service-capabilities.test.ts")], root],
  ["No legacy billing route in clients", process.execPath, [join(root, "scripts/guards/no-legacy-billing.mjs")], root],
  ["Legacy billing guard covers templates and absolute URLs in app and packages", process.execPath, ["--test", join(root, "tests/unit/no-legacy-billing.test.mjs")], root],
  ["Billing role scopes are fail-closed", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-scopes.test.ts")], root],
  ["Billing edge requests use pinned examples", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-api.test.ts")], root],
  ["Billing checkout returns use authoritative state", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-return.test.ts")], root],
  ["Crear workspace: Pro va a checkout y Team a createOrganization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/create-workspace-checkout.test.ts")], root],
  ["El «+» de la web montado: Free, de pago sin workspace y bloqueada", process.execPath, ["--test", join(root, "tests/unit/add-workspace-picker-ui.test.mjs")], root],
  ["El «+» de la web: sin organizaciones deshabilitadas (Free, de pago sin workspace, cancelada)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/add-workspace-destinations.test.ts")], root],
  ["Bienvenida post-pago: rename, workspaces y regla 10 por edgeUntil", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-onboarding.test.ts")], root],
  ["Uncertain organization checkouts keep their idempotency key", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-idempotency.test.ts")], root],
  ["Billing plan links are gated and preserve checkout parameters", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-settings-link.test.ts")], root],
  ["Billing page never hangs on the app skeleton or on loading, honors ?org= and the active organization, and never supposes Free", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/billing-page-boot.test.mjs")], root],
  ["Plan state is unknown, free or paid: unknown is never Free, gates stay fail-closed and no plan is cached under an empty context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-state.test.ts")], root],
  ["Settings' plan follows the window's active organization", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/window-billing-active-org.test.mjs")], root],
  ["Workspace context owns transition and material validity", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/workspace-context.test.ts")], root],
  ["Composer selection and catalogs have one owner", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-store.test.ts")], root],
  ["A task's permission mode is saved and re-read on the machine that runs it", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/task-permission-mode-routing.test.ts")], root],
  ["Composer skips engine RPCs in no_machines and recovers when a machine becomes ready", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/no-machines-composer.test.ts")], root],
  ["Drafts own text references attachments and rollback", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/drafts-store.test.ts")], root],
  ["Conversation handoff waits for terminal and stop settlement", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/conversation-handoff.test.ts")], root],
  ["Task queues own retention persistence and session scope", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/task-queues-store.test.ts")], root],
  ["Native and web replay share one scoped delivery policy", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/service-delivery.test.ts")], root],
  ["The web journal is bounded and settles pending readers", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-event-queue.test.ts")], root],
  ["Threads own transcript history and streaming reconciliation", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/threads-store.test.ts")], root],
  ["The recent read-only copy is bounded, keyed by machine, workspace and context, paints while reading and gives way to the live thread", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/offline-copy.test.ts")], root],
  ["The outbox persists unsent messages and delivers them in order, once, after a restart too", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/outbox.test.ts")], root],
  ["Question card: a confirmed answer stays in the thread until a later read brings it", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/question-card-r0.test.ts")], root],
  ["Service stream owns polling lifecycle and subscription filtering", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/service-stream.test.ts")], root],
  ["Project rows have one scoped owner and share cancellable reads", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/projects-resource.test.ts")], root],
  ["Returning to the web page kicks the relay sockets once per cooldown (visible, online, focus) and never while hidden; the bfcache pauses and restores them", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-relay-return.test.ts")], root],
  ["The web hands a ticket only to exact relay origins", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-relay-origins.test.ts")], root],
  ["Large attachment parts leave only to the upload bucket the CSP allows", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/upload-origin.test.ts")], root],
  ["The new-version notice compares the build id, not the tags the app adds", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-build-id.test.ts")], root],
  ["Web and Desk read the published mvp-v1 examples the same way", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/integration/mvp-contracts.test.mjs")], root],
  ["Session caches are revoked and erased on logout", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-session-storage.test.ts")], root],
  ["A new account resolves its organization once and redeems with one retry", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-organization-context.test.ts")], root],
  ["Signing out during a retry, the workspace wait and its cache stay with the session", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-session-wait.test.ts")], root],
  ["Machine preferences stay with the browser person", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-machine-preferences.test.ts")], root],
  ["Machine listings merge duplicate rows by machine ID", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/merge-by-machine.test.ts")], root],
  ["Hidden workspaces leave the rail, keep their place and stay with the browser person", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/hidden-workspaces.test.ts")], root],
  ["Account menus keep balances and redemption in their organization context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/group-account.test.ts")], root],
  ["A context whose machine list fails transiently keeps its machines and sockets; they leave only when it answers without them, refuses for good or leaves the set", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-inventory-keeps-sockets.test.ts")], root],
  ["Session machines isolate inventory, admission and account workspaces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/session-machines.test.ts")], root],
  ["One notice fanned out in the same turn reads machine_list once", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/refetch-machines-burst.test.mjs")], root],
  ["PR-3: a ticket 401 refreshes once per 30 s per context and blocks after 3, a foreign admission URL blocks, wake never retries under 1 s, and waking emits each notice once", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-ticket-cascade.test.ts")], root],
  ["Machine availability distinguishes loading, no_machines, offline, ready and unavailable", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-availability.test.ts")], root],
  ["Web GitHub account commands route over EdgeTransport without touching engine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-github-control-plane.test.ts")], root],
  ["The web window runs Desk's session contexts over the cookie, one X-Danil-Session per call", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-session-contexts.test.ts")], root],
  ["Session contexts isolate calls, groups and partial logout", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/session-contexts.test.ts")], root],
  ["Danil workspaces are added by the person, seeded once atomically and kept local on 404/501/403", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-added-sync.test.ts")], root],
  ["Danil workspaces come only from the active organization's machines, never a personal one", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-source.test.ts")], root],
  ["The added list goes through Desk's edge and the web cookie with CSRF, and its record stays per person and organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-added-transport.test.ts")], root],
  ["Messaging stays isolated from Desk and web", process.execPath, [join(root, "scripts/guards/messaging-isolation.mjs")], root],
  ["Messaging isolation guard rejects reintroduced transports", process.execPath, ["--test", join(root, "tests/unit/messaging-isolation.test.mjs")], root],
  ["Plugin proxy allows only messaging, agents and inventory and forwards their calls safely", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/messaging-proxy-and-mcp-app.test.ts")], root],
  ["Web uses platform without direct database dependencies", process.execPath, [join(root, "scripts/guards/web-platform.mjs")], root],
  ["El consentimiento gratuito conserva su política y destino (free-model-policy-load.test.ts)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-model-policy-load.test.ts")], root],
  ["El consentimiento gratuito conserva su política y destino (free-model-policy.test.ts)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-model-policy.test.ts")], root],
  ["El aviso MCP no absorbe mensajes ajenos ni modifica el historial", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-mcp-notice.test.ts")], root],
  ...(SKIP_RUST ? [] : [engineStep]),
  cliStep,
  ["The Danil launchers keep the CLI and refuse collisions", process.execPath, ["--test", join(root, "tests/unit/cli-path.test.mjs")], root],
  ["The project search merges repositories without duplicates", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/project-repositories.test.ts")], root],
  ["The project picker orders by use: tasks, last pick and creation, never the record date; hidden ones leave the cut and the count is of active tasks", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/project-picker-recent.test.ts")], root],
  ["The + of an AI account adds on the machine that serves the workspace, on or off", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-add-machine.test.ts")], root],
  ["Remote paths abbreviate the home directory and name the serving machine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/remote-path.test.ts")], root],
  ["The scope of --quick comes from the diff and stops without a green when in doubt", process.execPath, ["--test", join(root, "tests/unit/verify-scope.test.mjs")], root],
  ["The pre-push hook checks what the push changes", process.execPath, ["--test", join(root, "tests/unit/pre-push.test.mjs")], root],
  ["Local checks run at low priority and fail open", process.execPath, ["--test", join(root, "tests/unit/priority.test.mjs")], root],
  ["Types are checked with tsgo, and with tsc when tsgo does not start", process.execPath, ["--test", join(root, "tests/unit/typescript-bin.test.mjs")], root],
  ["Installing the hooks keeps a foreign core.hooksPath", process.execPath, ["--test", join(root, "tests/unit/install-hooks.test.mjs")], root],
  ["A release package cannot be built without the bundled tools", process.execPath, ["--test", join(root, "tests/unit/desktop-build.test.mjs")], root],
  ["A release artifact without its bundled tools is not published", process.execPath, ["--test", join(root, "tests/unit/desktop-release-verify.test.mjs")], root],
  ["Wave 2 thin danil and kn sidecars are downloaded, verified and pinned without breaking Wave 1 locks", process.execPath, ["--test", join(root, "tests/unit/engine-thin-cli.test.mjs")], root],
  ["All code is reviewable", process.execPath, [join(root, "scripts/guards/reviewable.mjs")], root],
  [
    "A guard without git says so and does not kill the chain",
    process.execPath,
    ["--test", join(root, "tests/unit/tree-git.test.mjs")],
    root,
  ],
  ["No process opens a console on Windows", process.execPath, [join(root, "scripts/guards/console-window.mjs")], root],
  ["What depends on productName says the same name, and Windows adopts the Terminus copy", process.execPath, [join(root, "scripts/guards/product-name.mjs")], root],
  ["The engine ships as danil-engine and its alias with the pinned bytes", process.execPath, [join(root, "scripts/guards/engine-names.mjs")], root],
  ["No process is awaited without a deadline", process.execPath, [join(root, "scripts/guards/processes.mjs")], root],
  ["The window is not built twice", process.execPath, [join(root, "scripts/guards/window.mjs")], root],
  ["Docs do not point to a missing file", process.execPath, [join(root, "scripts/guards/doc-paths.mjs")], root],
  ["Someone emits what the interface listens to", process.execPath, [join(root, "scripts/guards/bridge.mjs")], root],
  ["No backend error gets flattened", process.execPath, [join(root, "scripts/guards/service-errors.mjs")], root],
  ["Someone invokes what the backend registers", process.execPath, [join(root, "scripts/guards/commands.mjs")], root],
  ["The pinned engine speaks the copied contract", process.execPath, [join(root, "scripts/guards/contract.mjs")], root],
  ["The artifact runtime does not break silently", process.execPath, [join(root, "scripts/guards/artifact.mjs")], root],
  ["Carrying work to another machine copies in parts, resumes from the failed one and cleans up on cancel", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/carry-work.test.ts")], root],
  ["Chat visuals arrive in parts and fall back to tree_show on an older engine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-visual-parts.test.ts")], root],
  ["An agent row names its readers only when they differ from the rest", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-readers.test.ts")], root],
  ["The sidebar snapshot is saved bounded and debounced", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/shell-cache.test.ts")], root],
  ["History pages join by their turns and a failure can be retried", process.execPath, ["--test", "--experimental-strip-types", join(root, "..", "..", "packages/engine-client/test/history.test.ts")], root],
  ["Thread rows keep their key when saved and when prepending", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/thread-rows.test.ts")], root],
  ["The Folder panel retries by itself, does not pile up reads and keeps the last good result", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/tree-loader.test.ts")], root],
  ["The window opens with the light list and startup confirms it without skipping a denial", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/early-startup.test.ts")], root],
  ["A disk language pack keeps the translations of phrases that load later", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/language-pack-lazy-phrases.test.ts")], root],
  ["Phrases merge into their language in place, normalized like a registered catalog", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/i18n-merge-in-place.test.ts")], root],
  ["The release note comes in the app language", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/release-notes.test.ts")], root],
  ["Maayatʼaan ships as a built-in locale and survives a refresh", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/builtin-yua-locale.test.ts")], root],
  ["The maintenance panel reads the engine version each machine announces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/maintenance-version.test.ts")], root],
  ["The harness entry shows only for an organization admin", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-harness.test.ts")], root],
  ["A shared credential limit on one machine never blocks another machine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/shared-credential-multi-machine.test.ts")], root],
  ["The usage panel names the machines of each account, one row per subscription", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/usage-account-machines.test.ts")], root],
  ["Remote loopback logins listen only where the window can and deliver once", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/loopback-login-bridge.test.ts")], root],
  ["An agent page paginates tasks without separating subtasks from their parent", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-page-tasks.test.ts")], root],
  ["The launched subtasks rail drops the finished ones", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/delegated-rail.test.ts")], root],
  ["Task search ignores accents and finds several words", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/task-search.test.ts")], root],
  ["The agents dock sorts by state and fits in one row", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-dock.test.ts")], root],
  ["The sidebar joins tasks from all folders without repeating them", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-tasks.test.ts")], root],
  ["The sidebar filters by folder and agent and splits into sections or groups", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-view.test.ts")], root],
  ["The sidebar keeps the saved space view and folder filter while a workspace loads", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-loading-view.test.ts")], root],
  ["Workspace switch loading stays guarded by generation and skips cached or null switches", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/workspace-loading-attachments.test.ts")], root],
  ["Reapplying the same workspace (relay bounce, machine back, same list) never resets view, draft, rail or generation; A to B does", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-same-reapply.test.ts")], root],
  ["Desk cold start with the machines router installed after the startup selection reads the open workspace by its organization without a switch", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-startup-org-context.test.ts")], root],
  ["The left rail layout orders, toggles, collapses and adopts plugin sections without losing user preferences", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/rail-layout.test.ts")], root],
  ["The viewer keeps navigation and rejects retired channels", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/artifact-viewer.test.ts"), join(root, "tests/unit/artifact-download.test.ts")], root],
  ["The window lets no material out", process.execPath, [join(root, "scripts/guards/csp.mjs")], root],
  ["The terminal theme does not repaint the chrome", process.execPath, [join(root, "scripts/guards/terminal-themes.mjs")], root],
  ["The catalog defines what the code asks for", process.execPath, [join(root, "scripts/guards/locales.mjs")], root],
  ["Font sizes come from the scale", process.execPath, ["--experimental-strip-types", join(root, "scripts/guards/design-tokens.mjs")], root],
  ["The shared packages pass their tests", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/ui/test/*.test.ts"), join(root, "../../packages/ui/test/tasks/*.test.ts")], root],
  ["`cn` recognizes the text scale", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/cn-text-scale.test.ts")], root],
  ["The design package says the same as the desktop", process.execPath, ["--experimental-strip-types", join(root, "scripts/guards/shared-design.mjs")], root],
  ["What is already translated does not get hardcoded again", process.execPath, [join(root, "scripts/guards/literals.mjs")], root],
  ["Visible help text does not grow", process.execPath, [join(root, "scripts/guards/copy.mjs")], root],
  ["Comments do not grow or argue", process.execPath, [join(root, "scripts/guards/comments.mjs")], root],
  ["Source reads in tests respect the reviewed quota", process.execPath, [join(root, "scripts/guards/test-policy.mjs")], root],
  ["Tree icons are the package's", process.execPath, [join(root, "scripts/icons.mjs"), "--check"], root],
  ["Dropping a file does not depend on the screen", process.execPath, [join(root, "scripts/guards/drop.mjs")], root],
  ["No infinite animation repaints at 60 fps", process.execPath, [join(root, "scripts/guards/animations.mjs")], root],
  [
    "The trigger keeps the click that opens it",
    process.execPath,
    ["--test", join(root, "tests/unit/triggers.test.mjs")],
    root,
  ],
  [
    "A request fan-out respects its cap",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/pool.test.ts")],
    root,
  ],
  ["El barrido de target no toca lo que un cargo usa", process.execPath, ["--test", join(root, "tests/unit/sweep-targets.test.mjs")], root],
  [
    "A saved chat background that no longer exists paints nothing",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-background.test.ts")],
    root,
  ],
  [
    "The chat background is not erased by an older engine, does not cross workspaces and is painted once per change",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/chat-background-engine.test.ts")],
    root,
  ],
  [
    "An agent name gives an identifier the backend accepts",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-id.test.ts")],
    root,
  ],
  [
    "A formatter is reused and follows the language",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/format.test.ts")],
    root,
  ],
  [
    "Indicators read both forms of a measure",
    process.execPath,
    ["--test", join(root, "tests/unit/indicators.test.mjs")],
    root,
  ],
  [
    "The thread follows the agent and can be let go",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/paste.test.ts")],
    root,
  ],
  [
    "Quick replies read the same in the window and in what leaves the chat",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/next-steps.test.ts")],
    root,
  ],
  [
    "The bar picks the row, and the exact command leads",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/suggestions.test.ts")],
    root,
  ],
  [
    "/btw goes to the side only with an agent that declares it, and «Pasar al hilo» sends nothing",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/side-question.test.ts")],
    root,
  ],
  [
    "`!` commands stay aligned in the box and run without the indent",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "scripts/terminal-indent.test.ts")],
    root,
  ],
  [
    "The at-sign menu suggests delegates by name without clashing with material",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/recipient-menu.test.ts")],
    root,
  ],
  [
    "A recipient is painted apart from the material and moves with it",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/recipients.test.ts")],
    root,
  ],
  [
    "Pasting an image attaches it and pasting text does not",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/clipboard.test.ts")],
    root,
  ],
  [
    "Task activity does not steal focus from whoever is typing",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/focus.test.ts")],
    root,
  ],
  [
    "⌘A outside a field selects the clicked block, not the window",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/select-all.test.ts")],
    root,
  ],
  [
    "A reopened turn keeps its order",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/turn-order.test.ts"), join(root, "tests/unit/history-refs.test.ts")],
    root,
  ],
  [
    "The reply says which model answered",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/turn-model.test.ts")],
    root,
  ],
  [
    "The context meter comes from what the agent publishes",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/context-window.test.ts")],
    root,
  ],
  [
    "Slash command output is painted with its command",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/command-output.test.ts")],
    root,
  ],
  [
    "What is typed into a `!` hides secrets",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/command-input.test.ts")],
    root,
  ],
  [
    "A late fragment of a message returns to its bubble",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-delta.test.ts")],
    root,
  ],
  [
    "A turn with several subtasks and a message to one of them is not painted twice",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-delegation-thread.test.ts")],
    root,
  ],
  [
    "A service that comes back is not painted on screen",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/invoke-retry.test.ts")],
    root,
  ],
  [
    "Saving the Telegram token waits for a saturated window",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/telegram-section.test.ts")],
    root,
  ],
  [
    "New task opens its draft with the inherited sources",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/new-task.test.ts")],
    root,
  ],
  [
    "Dragging a task moves it and does not open it",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/move-task.test.ts")],
    root,
  ],
  [
    "An archived task leaves the list and not its tree",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/archived-tasks.test.ts")],
    root,
  ],
  [
    "History keeps the order of its author groups",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-authors.test.ts")],
    root,
  ],
  [
    "The branch shows on the row that has the tree",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-branch.test.ts")],
    root,
  ],
  [
    "A task card colors its folder and claims only the confirmed PR",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-hover-card.test.ts")],
    root,
  ],
  [
    "The row shows the command, not how it was launched",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/step-command.test.ts")],
    root,
  ],
  [
    "A source is named by its provider, not by the AppData copy",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/source-origin.test.ts")],
    root,
  ],
  [
    "The chat background shrinks by quality and size steps down to 1.5 MB",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/shrink-image.test.ts")],
    root,
  ],
  [
    "In the browser a workspace logo and background are read and changed in the account",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/web-workspace-assets.test.ts")],
    root,
  ],
  [
    "The chat paints no destination that executes",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/links.test.ts")],
    root,
  ],
  [
    "Ctrl+click or ⌘+click on a chat link opens it outside without asking",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/link-click.test.ts")],
    root,
  ],
  [
    "The backend is painted in the window language",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/prose.test.ts")],
    root,
  ],
  [
    "A usage window whose reset already passed reads as reset, not with the old usage",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/limits-window-left.test.ts"), join(root, "../../packages/computers/test/accounts.test.ts")],
    root,
  ],
  [
    "The selector keeps the provider",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/models.test.ts")],
    root,
  ],
  [
    "Danil Credits picker orders Ligero/Equilibrado/Avanzado, shows Danil · <mode> in the pill, and omits redundant Use button",
    process.execPath,
    ["--test", join(root, "tests/unit/danil-credits-picker.test.mjs")],
    root,
  ],
  [
    "A task changes CLI only when the engine, the machine and the idle session allow it, and the consent goes before the turn",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/provider-handover.test.ts")],
    root,
  ],
  [
    "Markdown is split without changing what is seen",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/markdown.test.ts")],
    root,
  ],
  [
    "What streaming computes in parts equals computing it at once",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/streaming-parity.test.ts")],
    root,
  ],
  [
    "Table columns are shared out by their text",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/markdown-table.test.ts")],
    root,
  ],
  [
    "Formulas are painted and money stays as text",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/markdown-math.test.ts")],
    root,
  ],
  [
    "The diff numbers lines where they are",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/diff.test.ts")],
    root,
  ],
  [
    "The diff marks the changed word and aligns both panes",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/diff-words.test.ts")],
    root,
  ],
  [
    "The permissions shortcut does not cycle what it cannot",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/modes.test.ts")],
    root,
  ],
  [
    "The tree does not hide what changed",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/tree.test.ts")],
    root,
  ],
  [
    "A tabular file reads as a table and not as text",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/csv.test.ts")],
    root,
  ],
  [
    "An image zooms within its limits",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/zoom.test.ts")],
    root,
  ],
  [
    "Each file carries its format's icon",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/icons.test.ts")],
    root,
  ],
  [
    "A cloud repository is painted as a repository",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/workdir-icon.test.ts")],
    root,
  ],
  [
    "A project has a stable color and a readable location",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/project-settings.test.ts")],
    root,
  ],
  [
    "ActiveView switches cleanly across draft, task, folder, and bot profile with bounded LRU",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/active-view.test.ts")],
    root,
  ],
  [
    "Startup reopens the last active task per workspace and falls back to draft when gone or archived",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/last-task-restore.test.ts")],
    root,
  ],
  [
    "Each task's files panel keeps its tabs",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-files.test.ts")],
    root,
  ],
  [
    "Preview auth route validates tunnel targets and safely resumes login",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/preview-auth.test.ts")],
    root,
  ],
  [
    "The viewer drawer hosts sites, browsers and remote screens outside tabs",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/viewer-drawer.test.ts")],
    root,
  ],
  [
    "Search cards keep the match text and skip a day the message does not have",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/search-cards.test.ts")],
    root,
  ],
  [
    "History pages join without mixing different transcripts",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/push-history.test.ts")],
    root,
  ],
  [
    "Opening a long thread mounts its end and the rest arrives on scrolling up",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/thread-window.test.ts")],
    root,
  ],
  [
    "The open file hears about the turn",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/code-refresh.test.ts")],
    root,
  ],
  [
    "A read failure does not empty the code panel",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/last-good-trees.test.ts")],
    root,
  ],
  [
    "The task list recovers from a failure by itself",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/session-refresh.test.ts")],
    root,
  ],
  [
    "Storage refreshes without mixing workspaces",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/storage-refresh.test.ts")],
    root,
  ],
  [
    "Machines reads pressure, memory and version, and an older host stays at «Solo disco»",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-usage.test.ts")],
    root,
  ],
  [
    "Settings opens old ids at their entry and tab",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/settings-entries.test.ts")],
    root,
  ],
  [
    "Connectors lists Cloudflare and Drive, reads provider connections tolerantly and keeps Zotero only for saved keys",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/connectors-model.test.ts"), join(root, "../../packages/platform-client/test/credential-providers.test.ts")],
    root,
  ],
  [
    "Settings resolves workspaces across Desk and Web with metadata and scope badges",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/settings-workspaces.test.ts")],
    root,
  ],
  [
    "A site's layer shows when due",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/sites.test.ts")],
    root,
  ],
  [
    "A provider failure says which one and what to do",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/turn-failure.test.ts")],
    root,
  ],
  [
    "A decided or in-flight permission is not painted as closed and a reread does not erase new gates",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/permission-gates.test.ts")],
    root,
  ],
  [
    "Delivery retry does not resend to the person",
    process.execPath,
    ["--test", join(root, "tests/unit/retry-delivery-resume.test.mjs")],
    root,
  ],
  [
    "Attachments leave the box on send and return on failure",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/draft-attachments.test.ts")],
    root,
  ],
  [
    "An image attached on this Mac travels as bytes to the task's machine",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/remote-attachments.test.ts")],
    root,
  ],
  [
    "A large file of any type uploads in parts straight to S3, resumes, cancels and reaches the task's machine",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/multipart-upload.test.ts")],
    root,
  ],
  [
    "A file too large for memory downloads with no cap: the task's machine uploads it to S3 in parts and the browser gets the URL",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/parts-download.test.ts")],
    root,
  ],
  [
    "The queue goes out in the task where it was written",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/queue.test.ts")],
    root,
  ],
  [
    "A live task says so without stopping",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/turn-status.test.ts")],
    root,
  ],
  [
    "Right-click does not offer to reload the window",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/context-menu.test.ts")],
    root,
  ],
  [
    "The rail keeps its agents on refresh",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-agents.test.ts")],
    root,
  ],
  [
    "A website is painted as a website",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/web-artifact.test.ts")],
    root,
  ],
  ["The front passes the linter", process.execPath, [join(root, "node_modules/@biomejs/biome/bin/biome"), "lint", "src", "scripts", "tests"], root],
  ["The front compiles", process.execPath, [typecheckBin(root), "-b"], root],
  [
    "TypeScript tests typecheck",
    process.execPath,
    [typecheckBin(root), "-p", join(root, "tests"), "--noEmit"],
    root,
  ],
  ["Bundles the front", process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build"], root],
  ["Initial load stays under its ceiling", process.execPath, [join(root, "tests/perf/bundle-size.mjs")], root],
  ["Front mounts", process.execPath, [join(root, "scripts/guards/mount-frontend.mjs")], root],
  // Montan dist/: corren después de "Bundles the front", nunca antes (en un checkout limpio no hay dist/).
  ["Antigravity sign-in mounts its code or URL field per OAuth mode and handles inline errors", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/antigravity-login-mount.test.mjs")], root],
  ["A task without a folder opens with its usage and leaves at once on delete", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/cloud-folderless-ui.test.mjs")], root],
  ["The usage tool shows the Danil Credits balance with a shared SWR cache and retries an unavailable one", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/danil-credits-usage-tool.test.mjs")], root],
  ["The disk space notice paints per level: toast, composer note and the full-disk task state", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/disk-space-notice.test.mjs")], root],
  ["The Free router row enables, badges and hydrates platform policies", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/free-router-platform-row-mount.test.mjs")], root],
  ["The task menu opens from its dots or a right click without picking the row", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/sessions-menu-mount.test.mjs")], root],
  ["The sidebar usage bar puts Danil Credits first and isolates workspaces", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/sidebar-usage-bar.test.mjs")], root],
  ["Web rail logos render per context and the settings selector never flickers to the monogram", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/workspace-logo-web-and-stability.test.mjs")], root],
  ["Received conversation paints before optional profile reads", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/thread-before-profile.test.mjs")], root],
  ["Unresolved delegated references never fabricate task dates or native actions", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/delegated-reference.test.mjs")], root],
  ["Public messages stay outside activity in history and live delivery", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/public-progress.test.mjs")], root],
  ["Billing route skips and clears the pre-paint loading skeleton", process.execPath, ["--test", join(root, "tests/unit/billing-skeleton-clear.test.mjs")], root],
  ["Artifacts, files, sites and screens open in drawers without tabs or split panels", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/viewer-drawer-mount.test.mjs")], root],
  ["Left rail keeps Inbox, Danil Bots, Proyectos, Tareas '+' menu and full 0px collapse without TitleBar", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/rail-navigation-mount.test.mjs")], root],
  ["Task notices mount", process.execPath, [join(root, "scripts/guards/mount-task-notices.mjs")], root],
  ["Agents mount in the rail and the composer", process.execPath, [join(root, "scripts/guards/mount-agents.mjs")], root],
  ["A task composer mounts with its queue and attachments", process.execPath, [join(root, "scripts/guards/mount-task-composer.mjs")], root],
  ["The rail mounts with git, groups and clone", process.execPath, [join(root, "scripts/guards/mount-sidebar.mjs")], root],
  ["Starting and following a turn mounts", process.execPath, [join(root, "scripts/guards/mount-turns.mjs")], root],
  ["Agent and task messages paint Markdown and keep mentions, chips and the link policy", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-incoming-markdown.test.mjs")], root],
  ["Chat system markers preserve their status, text and quota variants", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-system-markers.test.mjs")], root],
  ["Settings mounts", process.execPath, [join(root, "scripts/guards/mount-settings.mjs")], root],
  ["Control git paints its mark and Conectores reads as connections", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-git-icon-and-connectors-mount.test.mjs")], root],
  ["Login y seguridad mounts as its own settings entry after Cuenta", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-login-security-mount.test.mjs")], root],
  ["Maintenance renders in the rail footer with Desk updater and versions", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-maintenance.test.mjs")], root],
  ["Workspaces, title bar and first run mount", process.execPath, [join(root, "scripts/guards/mount-workspaces.mjs")], root],
  ["Live questions and permissions mount", process.execPath, [join(root, "scripts/guards/mount-permissions.mjs")], root],
  ["Prose, diagrams and updates mount", process.execPath, [join(root, "scripts/guards/mount-content.mjs")], root],
  ["Bundles the browser entry", process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--mode", "web"], root],
  ["Initial load of the web stays under its ceiling and no import() is voided by a static one", process.execPath, [join(root, "tests/perf/web-bundle-size.mjs")], root],
  // Lee `dist-web` del paso anterior con su base y su borde; sin Playwright (`npm ci` en scripts/verify-parity) sale SKIPPED.
  ["A web boot reads each edge route once, only for the active organization", process.execPath, [join(root, "../../scripts/verify-front/requests.mjs")], root],
  ["General appearance mounts with its own panel and no focus or selection rings", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-general-appearance-mount.test.mjs")], root],
  ["A personal AI agent mounts as its own settings entry", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-personal-ai-agent-mount.test.mjs")], root],
  // Espera más de un minuto sin CPU: antes del build retenía a Vite; aquí corre junto a los demás.
  ["La cola remota corre uno a la vez, limpia entre corridas y devuelve el exit real", process.execPath, ["--test", join(root, "tests/unit/verify-queue.test.mjs")], root],
  ["The phone version installs as an app and always loads the latest", process.execPath, ["--test", join(root, "tests/unit/web-phone-pwa.test.mjs")], root],
  ["A phone that opens the web goes to the phone version, also on its way back from identity", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-phone-route.test.ts")], root],
  ["The edge from a browser: cookie, CSRF on writes, never a bearer, and a tolerant person", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/edge.test.ts")], root],
  ["In the browser a new version is offered without a forced reload", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-stale-chunk.test.mjs")], root],
  ["A chunk that fails while the web boots reloads the page once and never loops", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-chunk-reload.test.ts")], root],
  ["In the browser a chunk the edge does not serve yet reloads once, then shows the error", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-chunk-reload-mount.test.mjs")], root],
  ["The web window mounts without waiting for identity/me", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-mount-before-me.test.mjs")], root],
  ["Setup in progress lets a latecomer continue", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/setup-in-flight.test.mjs")], root],
  ["Setup does not open over a painted app and does not go blind", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/setup-repair.test.mjs")], root],
  ["The usage strip follows the active account when quota switches it", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/usage-active-account.test.mjs")], root],
  ["With an account sharing a credential, the reason it cannot add another shows", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/shared-credential-note.test.mjs")], root],
  ["Waiting for the previous version is a notice and stopping it is confirmed", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/launcher-previous.test.mjs")], root],
  ["Danil accounts sign in through the browser, add up and sign out", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/danil-account-panel.test.mjs")], root],
  ["Organization rail stacks, tooltips and contextual account menus mount", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/organization-tooltip-mount.test.mjs")], root],
  ["Workspace logo image fades in when loaded without writing localStorage", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/workspace-logo-fade-in.test.mjs")], root],
  ["E5: inventorySignature, conditional session reads invalidation, and workspace-assets 5 min TTL + accountOf", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-no-spurious-workspaces-refetch.test.ts")], root],
  ["E5: mounted web window skips spurious forget, reads.invalidate and GET /v1/workspaces across unchanged refreshes", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-no-spurious-workspaces-refetch-mount.test.mjs")], root],
  ["PR-2 RB-1..RB-6: a relay bounce or a machine coming back keeps the open task, rail node, thread and draft; switching A to B resets", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-relay-bounce-preserves-view.test.mjs")], root],
  ["Connections menu reads nothing while closed and shares one TTL store with Settings › Connectors (CM-1..CM-6)", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/connections-menu-lazy-mount.test.mjs")], root],
  ["Organization rail preferences, contextual grouping and overflow model", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-rail.test.ts")], root],
  ["Agent packages: detection, one idempotency key per install attempt, capped seed retries and on-demand descriptions", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-packages.test.ts")], root],
  ["Web WS gates: hidden tab does not poll, remote light_state_v1, coalesced focus, active-folder dock refresh, PluginFrame dedupe", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-ws-polling-gates.test.ts")], root],
  ["/m reaches agent packages only through the framework-free settings entry", process.execPath, ["--test", join(root, "tests/unit/agent-packages-entry.test.mjs")], root],
  ["Agent packages mount on the web: install, lost seed reply, forbidden and agents under their package", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/agent-packages-mount.test.mjs")], root],
  ["«Tus agentes» follows the task context: workspace only without a project, a folder's repo agents only in that folder", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/sidebar-agent-context-mount.test.mjs")], root],
  ["«Filtrar y agrupar» omits agent filtering and grouping by agent", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/sidebar-filter-mount.test.mjs")], root],
  ["Agent icons: one library named by look, the icon the engine returns or the fallback, a generated id list, one reader, one writer and one avatar", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-icons.test.ts")], root],
  ["Agent icons mount: repo, project, workspace, package and user agents; package picker locked, user picks through set_agent_icon, old engine locked", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/agent-icons-mount.test.mjs")], root],
  ["Without a machine the icon comes from each agent.json in the account: the same face in the rail, the agent page and Settings", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/agent-icons-catalog-mount.test.mjs")], root],
  ["An agent's profiles are read on its machine: one read per project and machine, each re-read where it lives", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/agent-profiles-machine.test.ts")], root],
  ["Desk signed in: agent profiles are read through the fleet router on the agent's machine; the Rust proxy only sees `local`", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/agent-profiles-router.test.mjs")], root],
  ["Context router keeps identities separate", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/context-router.test.ts")], root],
  ["Context rail menus mount with the D1 contract", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/session-rail-mount.test.mjs")], root],
  ["The first login covers the rail once, continues a saved session and links the locals into the personal org", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/first-login-mount.test.mjs")], root],
  ["Group account menus mount with scoped balances and organization attention", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/session-account-menus-mount.test.mjs")], root],
  ["A rail menu opened with the pointer focuses its panel; with the keyboard, its first row", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/popover-pointer-focus-mount.test.mjs")], root],
  ["Account return toast, retry and reduced motion mount", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/account-return-mount.test.mjs")], root],
  ["Account return waits for added rows and ignores cancellation", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-add-return.test.ts")], root],
  ["Web group header chooses an organization and closes only the email", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-group-header-mount.test.mjs")], root],
  ["The rail lists the catalog with the machine off, keeps «Ocultos» and never paints a machine-only workspace", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/rail-catalog-mount.test.mjs")], root],
  ["First run and the sidebar footer offer the Danil account", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/danil-sign-in-entry.test.mjs")], root],
  ["The first run requires the Danil session and enters the personal Free workspace without creating a local one", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/account-welcome-first-run.test.mjs")], root],
  ["The first run seals the personal Free workspace and waits a bounded time for it", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/first-free-workspace.test.ts")], root],
  ["First run shows one OpenCode card with an engine that still sends opencode-zen and opencode-local", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/onboarding-retired-opencode.test.mjs")], root],
  ["First-run Google Drive reconnects after disconnecting", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/onboarding-drive-reconnect.test.mjs")], root],
  ["Google Drive with the official app installs, waits for the session and stops being used without uninstalling", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/onboarding-drive-desktop.test.mjs")], root],
  ["Workspace memory is written and edited like project memory", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/memory-workspace-scope.test.mjs")], root],
  ["The window shows account memory history and marks conflict copies", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/memory-history-window.test.mjs")], root],
  ["The Danil account signs in through identity in the system browser, one account only", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-account.test.ts")], root],
  ["Desk calls the edge through Rust and retries a route until it appears", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/edge-client.test.ts")], root],
  ["The Free router platform client walks the v8 contract against a simulated edge and engine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-platform.test.ts")], root],
  ["The Free router client reaches the engine by order name and the edge with real methods", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-adapters.test.ts")], root],
  ["The window takes the Free router platform path only for platform workspaces and the active organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-session.test.ts")], root],
  ["SolidJS memoized tuple dependencies skip redundant Free router hydrations", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/solid-on-memo.test.ts")], root],
  ["Workspace projects store coalesces return refreshes, ignores harness:machines and bounds unsynced push retries", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/workspace-projects.test.ts")], root],
  ["The organization selector hides on 404/501, retries itself and opens on organization_selection_required", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-selection.test.ts")], root],
  ["Cloud machines go through Rust, hide when not announced and open the selector on a 403", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/cloud-machines.test.ts")], root],
  ["Each workspace talks to its Danil account, and an older engine leaves the single account", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-sessions.test.ts")], root],
  ["Rail removal preserves work and closes only the last workspace context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/remove-rail-workspace.test.ts")], root],
  ["CLI account requests settle without creating a workspace", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-requests.test.ts")], root],
  ["A workspace moved between organizations is resealed and its Free router union follows", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-transfers.test.ts")], root],
  ["Local workspaces are adopted into the personal Free org once, with the engine's possession proof and its echo, without moving tasks", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-adoption.test.ts")], root],
  ["The first login opens the personal org when it is missing, links the locals there, leaves the rest in their org and never shows an error screen", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/first-login.test.ts")], root],
  ["When the engine owns adoption the window paints its state and event and orchestrates nothing", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/engine-adoption.test.ts")], root],
  ["An engine busy linking workspaces delays the organization switch twice and then says so, without an error screen", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/select-busy.test.ts")], root],
  ["The list shows other personal computers by name and without wake, and never repeats the machines the engine enrolled for this computer", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/connected-status.test.ts")], root],
  ["A sign-in made with danil login reaches the window as danil-connect, and a pasted code goes to the engine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/person-session-bridge.test.ts")], root],
  ["Moving an adopted workspace asks with its source context and accepts with the destination only when the person is its admin", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-move.test.ts")], root],
  ["Cuentas de IA is never blank: loading, failed with retry, or the agents Danil installs", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/ai-providers-view.test.ts")], root],
  ["The AI provider groups show only providers with accounts, something alive or a read failure, and the picker copies each provider's add block", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/ai-providers-groups.test.ts")], root],
  ["The AI accounts panel mounts loading, failed or with the supported agents in its picker, never empty", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/ai-providers-states.test.mjs")], root],
  ["Each AI provider group reports its painted accounts, what is alive and why it cannot add; the picker uses the same add and account_limits stays staggered per provider", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/ai-providers-accounts.test.mjs")], root],
  ["An AI provider group stays alive through add, install, failed login and quota waits, and collapsing, hiding or reordering never cuts the login", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/ai-providers-accounts-login.test.mjs")], root],
  ["The AI providers screen puts Danil first, adds every account from one picker and shows only groups with accounts, something alive or a read failure", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/ai-providers-screen.test.mjs")], root],
  ["The web organization selector goes by cookie, CSRF and one Idempotency-Key per intent", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-organizations.test.ts")], root],
  ["Desk retains engine attention without a messaging session", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/messaging-isolation.test.mjs")], root],
  ["The web window opens each workspace with its own session: rail from the catalog, no global select, per-context errors, reload keeps it", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-multi-session.test.mjs")], root],
  ["The cookie session mounts the real window with identity and workspaces, and machines from /v1/machines", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/window-page.test.mjs")], root],
  ["Web startup and sixty idle seconds stay within the HTTP and relay budget", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-network-budget.test.mjs")], root],
  ["The published web preloads the window entry without executing it early", process.execPath, ["--test", join(root, "tests/integration/web-app-preload.test.mjs")], root],
  ["Web relay sockets follow the page: sign-out closes them all and none reopens; the bfcache releases and restores them without a reload", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-relay-lifecycle.test.mjs")], root],
  ["Web machine inventory preserves transient failures and invalidates definitive responses", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-machine-inventory.test.mjs")], root],
  ["Definitive 403s are not polled: machines inventory holds them until Retry, inbox agents need a workspace", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-403-polling-guards.test.ts")], root],
  ["Web opens cleanly with zero machines, keeps Settings functional and recovers when a machine arrives", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-no-machines-settings.test.mjs")], root],
  ["Web workspace membership, selection and rail preferences", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-workspace-picker.test.ts"), join(root, "tests/unit/web-workspace-runtime.test.ts")], root],
  ["The platform session always uses cookies, CSRF and a configured edge", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-platform-session.test.ts")], root],
  ["Danil Credits on the web: balance source, subscribe clears and recharge opens billing", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-danil-credits-source.test.ts")], root],
  ["The entry serves assets and closes every retired proxy", process.execPath, ["--test", join(root, "alpha-entry/worker.test.mjs")], root],
  ["The first-run account choice is remembered", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-welcome.test.ts")], root],
  ["The first-time welcome tour is shown once per person and points at the live UI by plan and role", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/welcome-tour.test.ts")], root],
  ["The welcome tour reads the plan only when it has to be shown and identity once per session", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/welcome-tour-reads.test.mjs")], root],
  ["Account credentials are not read on a workspace change until Settings reads them, and only reread for whoever is watching", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/credentials-store-lazy.test.mjs")], root],
  ["The usage strip keys account_status by the active cards and keeps its reads when the boot context resolves", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/usage-stable-keys.test.mjs")], root],
  ["The expiry notice by the composer and the channels gate follow plan and role (Business = Team + edition)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-notice.test.ts")], root],
  ["PN-1..5: the plan notice reads once per workspace and context, keeps the read in flight on rail re-emissions and paints the cached plan at once", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/plan-notice-mount.test.mjs")], root],
  ["With its machine off a task shows its last copy with a notice and pending rows, and swaps to the live thread when it comes back", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/offline-copy-mount.test.mjs")], root],
  ["A harness:workspace bounce with the same workspace and context is not a move", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-switch.test.ts")], root],
  ["A burst of service resyncs reloads the material once plus one trailing read", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/resync-coalesce.test.ts")], root],
  ["A workspace bounce keeps task histories and only asks again for the failed ones", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/task-histories-bounce.test.mjs")], root],
  ["Desk credits scope the balance to the workspace organization and ignore same-workspace bounces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-credits-desktop.test.mjs")], root],
  ["The alpha entry closes all routes that migrated to platform", process.execPath, ["--test", join(root, "tests/unit/alpha-entry-service.test.mjs")], root],
  ["On desktop account keys go through the engine and the notice uploads only the chosen ones", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/desktop-account-credentials.test.mjs")], root],
  ["unknownCommand recognizes only the pinned command-not-found transport error", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/error-code.test.ts")], root],
  ["The approval page and contract compatibility talk to the control plane", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-connect-web.test.ts")], root],
  ["Account plan gating only exposes billing management to admin or owner roles", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-plan.test.ts")], root],
  ["Unified Cuenta mounts on Desk and Web with admin-only Plan management", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/settings-account-mount.test.mjs")], root],
  ["With the pushed stream batches reach listeners and history is paged", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/push-stream.test.mjs"), join(root, "tests/unit/push-history.test.mjs")], root],
  ["Sending to another machine carries unpushed work, and bringing it back leaves it on a local branch", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/carry-window.test.mjs")], root],
  ["A task of an off machine opens and starts on being sent something", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/machine-task.test.mjs")], root],
  ["By folder, a folder on two machines is one group per machine and its «+» launches on its own", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/sidebar-folder-machines.test.mjs")], root],
  ["A task tree from another machine is read on that machine", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/machine-task-tree.test.mjs")], root],
  ["The fleet: the machine comes from the envelope, every wait has a cap and nobody answering is not an empty list", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/fleet/test/fleet.test.ts")], root],
  ["WSL detection reads English and Spanish states and maps failures", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/wsl-detection.test.ts")], root],
  ["WSL Linux user turns typed names into valid users", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/wsl-linux-user.test.ts")], root],
  ["WSL works as a connected fleet member on Desk scoped contexts and Web through its Windows host", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/wsl-connected-machine.test.ts")], root],
  ["Without an account the local guests are a fleet of their own and nothing goes to the account", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/local-fleet.test.mjs")], root],
  ["Machines follows the shared mvp-v1 contract", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/machines.test.ts"), join(root, "../../packages/computers/test/machine-session.test.ts"), join(root, "../../packages/features/machines/test/ticket-admission-and-wake.test.ts"), join(root, "../../packages/features/machines/test/relay-503-backoff.test.ts"), join(root, "../../packages/features/machines/test/one-ticket-per-machine.test.ts")], root],
  ["Edge CSRF token is cached in RAM with singleflight, one safe retry on csrf_failed and invalidation on 401", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/csrf-cache.test.ts")], root],
  ["Relay liveness: a dead socket is found in 2 × 10 s pings, a kick on return reconnects or probes in 5 s, a stalled handshake closes at 10 s, sent calls fail with machine_lost and reads with a slice do not wait for the reopen", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/machines/test/relay-liveness.test.ts")], root],
  ["Danil Machines: session with contracts, token renewal, engine and tombstones", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/computers.test.ts")], root],
  ["Danil Machines: an MCP block with written values, a URL with a password or an argument with a token does not cross the relay", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/mcp-block.test.ts")], root],
  ["Danil Machines: account GitHub through the Worker, with its routes and codes", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/github.test.ts")], root],
  ["On the web account GitHub is answered by the Worker, not a machine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-github-account.test.ts")], root],
  ["Without the account path GitHub keeps the local connection and names what failed", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/github-account-failures.test.ts")], root],
  ["With a Danil session the GitHub card is the account's; without it, the usual local one", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/github-account-settings.test.mjs")], root],
  ["Account credentials: the Worker client and TERMINUS-SECRET/1 sealing with the engine vectors", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/computers/test/credentials.test.ts"), join(root, "../../packages/computers/test/seal.test.ts")], root],
  ["The desktop rail takes the other machines' workspaces from this engine, for every session, until it removes them", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/engine-workspaces.test.ts")], root],
  ["With the Danil account this computer's work goes native and first; the others add their slice", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-router.test.ts")], root],
  ["Context commands include sync_workspace_context and route to the workspace context owner", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/router-commands.test.ts")], root],
  ["Carry takes a project between two engines with the same workspace id", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/carry-same-workspace.test.ts")], root],
  ["A pasted key, token, JWT or private key is recognized; a hash, id, path or clean URL is not; an MCP source hides its credentials", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/secret-scan.test.ts")], root],
  ["Built-in Danil in-app MCP server uses the Danil session badge instead of Danil Teams", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-in-app-mcp-tools.test.ts")], root],
  ["On the web everything is on other machines: saved data opens now, acting starts the VM and an off Mac says so", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-router.test.ts")], root],
  ["On the web send_message with freshSessions keeps the active task's machine and never closes its tab", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-send-fresh-sessions-tab-close.test.ts")], root],
  ["Desk conserva el destino y muestra la conexión de un envío en el chat", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/desktop-machines-connecting.test.mjs")], root],
  ["With the Danil account the desktop joins tasks from all its computers", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/desktop-account-machines.test.mjs")], root],
  ["With the Danil account the desktop follows its session and each computer", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/desktop-account-sessions.test.mjs")], root],
  ["With the Danil account the desktop sorts the rail and lists its computers", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/desktop-account-rail.test.mjs")], root],
  ["The viewer waits for noVNC and frees each connection on close or retry", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/screen-connection.test.ts"), join(root, "../../packages/computers/test/screen.test.ts")], root],
  ["Without the pushed stream the window polls as always", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/push-fallback.test.mjs")], root],
  ["The agent's reasoning never sticks to its answer", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/reasoning-stream.test.mjs")], root],
  ["Successful maintenance does not notify and dismissed failures do not repeat", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/activity-notice.test.mjs")], root],
  ["Root workspace context syncs silently without MaterialNotice and sources-updated refreshes only the active workspace", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/material-notice-silent-sync.test.mjs")], root],
  ["With tasks working, restart or quit waits for them or stops the ones it names", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/update-wait.test.mjs")], root],
  ["A reply with a visual does not vanish from chat even if the turn is not saved or the visual cannot be read", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-turn-unsaved.test.mjs")], root],
  ["Question card in the window: answer, segment_saved and a failed answer_question", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/question-card-window-r0.test.mjs")], root],
  ["The new task's project picker opens with the 8 most recent and folds the rest under «More projects…»", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/project-picker-recent.test.mjs")], root],
  ["A project hidden from the picker goes last under «More projects…», comes back with «Show», and no task changes; the row counts active tasks only", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/project-picker-hidden.test.mjs")], root],
  ["Deleting tasks asks to accept only the members with listed losses, offers accept all and resets the review on a new inspection", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/delete-task-dialog.test.mjs")], root],
  ["Automatic background delivery enters the live turn once, including legacy engines", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-steer-once.test.mjs")], root],
  ["Rejected automatic background delivery preserves the queue and explicit interruption", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-steer-refused.test.mjs")], root],
  ["Queue arrow and keyboard interrupt before sending after both ack and terminal", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/queue-force-send.test.mjs")], root],
  ["Cancellation acknowledgement and failure are independent of presence reconciliation", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/stop-reconciliation.test.mjs")], root],
  ["Closed or paused activity cannot animate late tools and preserves inspection", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/completed-tool-activity.test.mjs")], root],
  ["Late start delivery retains one activity and resumes thinking labels", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/activity-start-order.test.mjs")], root],
  ["«Stop and send» stops the turn and lets the queued message out instead of keeping it retained", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-stop-and-send.test.mjs")], root],
  ["Composer layout hides the folder picker on any in-flight or started task", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/composer-layout.test.ts")], root],
  ["The first send of a new task opens that task, not the one that was open before", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/new-task-first-send.test.mjs")], root],
  ["A message to an unreachable task waits as pending and leaves once; reopening it shows the last copy with its notice until it answers", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/offline-outbox-window.test.mjs")], root],
  ["Opening a long task stays under its ceiling", process.execPath, [join(root, "tests/perf/open-task-cost.mjs")], root],
  ["Rereading an open task does not remount its thread", process.execPath, [join(root, "tests/perf/reread-thread.mjs")], root],
  ["A long session leaves no memory behind", process.execPath, ["--expose-gc", join(root, "tests/perf/long-session.mjs")], root],
  ["A turn does not request every history again", process.execPath, [join(root, "tests/perf/task-history-calls.mjs")], root],
  ["A long reply stays under its per-delta ceiling", process.execPath, [join(root, "tests/perf/delta-cost.mjs")], root],
  ["The warm sidebar does not wait for the engine", process.execPath, [join(root, "tests/perf/cold-start-sidebar.mjs")], root],
  ["Every written class paints something", process.execPath, [join(root, "scripts/guards/missing-classes.mjs")], root],
  ["Every color inverts with the theme", process.execPath, [join(root, "scripts/guards/theme-inversion.mjs")], root],
  ...(SKIP_RUST ? [] : rustSteps.slice(1)),
];

const undocumented = undocumentedGuards();
if (undocumented.length) {
  console.error("Guard catalog out of date in docs/guards.md:");
  for (const guard of undocumented) console.error(`  ${guard}`);
  console.error("\nFix the rows of docs/guards.md before verifying.");
  process.exit(1);
}

/**
 * Pruebas fuera de la cadena a propósito, cada una con su causa: fallan igual en la base del tren y su
 * arreglo no es de este cambio. Se listan en cada corrida; una que vuelva a pasar se registra y sale de aquí.
 */
const PENDING_REPAIR = new Map([
  ["tests/unit/sidebar-initial-wave.test.mjs", "su caso 3 falla con «el selector de espacios montó mientras list_sources sigue pendiente»"],
  ["tests/unit/subtask-split-panel.test.mjs", "no hay botón «Añadir un proyecto» en [data-rail-section=\"projects\"] (línea 35)"],
]);

{
  const scheduled = new Set(steps.flatMap(([, , args]) => args));
  const packages = join(root, "../../packages");
  const packageTests = ["", "features"].flatMap((group) =>
    readdirSync(join(packages, group), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(packages, group, d.name, "test")),
  );
  const roots = [join(root, "tests/unit"), join(root, "tests/integration"), ...packageTests.filter((dir) => existsSync(dir))];
  const unscheduled = roots.flatMap((dir) => [...walkFiles(dir)])
    .filter((path) => /\.test\.(ts|mjs)$/.test(path))
    .filter((path) => !scheduled.has(path))
    .map((path) => relative(root, path).replaceAll("\\", "/"))
    .filter((path) => !PENDING_REPAIR.has(path));
  for (const [path, why] of PENDING_REPAIR) console.log(`  Outside the chain until repaired: ${path} — ${why}`);
  if (unscheduled.length > 0) {
    console.error(
      `\n  Tests outside the chain: ${unscheduled.join(", ")}` +
        "\n  Add them to the step list of verify.mjs, where they belong.\n",
    );
    process.exit(1);
  }
}

const isVite = (step) => step[0].startsWith("Bundles ");
const REQUIRES_DIST = /scripts\/guards\/(?:mount-frontend|missing-classes|theme-inversion)\.mjs$/;

const outputOf = (e) => [e?.stdout, e?.stderr].map((s) => (s ?? "").toString()).join("").trimEnd();

const GIB = 1024 ** 3;
const STEP_TIMEOUT_MS = 15 * 60_000;
const CARGO_TIMEOUT_MS = 45 * 60_000;

/** Un paso por núcleo y por cada 2 GiB libres: casi todos esperan temporizadores, no CPU. Con 1, la cadena corre en serie. En macOS `freemem` no cuenta la caché: vale la mitad del total. */
function budget() {
  const forced = Number(process.env.VERIFY_JOBS);
  if (Number.isSafeInteger(forced) && forced > 0) return forced;
  const memory = process.platform === "darwin" ? totalmem() / 2 : freemem();
  return Math.max(1, Math.min(availableParallelism(), Math.floor(memory / (2 * GIB))));
}

const running = new Set();

function killGroup(child) {
  try {
    if (process.platform === "win32") child.kill();
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // El proceso pudo salir antes de la señal.
  }
}

function run(cmd, args, cwd, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    lowerPriority(child.pid);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    running.add(child);
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const finish = (status, signal, error) => {
      clearTimeout(timer);
      running.delete(child);
      resolve({ status, signal, timedOut, stdout, stderr: error ? `${stderr}\n${error.message}` : stderr });
    };
    child.on("error", (error) => finish(null, null, error));
    child.on("close", (status, signal) => finish(status, signal));
  });
}

/** Reparte huecos; quien pide más que el total espera a tenerlos todos. */
function slots(total) {
  let free = total;
  const waiting = [];
  const wake = () => {
    while (waiting.length && free >= waiting[0].weight) {
      const { weight, resolve } = waiting.shift();
      free -= weight;
      resolve();
    }
  };
  return {
    acquire: (weight) => new Promise((resolve) => { waiting.push({ weight, resolve }); wake(); }),
    release: (weight) => { free += weight; wake(); },
  };
}

/** Dos cadenas juntas saturan memoria y disco; el candado de un proceso muerto se limpia. */
async function takeLock() {
  const dir = join(tmpdir(), "terminus-verify.lock");
  const owner = join(dir, "pid");
  for (let warned = false; ; await sleep(2000)) {
    try {
      mkdirSync(dir);
      writeFileSync(owner, String(process.pid));
      return () => rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if (error?.code !== "EEXIST") return () => {};
    }
    let pid = 0;
    try {
      pid = Number(readFileSync(owner, "utf8"));
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === "EPERM") pid = Number(pid);
      else if (pid || error?.code === "ESRCH") {
        rmSync(dir, { recursive: true, force: true });
        continue;
      }
    }
    if (!warned) console.log(`  Another chain is running on this machine (pid ${pid}); waiting for it to finish.`);
    warned = true;
  }
}

let failure = null;
const skipped = [];
const JOBS = budget();
const pool = slots(JOBS);

async function runStep(step, weight = 1) {
  const [name, cmd, args, cwd] = step;
  await pool.acquire(weight);
  try {
    if (failure) return;
    if (SKIP_RUST && name === cliStep[0]) {
      console.log(`  ${name.padEnd(50)}SKIPPED`);
      skipped.push([name, "--no-cargo: needs rustc and the pinned sidecar; it runs in the full chain and verify (rust).", true]);
      return;
    }
    const isCargo = cmd === rustBuild.command;
    const start = Date.now();
    const result = await run(cmd, args, cwd, isCargo && cwd === backend && args[0] !== "fmt" ? rustBuild.env : process.env, isCargo ? CARGO_TIMEOUT_MS : STEP_TIMEOUT_MS);
    if (result.status === 0) console.log(`  ${name.padEnd(50)}ok   ${((Date.now() - start) / 1000).toFixed(1)}s`);
    else if (result.status === SKIPPED_EXIT_CODE) {
      console.log(`  ${name.padEnd(50)}SKIPPED`);
      skipped.push([name, outputOf(result)]);
    } else if (!failure) {
      console.log(`  ${name.padEnd(50)}${result.timedOut ? "TIMEOUT" : "FAILED"}`);
      failure = { name, cmd, args, e: result };
      for (const child of running) killGroup(child);
    }
  } finally {
    pool.release(weight);
  }
}

const runAll = (list) => Promise.all(list.map((step) => runStep(step)));
async function runInOrder(list, weight) {
  for (const step of list) await runStep(step, weight);
}

const isCargoLane = (step) => rustSteps.includes(step) && step !== engineStep;
const isPerf = ([, , args]) => args.some((arg) => typeof arg === "string" && arg.includes("tests/perf/"));
const firstBuild = steps.findIndex(isVite);
const scope = QUICK ? quickScope({ root, base: BASE, steps, rustSteps, cliStep, engineStep, isVite, requiresDist: REQUIRES_DIST, skipRust: SKIP_RUST }) : {};
// Sin plan, `--quick` no corre la cadena completa en esta máquina: compite con el motor por la CPU.
if (scope.reason) {
  for (const line of quickRefusal(scope.reason)) console.error(line);
  process.exit(1);
}
const omitted = scope.plan ? steps.filter((step) => !scope.plan.has(step)) : [];
const planned = (step) => !omitted.includes(step);
const beforeBuild = steps.slice(0, firstBuild).filter((step) => step !== engineStep && planned(step));
const afterBuild = steps.slice(firstBuild).filter((step) => !isVite(step) && !isCargoLane(step) && (!isPerf(step) || step[0].startsWith("Initial load")) && planned(step));
const measured = steps.slice(firstBuild).filter((step) => isPerf(step) && !afterBuild.includes(step) && planned(step));

const releaseLock = await takeLock();
const startedAt = Date.now();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of running) killGroup(child);
    releaseLock();
    console.error(`\n  Chain cut by ${signal}: anything not marked ok was not checked.\n`);
    process.exit(1);
  });
}
console.log(`  Up to ${JOBS} steps at a time (VERIFY_JOBS changes it).`);
if (scope.plan) console.log(`  --quick against ${BASE} (${scope.mergeBase}): ${scope.count} files changed, ${steps.length - omitted.length} of ${steps.length} steps. This is NOT a full verification.`);
console.log("");

if (steps.includes(engineStep) && planned(engineStep)) await runStep(engineStep);
if (!failure) await runAll(beforeBuild);
if (!failure) await runInOrder(steps.filter((step) => isVite(step) && planned(step)), JOBS);
// `generate_context!` lee `dist/`: cargo antes de vite falla en un checkout limpio.
const cargoLane = SKIP_RUST || failure ? Promise.resolve() : runInOrder(steps.filter((step) => isCargoLane(step) && planned(step)), Math.ceil(JOBS / 2));
if (!failure) await runAll(afterBuild);
await cargoLane;
// Miden un techo de gasto; con otros pasos al lado medirían esa carga.
if (!failure) await runInOrder(measured, JOBS);
releaseLock();

if (failure) {
  const { name, cmd, args, e } = failure;
  console.error(`\n  Failed: ${name}`);
  console.error(`      ${[cmd, ...args].join(" ")}`);
  if (e?.signal) console.error(`      ended by signal ${e.signal}`);
  if (e?.timedOut) console.error("      passed its deadline and was killed with its children");
  console.error("");
  for (const [stream, output] of [["stdout", e?.stdout], ["stderr", e?.stderr]]) {
    const text = (output ?? "").toString().trimEnd();
    if (!text) continue;
    const lines = text.split("\n");
    console.error(`      ${stream}:`);
    for (const line of lines.slice(-40)) console.error(`      ${line}`);
    if (lines.length > 40) console.error(`\n  (${lines.length - 40} earlier lines of ${stream} — run that command alone again)`);
  }
  console.error("");
  process.exit(1);
}

const seconds = ((Date.now() - startedAt) / 1000).toFixed(0);

if (skipped.length) {
  const one = skipped.length === 1;
  const skippedCount = `${skipped.length} of ${steps.length - omitted.length} steps did NOT run`;
  console.log(`\n  Ran on ${PLATFORM}, ${seconds}s — and ${skippedCount}: this is NOT a verification.`);
  console.log(`  What ${one ? "that guard catches" : "those guards catch"} stays unchecked:`);
  for (const [name, reason] of skipped) {
    console.log(`\n    ${name}`);
    for (const line of reason.split("\n")) console.log(`      ${line}`);
  }
  console.log("");
} else if (!omitted.length) {
  console.log(`\n  Verified on ${PLATFORM}${SKIP_RUST ? " (chain without Rust)" : ""}, ${seconds}s.`);
}
if (omitted.length) {
  console.log(`\n  --quick on ${PLATFORM}, ${seconds}s: this is NOT a full verification; run \`pnpm verify\` before merging.`);
  console.log(`  ${omitted.length} steps skipped:`);
  for (const [name] of omitted) console.log(`    ${name}`);
  console.log("");
}
if (SKIP_RUST) {
  console.log("  Not checked in this run: cargo fmt, check, clippy and test.");
  console.log("    The window has permission for what it asks — needs the Rust build.\n");
} else {
  console.log(`  ${OTHER_PLATFORMS} NOT checked — whoever reviews from there builds it.\n`);
}

if (skipped.some(([, , expected]) => !expected) && process.env.CI) process.exit(1);
