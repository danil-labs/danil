#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem, tmpdir, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { selectStepsWithPrerequisites } from "./front-gate-lib.mjs";
import { SKIPPED_EXIT_CODE, walkFiles } from "./git.mjs";
import { lowerPriority } from "./priority.mjs";
import { typecheckBin } from "./typescript.mjs";
import { quickRefusal, quickScope } from "./verify-scope.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(root, "../..");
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
const CONTINUE_ON_ERROR = process.argv.includes("--continue-on-error");
const REPORT_JSON = process.argv.find((argument) => argument.startsWith("--report-json="))?.slice(14) ?? null;
const ONLY_STEPS_FILE = process.argv.find((argument) => argument.startsWith("--only-steps-file="))?.slice(18) ?? null;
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
  ["The sidebar quota strip picks lines or rings from the width left", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/quota-strip.test.ts")], root],
  ["Keyboard shortcuts detect the platform and use a browser-safe new-task shortcut on the web", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/shortcuts.test.ts")], root],
  ["Workspace logo assets go through the web and Desk edge", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-logo-assets.test.ts")], root],
  ["Package tests: packages/attention/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/attention/test/inbox.test.ts")], root],
  ["Package tests: packages/features/machines/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/machines/test/links.test.ts"), join(root, "../../packages/features/machines/test/fleet-pins.test.ts")], root],
  ["Package tests: packages/engine-client/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/engine-client/test/chatFileParts.test.ts"), join(root, "../../packages/engine-client/test/computerUse.test.ts"), join(root, "../../packages/engine-client/test/history.test.ts"), join(root, "../../packages/engine-client/test/queries.test.ts")], root],
  ["Package tests: packages/host/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/host/test/ipc-dialog.test.ts")], root],
  ["Package tests: packages/platform-client/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/approval-notices.test.ts"), join(root, "../../packages/platform-client/test/connections.test.ts"), join(root, "../../packages/platform-client/test/memory.test.ts"), join(root, "../../packages/platform-client/test/messaging-events.test.ts"), join(root, "../../packages/platform-client/test/notifications.test.ts"), join(root, "../../packages/platform-client/test/plan-rules.test.ts"), join(root, "../../packages/platform-client/test/registry.test.ts"), join(root, "../../packages/platform-client/test/schema.test.ts"), join(root, "../../packages/platform-client/test/shared-read.test.ts")], root],
  ["Package tests: packages/ui/test", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/ui/test/bundled.test.ts"), join(root, "../../packages/ui/test/command.test.ts"), join(root, "../../packages/ui/test/legacy-compat.test.ts"), join(root, "../../packages/ui/test/machine-status.test.ts"), join(root, "../../packages/ui/test/missing-folder.test.ts"), join(root, "../../packages/ui/test/tasks/view.test.ts"), join(root, "../../packages/ui/test/tool-marks.test.ts")], root],
  ["Remote loopback helper notifies reactive consumers when resolved later", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "../../packages/ui/test/remote-loopback.test.ts")], root],
  ["Attachments stay square in the composer", process.execPath, ["--test", join(root, "tests/unit/attachments-square.test.mjs")], root],
  ["Billing scope routes follow the active workspace and organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-scope.test.ts")], root],
  ["An Enterprise code is read and redeemed once, never in the address", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agreement-code.test.ts")], root],
  ["Composer buffer preserves text and selection", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-buffer.test.ts")], root],
  ["Composer height scales within its bounds", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/composer-height.test.ts")], root],
  ["Engine query cache deduplicates and invalidates reads", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/engine-query-cache.test.ts")], root],
  ["Extension permissions and marks match the UI catalog", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/extension-permissions.test.ts")], root],
  ["Extension limitations sanitize manifest entries and safe HTTPS doc URLs", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/extension-limitations.test.ts")], root],
  ["Free router wake-on-send retries cleanly and hydrates platform policy", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/free-router-wake.test.ts")], root],
  ["A rejected send to a subtask is checked in its conversation before repeating it, and never repeated blindly", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/subtask-send.test.ts")], root],
  ["Front-gate base-diff classification and step selection rules hold", process.execPath, ["--test", join(root, "tests/unit/front-gate-diff.test.mjs")], root],
  ["MCP sign-in flow tracks login waits and transport routes", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/mcp-sign-in.test.ts")], root],
  ["Memory account reads follow the workspace organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/memory-account.test.ts")], root],
  ["Onboarding GitHub account flow uses the Danil app", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/onboarding-github-account.test.ts")], root],
  ["Onboarding MCP sign-in flow updates integration cards cleanly", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/onboarding-mcp-sign-in.test.ts")], root],
  ["Plain status sentences strip raw error codes and preserve readable copy", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plain-sentence.test.ts")], root],
  ["Shared clock ticks once for all subscribers", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/shared-clock.test.ts")], root],
  ["Thinking lag decoupling isolates streaming updates", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/thinking-lag-decoupling.test.ts")], root],
  ["Tool cancellation causes keep distinct copy and activity blocks", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/tool-cancel.test.ts")], root],
  ["Web tasks on another org machine route through its session", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-task-other-org-machine.test.ts")], root],
  ["Chat visual directives split the message with the Danil and the old name", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/visual-directive.test.ts")], root],
  ["Startup identity migration gate covers all states, retry, continue-without-migrating and the nothing-to-migrate mark", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/migration-store.test.ts")], root],
  ["Build variables read the Danil name and fall back to the old one", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/build-env.test.ts")], root],
  ["The published phone build fixes alpha and its base over the builder environment", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-mobile-env.test.ts")], root],
  ["The old product name only decreases outside legacyCompat", process.execPath, [join(root, "scripts/guards/no-terminus-literal.mjs")], root],
  ["The old-name ratchet counts, excludes and only lets the count go down", process.execPath, ["--test", join(root, "tests/unit/no-terminus-literal.test.mjs")], root],
  ["No legacy billing route in clients", process.execPath, [join(root, "scripts/guards/no-legacy-billing.mjs")], root],
  ["Legacy billing guard covers templates and absolute URLs in app and packages", process.execPath, ["--test", join(root, "tests/unit/no-legacy-billing.test.mjs")], root],
  ["Billing role scopes are fail-closed", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-scopes.test.ts")], root],
  ["A payment link opens one Stripe page and waits for the server to say it was paid", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/payment-link.test.ts")], root],
  ["Billing edge requests use pinned examples", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-api.test.ts")], root],
  ["Billing plan status line: payment method needed, ends, renews and suspended, falling back without the new fields", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/billing-v2-status.test.ts")], root],
  ["Crear workspace: Pro va a checkout y Team a createOrganization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/create-workspace-checkout.test.ts")], root],
  ["El «+» de la web: sin organizaciones deshabilitadas (Free, de pago sin workspace, cancelada)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/add-workspace-destinations.test.ts")], root],
  ["Bienvenida post-pago: rename, workspaces y regla 10 por edgeUntil", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-onboarding.test.ts")], root],
  ["Plan state is unknown, free or paid: unknown is never Free, gates stay fail-closed and no plan is cached under an empty context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-state.test.ts")], root],
  ["Workspace context owns transition and material validity", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/workspace-context.test.ts")], root],
  ["Composer selection and catalogs have one owner", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-store.test.ts")], root],
  ["A connected account replaces only the Danil Credits that Danil picked, never the person's choice", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-own-account.test.ts")], root],
  ["A Danil Credits balance never shows in another organization", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/danil-credits-balance.test.ts")], root],
  ["Danil Credits notices follow the server verdict and never infer an empty balance", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/credits-access.test.ts")], root],
  ["Composer surfaces recover on connect, retain same-machine menus while revalidating and deduplicate concurrent reads", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-surfaces-recovery.test.ts")], root],
  ["Composer persists account surfaces per org/machine and allows wake-on-send with a stopped VM without false connect-account prompts", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/composer-stopped-vm.test.ts")], root],
  ["Composer skips engine RPCs in no_machines and recovers when a machine becomes ready", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/no-machines-composer.test.ts")], root],
  ["Drafts own text references attachments and rollback", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/drafts-store.test.ts")], root],
  ["Draft isolation, plain mention highlights and cached scroll behavior avoid redundant work", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/drafts-mentions-scroll-perf.test.ts")], root],
  ["Conversation handoff waits for terminal and stop settlement", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/conversation-handoff.test.ts")], root],
  ["«Preparing» stays below the message it prepares when the engine sends the queue", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/handoff-order.test.ts")], root],
  ["A task whose turn ended is free again, with a machine off or a lost notice", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/stuck-turn.test.ts")], root],
  ["A queue this engine does not send goes out once from the window or is seen in the queue again, for the task it was asked for", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/queue-release.test.ts")], root],
  ["Task queues own retention persistence and session scope", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/task-queues-store.test.ts")], root],
  ["The window state tells active, unfocused and hidden apart, and stops listening when asked", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/window-activity.test.ts")], root],
  ["Threads own transcript history and streaming reconciliation", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/threads-store.test.ts")], root],
  ["A finished answer never goes back into the activity row, live or from history, while narration still folds", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/answer-stays-visible.test.ts")], root],
  ["With its machine off a task shows its last copy with a notice and pending rows, and swaps to the live thread when it comes back", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/offline-copy-mount.test.mjs")], root],
  ["The recent read-only copy is bounded, keyed by machine, workspace and context, paints while reading and gives way to the live thread", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/offline-copy.test.ts")], root],
  ["The outbox persists unsent messages and delivers them in order, once, after a restart too", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/outbox.test.ts")], root],
  ["The thread LRU releases the oldest unprotected hidden threads and drains soft overshoot", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/thread-lru.test.ts")], root],
  ["Question card: a confirmed answer stays in the thread until a later read brings it", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/question-card-r0.test.ts")], root],
  ["Service stream owns polling lifecycle and subscription filtering", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/service-stream.test.ts")], root],
  ["Project rows have one scoped owner and share cancellable reads", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/projects-resource.test.ts")], root],
  ["Returning to the web page kicks the relay sockets once per cooldown (visible, online, focus) and never while hidden; the bfcache pauses and restores them", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-relay-return.test.ts")], root],
  ["Web viewport pins #root and .pwa-status-band on iPadOS/iOS/touch, resets root scroll on focus/scroll and stays no-op on desktop or pinch-zoom", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-viewport.test.ts")], root],
  ["The web hands a ticket only to exact relay origins", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-relay-origins.test.ts")], root],
  ["Large attachment parts leave only to the upload bucket the CSP allows", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/upload-origin.test.ts")], root],
  ["Web and Desk read the published mvp-v1 examples the same way", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/integration/mvp-contracts.test.mjs")], root],
  ["A new account resolves its organization once and redeems with one retry", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-organization-context.test.ts")], root],
  ["Hidden workspaces leave the rail, keep their place and stay with the browser person", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/hidden-workspaces.test.ts")], root],
  ["Account menus keep balances and redemption in their organization context", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/group-account.test.ts")], root],
  ["Session machines isolate inventory, admission and account workspaces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/session-machines.test.ts")], root],
  ["PR-3: a ticket 401 refreshes once per 30 s per context and blocks after 3, a foreign admission URL blocks, wake never retries under 1 s, and waking emits each notice once", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-ticket-cascade.test.ts")], root],
  ["Machine availability distinguishes loading, no_machines, offline, ready and unavailable", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-availability.test.ts")], root],
  ["Settings with a stopped or suspended VM stays calm, never classifies as machine_lost and reuses E4 wake", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/settings-stopped-vm.test.ts")], root],
  ["The web window runs Desk's session contexts over the cookie, one X-Danil-Session per call", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-session-contexts.test.ts")], root],
  ["Session contexts isolate calls, groups and partial logout", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/session-contexts.test.ts")], root],
  ["Adding an account that was already connected says so and names only new organizations", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-add-already.test.ts")], root],
  ["Danil workspaces are added by the person, seeded once atomically and kept local on 404/501/403", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-added-sync.test.ts")], root],
  ["The rail keeps added workspaces through transient session or catalog failures and adds through the workspace's own organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/rail-known-groups.test.ts")], root],
  ["Client-data CI guard rejects disallowed *.danil.ai subdomains and realistic MX phones", process.execPath, ["--test", join(root, "tests/unit/check-no-client-data.test.mjs")], root],
  ["An expired Desk family stays in the rail offline with its last tiles, and reconnecting brings its organizations back", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/desk-expired-family.test.ts")], root],
  ["The added list goes through Desk's edge and the web cookie with CSRF, and its record stays per person and organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-added-transport.test.ts")], root],
  ["Messaging stays isolated from Desk and web", process.execPath, [join(root, "scripts/guards/messaging-isolation.mjs")], root],
  ["Messaging isolation guard rejects reintroduced transports", process.execPath, ["--test", join(root, "tests/unit/messaging-isolation.test.mjs")], root],
  ["Plugin proxy allows only messaging, agents and inventory and forwards their calls safely", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/messaging-proxy-and-mcp-app.test.ts")], root],
  ["Locale phrases use single-brace variables and the same variables as Spanish", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/locale-placeholders.test.ts")], root],
  ["Plugin UI places enforce closed places, organization no-iframe invariant, product chat card and XLSX parser", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/plugin-ui-places.test.ts")], root],
  ["Terminal and browser show engine failures as phrases, never as [object Object]", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/core-screen-failures.test.ts")], root],
  ["The live browser view turns off when hidden or left and keeps a heartbeat while visible", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/browser-viewer.test.ts")], root],
  ["Core terminal and browser views switch cleanly, register engine commands and scale viewport points", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/core-terminal-browser.test.ts")], root],
  ["Messaging connect card opens normal flow without querying billing and renders Pro+ notice only on creation error", process.execPath, ["--test", join(root, "tests/unit/messaging-connect-authority.test.mjs")], root],
  ["Web uses platform without direct database dependencies", process.execPath, [join(root, "scripts/guards/web-platform.mjs")], root],
  ["El consentimiento gratuito conserva su política y destino (free-model-policy.test.ts)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-model-policy.test.ts")], root],
  ["El aviso MCP no absorbe mensajes ajenos ni modifica el historial", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/mcp-notice.test.ts")], root],
  ...(SKIP_RUST ? [] : [engineStep]),
  cliStep,
  ["The Danil launchers keep the CLI and refuse collisions", process.execPath, ["--test", join(root, "tests/unit/cli-path.test.mjs")], root],
  ["The project picker orders by use: tasks, last pick and creation, never the record date; hidden ones leave the cut and the count is of active tasks", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/project-picker-recent.test.ts")], root],
  ["The scope of --quick comes from the diff and stops without a green when in doubt", process.execPath, ["--test", join(root, "tests/unit/verify-scope.test.mjs")], root],
  ["The pre-push hook checks what the push changes", process.execPath, ["--test", join(root, "tests/unit/pre-push.test.mjs")], root],
  ["Installing the hooks keeps a foreign core.hooksPath", process.execPath, ["--test", join(root, "tests/unit/install-hooks.test.mjs")], root],
  ["Release notes only name installers the release has", process.execPath, ["--test", join(root, "tests/unit/release-notes.test.mjs")], root],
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
  ["The engine ships as danil-engine with the pinned bytes", process.execPath, [join(root, "scripts/guards/engine-names.mjs")], root],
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
  ["The sidebar snapshot is saved bounded and debounced", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/shell-cache.test.ts")], root],
  ["History pages join by their turns and a failure can be retried", process.execPath, ["--test", "--experimental-strip-types", join(root, "..", "..", "packages/engine-client/test/history.test.ts")], root],
  ["Thread rows keep their key when saved and when prepending", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/thread-rows.test.ts")], root],
  ["The Folder panel retries by itself, does not pile up reads and keeps the last good result", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/tree-loader.test.ts")], root],
  ["The window opens with the light list and startup confirms it without skipping a denial", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/early-startup.test.ts")], root],
  ["The maintenance panel reads the engine version each machine announces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/maintenance-version.test.ts")], root],
  ["The harness entry shows only for an organization admin", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-harness.test.ts")], root],
  ["Remote loopback logins listen only where the window can and deliver once", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/loopback-login-bridge.test.ts")], root],
  ["An agent page paginates tasks without separating subtasks from their parent", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-page-tasks.test.ts")], root],
  ["The agents dock sorts by state and fits in one row", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-dock.test.ts")], root],
  ["The task rail mounts the rows near view and reserves the height of the rest", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/row-window.test.ts")], root],
  ["The sidebar filters by folder and agent and splits into sections or groups", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-view.test.ts")], root],
  ["Desk cold start with the machines router installed after the startup selection reads the open workspace by its organization without a switch", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/workspace-startup-org-context.test.ts")], root],
  ["The tasks of folders that arrive after startup are read without sending a message", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/initial-tasks-load.test.ts")], root],
  ["A list a sleeping machine did not answer is read again when it wakes", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-retry.test.ts")], root],
  ["Files attached from Desk to a cloud task are read here, travel before queueing and never lose the message", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/queue-attachments.test.ts")], root],
  ["The left rail layout orders, toggles, collapses and adopts plugin sections without losing user preferences", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/rail-layout.test.ts")], root],
  ["The viewer keeps navigation and rejects retired channels", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/artifact-viewer.test.ts")], root],
  ["The window lets no material out", process.execPath, [join(root, "scripts/guards/csp.mjs")], root],
  ["The terminal theme does not repaint the chrome", process.execPath, [join(root, "scripts/guards/terminal-themes.mjs")], root],
  ["The catalog defines what the code asks for", process.execPath, [join(root, "scripts/guards/locales.mjs")], root],
  ["Hand-written UI values and buttons only decrease (ui-ratchet)", process.execPath, ["--experimental-strip-types", join(root, "scripts/guards/ui-ratchet.mjs")], root],
  ["The ui-ratchet guard counts, excludes and only lets the baseline go down", process.execPath, ["--test", join(root, "tests/unit/ui-ratchet.test.mjs")], root],
  ["The UI catalog matches the library and every component declares its layer", process.execPath, ["--experimental-strip-types", join(root, "../../packages/ui/scripts/ui-catalog.mjs"), "--check"], root],
  ["Remote children group by their row and deletion asks the engine when features are unknown", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/remote-children-scope.test.ts")], root],
  ["The shared packages pass their tests", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "../../packages/ui/test/*.test.ts"), join(root, "../../packages/ui/test/tasks/*.test.ts")], root],
  ["`cn` recognizes the text scale", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/cn-text-scale.test.ts")], root],
  ["The design package says the same as the desktop", process.execPath, ["--experimental-strip-types", join(root, "scripts/guards/shared-design.mjs")], root],
  ["What is already translated does not get hardcoded again", process.execPath, [join(root, "scripts/guards/literals.mjs")], root],
  ["Visible help text does not grow", process.execPath, [join(root, "scripts/guards/copy.mjs")], root],
  ["Comments do not grow or argue", process.execPath, [join(root, "scripts/guards/comments.mjs")], root],
  ["Source reads in tests respect the reviewed quota", process.execPath, [join(root, "scripts/guards/test-policy.mjs")], root],
  ["Status rendering stays in StatusNote and the unified catalog (G3)", process.execPath, [join(root, "scripts/guards/status-render.mjs")], root],
  ["Status render guard rules hold", process.execPath, ["--test", join(root, "tests/unit/status-render.test.mjs")], root],
  ["Chat effort notices, StatusNote copy and cloud attachment queueing/paste routing hold", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/chat-notices-cloud-attachments.test.ts")], root],
  ["Tree icons are the package's", process.execPath, [join(root, "scripts/icons.mjs"), "--check"], root],
  ["Dropping a file does not depend on the screen", process.execPath, [join(root, "scripts/guards/drop.mjs")], root],
  ["No infinite animation repaints at 60 fps", process.execPath, [join(root, "scripts/guards/animations.mjs")], root],
  [
    "The trigger keeps the click that opens it",
    process.execPath,
    ["--test", join(root, "tests/unit/triggers.test.mjs")],
    root,
  ],
  ["El barrido de target no toca lo que un cargo usa", process.execPath, ["--test", join(root, "tests/unit/sweep-targets.test.mjs")], root],
  [
    "The chat background is not erased by an older engine, does not cross workspaces and is painted once per change",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/chat-background-engine.test.ts")],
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
  ["Jumping to the end on mount reads no layout in the mounting tick", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/paste-no-forced-layout.test.ts")], root],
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
    ["--test", "--experimental-strip-types", join(root, "tests/unit/turn-order.test.ts")],
    root,
  ],
  [
    "Slash command output is painted with its command",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/command-output.test.ts")],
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
    "A source is named by its provider, not by the AppData copy",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/source-origin.test.ts")],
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
    "Task links resolve remote machine prefixes and peer launches stay distinct from subtasks",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-links-and-peers.test.ts")],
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
    ["--test", "--experimental-strip-types", join(root, "../../packages/ui/test/account-usage.test.ts")],
    root,
  ],
  [
    "The selector keeps the provider",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/models.test.ts")],
    root,
  ],
  [
    "A task changes CLI only when the engine, the machine and the idle session allow it, and the consent goes before the turn",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/provider-handover.test.ts")],
    root,
  ],
  [
    "What streaming computes in parts equals computing it at once",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/streaming-parity.test.ts")],
    root,
  ],
  [
    "Formulas are painted and money stays as text",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/markdown-math.test.ts")],
    root,
  ],
  [
    "The diff marks the changed word and aligns both panes",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/diff-words.test.ts")],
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
    ["--test", "--experimental-strip-types", join(root, "tests/unit/task-files.test.ts"), join(root, "tests/unit/preview-message.test.ts")],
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
    "Connectors lists Cloudflare and Drive, reads provider connections tolerantly, takes plugin account connections from the server and keeps Zotero only for saved keys",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/connectors-model.test.ts"), join(root, "tests/unit/custom-mcp.test.ts"), join(root, "../../packages/platform-client/test/credential-providers.test.ts"), join(root, "../../packages/platform-client/test/extension-connections.test.ts")],
    root,
  ],
  [
    "Chat approvals: server facts always shown, only a tool result asks for one, decide/reject, ?approval link",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/chat-approvals.test.ts"), join(root, "tests/unit/workspace-add-link.test.ts"), join(root, "../../packages/platform-client/test/extension-approvals.test.ts"), join(root, "../../packages/platform-client/test/approval-text.test.ts")],
    root,
  ],
  [
    "Extensions client caches 24h, degrades safely and gates Inventory on the rail (P10/I6)",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/extensions-client-and-gate.test.ts")],
    root,
  ],
  [
    "Plugins «Disponible en»: workspace scope model, PUT installation/workspaces and workspace options",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/extensions-workspace-scope.test.ts")],
    root,
  ],
  [
    "Settings resolves workspaces across Desk and Web with metadata and scope badges",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/settings-workspaces.test.ts")],
    root,
  ],
  [
    "Computer Use store handles runtime events, D-2A policy, actor lock, killswitch conflict and degrades without localStorage",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/computer-use-store.test.ts")],
    root,
  ],
  [
    "Computer Use error translator maps all known codes and raw exit status 75 to friendly i18n copy",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/cua-error-toast.test.ts")],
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
    "Balance failure switches model and resends or restores rejected text once without losing or duplicating attachments",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/balance-recovery.test.ts")],
    root,
  ],
  [
    "Status catalog covers every known code, respects producer status_class and formats quota cleanly (G1)",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/status-catalog.test.ts")],
    root,
  ],
  [
    "Golden regression: machine_starting, sin_cupo, sin_saldo and stale chunks never render as generic errors (G2)",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/status-golden.test.ts")],
    root,
  ],
  [
    "A decided or in-flight permission is not painted as closed and a reread does not erase new gates",
    process.execPath,
    ["--test", "--experimental-strip-types", join(root, "tests/unit/permission-gates.test.ts")],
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
    "The rail keeps its agents on refresh",
    process.execPath,
    ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/sidebar-agents.test.ts")],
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
  ["A message to an unreachable task waits as pending and leaves once; reopening it shows the last copy with its notice until it answers", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/offline-outbox-window.test.mjs")], root],
  ["Git Control GitHub settings hydrate from SWR cache and revalidate cleanly", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/github-account-settings.test.mjs")], root],
  ["Markdown renderer and micromark stay in lazy chunks outside the main bundle", process.execPath, ["--test", join(root, "tests/unit/web-lazy-markdown.test.mjs")], root],
  ["Initial load stays under its ceiling", process.execPath, [join(root, "tests/perf/bundle-size.mjs")], root],
  ["Front mounts", process.execPath, [join(root, "scripts/guards/mount-frontend.mjs")], root],
  ["Task notices mount", process.execPath, [join(root, "scripts/guards/mount-task-notices.mjs")], root],
  ["Agents mount in the rail and the composer", process.execPath, [join(root, "scripts/guards/mount-agents.mjs")], root],
  ["A task composer mounts with its queue and attachments", process.execPath, [join(root, "scripts/guards/mount-task-composer.mjs")], root],
  ["The rail mounts with git, groups and clone", process.execPath, [join(root, "scripts/guards/mount-sidebar.mjs")], root],
  ["Starting and following a turn mounts", process.execPath, [join(root, "scripts/guards/mount-turns.mjs")], root],
  ["Settings mounts", process.execPath, [join(root, "scripts/guards/mount-settings.mjs")], root],
  ["Workspaces, title bar and first run mount", process.execPath, [join(root, "scripts/guards/mount-workspaces.mjs")], root],
  ["Live questions and permissions mount", process.execPath, [join(root, "scripts/guards/mount-permissions.mjs")], root],
  ["The task panel address bar tells an address from a search and never suggests an invented link", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/browser-address.test.ts")], root],
  ["The task panel browser tells an idle close from an unexpected one", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/browser-lifecycle.test.ts")], root],
  ["The reasoning capsule moves, snaps and describes each level", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/chat/test/effort-capsule.test.ts")], root],
  ["The task panel browser rests, reopens and keeps the agent bar", process.execPath, [join(root, "scripts/guards/mount-browser.mjs")], root],
  ["Prose, diagrams and updates mount", process.execPath, [join(root, "scripts/guards/mount-content.mjs")], root],
  ["Bundles the browser entry", process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--mode", "web"], root],
  ["Initial load of the web stays under its ceiling and no import() is voided by a static one", process.execPath, [join(root, "tests/perf/web-bundle-size.mjs")], root],
  // Lee `dist-web` del paso anterior con su base y su borde; sin Playwright (`npm ci` en scripts/verify-parity) sale SKIPPED.
  ["A web boot reads each edge route once, only for the active organization", process.execPath, [join(root, "../../scripts/verify-front/requests.mjs")], root],
  // Mide la tarea larga del montaje con la CPU 4× más lenta: corre con los pasos medidos, sin nada al lado.
  ["Opening the web with a task open stays under its long-task and DOM budget", process.execPath, [join(root, "../../scripts/verify-front/mount-budget.mjs")], root],
  // Espera más de un minuto sin CPU: antes del build retenía a Vite; aquí corre junto a los demás.
  ["La cola remota corre uno a la vez, limpia entre corridas y devuelve el exit real", process.execPath, ["--test", join(root, "tests/unit/verify-queue.test.mjs")], root],
  ["The phone version installs as an app and always loads the latest", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-phone-pwa.test.mjs")], root],
  ["A chunk that fails while the web boots reloads the page once and never loops", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-chunk-reload.test.ts")], root],
  ["A chunk gone under the running web rejects its import, reloads once keeping the draft, then says there is a new version", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-chunk-reload-mount.test.mjs")], root],
  ["E5: inventorySignature, conditional session reads invalidation, and workspace-assets 5 min TTL + accountOf", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-no-spurious-workspaces-refetch.test.ts")], root],
  ["«Enviar» twice with a live turn sends the queued message once and keeps it on screen, whatever the engine has announced", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-queue-stop-send.test.mjs")], root],
  ["Unknown machine features do not lock another agent's models; a real refusal does and says why", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-agent-lock.test.mjs")], root],
  ["PR-2 RB-1..RB-6: a relay bounce or a machine coming back keeps the open task, rail node, thread and draft; switching A to B resets", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-relay-bounce-preserves-view.test.mjs")], root],
  ["Organization rail preferences, contextual grouping and overflow model", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-rail.test.ts")], root],
  ["Agent packages: detection, one idempotency key per install attempt, capped seed retries and on-demand descriptions", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-packages.test.ts")], root],
  ["Web WS gates: hidden tab does not poll, remote light_state_v1, coalesced focus, active-folder dock refresh, PluginFrame dedupe", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-ws-polling-gates.test.ts")], root],
  ["Agent icons: one library named by look, the icon the engine returns or the fallback, a generated id list, one reader, one writer and one avatar", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/agent-icons.test.ts")], root],
  ["An agent's profiles are read on its machine: one read per project and machine, each re-read where it lives", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/agent-profiles-machine.test.ts")], root],
  ["Context router keeps identities separate", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/context-router.test.ts")], root],
  ["The first run seals the personal Free workspace and waits a bounded time for it", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/first-free-workspace.test.ts")], root],
  ["The Free router platform client walks the v8 contract against a simulated edge and engine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-platform.test.ts")], root],
  ["The Free router client reaches the engine by order name and the edge with real methods", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-adapters.test.ts")], root],
  ["The window takes the Free router platform path only for platform workspaces and the active organization", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/free-router-session.test.ts")], root],
  ["SolidJS memoized tuple dependencies skip redundant Free router hydrations", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/solid-on-memo.test.ts")], root],
  ["Workspace projects store coalesces return refreshes, ignores harness:machines and bounds unsynced push retries", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/workspace-projects.test.ts")], root],
  ["The organization selector hides on 404/501, retries itself and opens on organization_selection_required", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/organization-selection.test.ts")], root],
  ["Cloud machines go through Rust, hide when not announced and open the selector on a 403", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/cloud-machines.test.ts")], root],
  ["Workspace computers source, Desk browser sign-in, and Danil organization workspace listings", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-sessions.test.ts")], root],
  ["Local workspaces are adopted into the personal Free org once, with the engine's possession proof and its echo, without moving tasks", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-adoption.test.ts")], root],
  ["The first login opens the personal org when it is missing, links the locals there, leaves the rest in their org and never shows an error screen", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/first-login.test.ts")], root],
  ["When the engine owns adoption the window paints its state and event and orchestrates nothing", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/engine-adoption.test.ts")], root],
  ["The list shows other personal computers by name and without wake, and never repeats the machines the engine enrolled for this computer", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/connected-status.test.ts")], root],
  ["Moving an adopted workspace asks with its source context and accepts with the destination only when the person is its admin", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-move.test.ts")], root],
  ["The AI provider groups show only providers with accounts, something alive or a read failure, and the picker copies each provider's add block", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/ai-providers-groups.test.ts")], root],
  ["Desk retains engine attention without a messaging session", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/messaging-isolation.test.mjs")], root],
  ["The web window opens each workspace with its own session: rail from the catalog, no global select, per-context errors, reload keeps it", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-multi-session.test.mjs")], root],
  ["The cookie session mounts the real window with identity and workspaces, and machines from /v1/machines", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/window-page.test.mjs")], root],
  ["Web startup and sixty idle seconds stay within the HTTP and relay budget", process.execPath, ["--test", "--test-force-exit", join(root, "tests/integration/web-network-budget.test.mjs")], root],
  ["The published web preloads the window entry without executing it early", process.execPath, ["--test", join(root, "tests/integration/web-app-preload.test.mjs")], root],
  ["The startup migration gate enters without a panel when the machine has nothing to migrate and still closes over real migration work", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/migration-gate-window.test.mjs")], root],
  ["A reply with a visual does not vanish from chat even if the turn is not saved or the visual cannot be read", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/chat-turn-unsaved.test.mjs")], root],
  ["Viewport suspension uses scroll root hysteresis and honors canSuspend blockers", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/chat/test/viewport-suspend.test.ts")], root],
  ["ChatVisual suspends offscreen iframes releasing budget and listeners while preserving height and expanded modals", process.execPath, ["--test", "--test-force-exit", join(root, "../../packages/features/chat/test/chat-visual-suspend.test.mjs")], root],
  ["MessagingMcpCard suspends offscreen iframes, preserves height and aborts in-flight proxy calls", process.execPath, ["--test", "--test-force-exit", join(root, "../../packages/features/chat/test/messaging-mcp-card-suspend.test.mjs")], root],
  ["Visual iframes validate exact origin, source and finite payloads across danil/legacy events (C18)", process.execPath, ["--test", "--experimental-strip-types", "--test-force-exit", join(root, "tests/unit/visual-postmessage-c18.test.mjs")], root],
  ["Web boot with a bundled locale skips list_language_packs while Desk and external locales keep it", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-boot-language-packs.test.mjs")], root],
  ["Definitive 403s are not polled: machines inventory holds them until Retry, inbox agents need a workspace", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-403-polling-guards.test.ts")], root],
  ["Web suppresses task notification toasts and General settings while keeping rail attention", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/web-task-notifications.test.mjs")], root],
  ["Web workspace membership, selection and rail preferences", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-workspace-picker.test.ts")], root],
  ["The platform session always uses cookies, CSRF and a configured edge", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-platform-session.test.ts")], root],
  ["Danil Credits on the web: balance source, subscribe clears and recharge opens billing", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "tests/unit/web-danil-credits-source.test.ts")], root],
  ["The entry serves assets and closes every retired proxy", process.execPath, ["--test", join(root, "alpha-entry/worker.test.mjs")], root],
  ["The first-time welcome tour is shown once per person and points at the live UI by plan and role", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/welcome-tour.test.ts")], root],
  ["The expiry notice by the composer and the channels gate follow plan and role (Business = Team + edition)", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/plan-notice.test.ts")], root],
  ["Desk credits scope the balance to the workspace organization and ignore same-workspace bounces", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/danil-credits-desktop.test.mjs")], root],
  ["Account plan gating only exposes billing management to admin or owner roles", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/account-plan.test.ts")], root],
  ["The fleet: the machine comes from the envelope, every wait has a cap and nobody answering is not an empty list", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/fleet/test/fleet.test.ts")], root],
  ["WSL detection reads English and Spanish states and maps failures", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/wsl-detection.test.ts")], root],
  ["WSL works as a connected fleet member on Desk scoped contexts and Web through its Windows host", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/wsl-connected-machine.test.ts")], root],
  ["Machines follows the shared mvp-v1 contract", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/machines.test.ts"), join(root, "../../packages/features/machines/test/machine-session.test.ts"), join(root, "../../packages/features/machines/test/one-ticket-per-machine.test.ts")], root],
  ["Edge CSRF token is cached in RAM with singleflight, one safe retry on csrf_failed and invalidation on 401", process.execPath, ["--conditions=browser", "--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/csrf-cache.test.ts")], root],
  ["Relay liveness: a dead socket is found in 2 × 10 s pings, a kick on return reconnects or probes in 5 s, a stalled handshake closes at 10 s, sent calls fail with machine_lost and reads with a slice do not wait for the reopen", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/machines/test/relay-liveness.test.ts")], root],
  ["Danil Machines: session with contracts, token renewal, engine, account assets and screen access", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/relay-session.test.ts"), join(root, "../../packages/platform-client/test/workspace-assets.test.ts")], root],
  ["Danil Machines: an MCP block with written values, a URL with a password or an argument with a token does not cross the relay", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/features/machines/test/mcp-block.test.ts")], root],
  ["Danil Machines: account GitHub through the Worker, with its routes and codes", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/github.test.ts")], root],
  ["GitHub account pool and workspace account: contract routes, Idempotency-Key, fail-closed binding and Desk edge path", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/github-accounts.test.ts")], root],
  ["On the web account GitHub is answered by the Worker, not a machine", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-github-account.test.ts")], root],
  ["Add project lists a freshly connected GitHub without waiting for an agent", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/add-project-github.test.mjs")], root],
  ["GitHub account SWR cache stores only non-secret display metadata and clears with web caches", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/github-account-cache.test.ts")], root],
  ["Account credentials: the Worker client and TERMINUS-SECRET/1 sealing with the engine vectors", process.execPath, ["--test", "--experimental-strip-types", join(root, "../../packages/platform-client/test/credentials.test.ts"), join(root, "../../packages/platform-client/test/seal.test.ts")], root],
  ["The desktop rail takes the other machines' workspaces from this engine, for every session, until it removes them", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/engine-workspaces.test.ts")], root],
  ["With the Danil account this computer's work goes native and first; the others add their slice", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/machine-router.test.ts")], root],
  ["A pasted key, token, JWT or private key is recognized; a hash, id, path or clean URL is not; an MCP source hides its credentials", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/secret-scan.test.ts")], root],
  ["On the web everything is on other machines: saved data opens now, acting starts the VM and an off Mac says so", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/web-router.test.ts")], root],
  ["The viewer waits for noVNC and frees each connection on close or retry", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/screen-connection.test.ts")], root],
  ["A remote child without its coordinator in the list appears in the rail with its mark", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/remote-orphan-ui.test.mjs")], root],
  ["Deleting tasks with unknown or missing machine features asks the engine and refuses only when unsupported", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/delete-task-dialog.test.mjs")], root],
  ["Missing folders leave TasksAddMenu, keep history with status and offer Locate/Remove without New task", process.execPath, ["--test", "--test-force-exit", join(root, "tests/unit/missing-folder-ui.test.mjs")], root],
  ["A deleted task family leaves the list with the row's own panel id, however the local machine is written", process.execPath, ["--test", "--experimental-strip-types", join(root, "tests/unit/task-panel-id.test.ts")], root],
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

if (!ONLY_STEPS_FILE) {
  const undocumented = undocumentedGuards();
  if (undocumented.length) {
    console.error("Guard catalog out of date in docs/guards.md:");
    for (const guard of undocumented) console.error(`  ${guard}`);
    console.error("\nFix the rows of docs/guards.md before verifying.");
    process.exit(1);
  }

  const scheduled = new Set(steps.flatMap(([, , args]) => args));
  const packages = join(root, "../../packages");
  const packageTests = ["", "features"].flatMap((group) =>
    readdirSync(join(packages, group), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(packages, group, d.name, "test")),
  );
  const roots = [join(root, "tests/unit"), join(root, "tests/integration"), ...packageTests.filter((dir) => existsSync(dir))];
  const unscheduled = roots.flatMap((dir) => [...walkFiles(dir)])
    .filter((path) => /\.test\.(ts|mjs)$/.test(path))
    .filter((path) => !scheduled.has(path))
    .map((path) => relative(root, path).replaceAll("\\", "/"));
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
  const dir = join(tmpdir(), "danil-verify.lock");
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
const failures = [];
const reportedSteps = [];
const skipped = [];
const JOBS = budget();
const pool = slots(JOBS);

const isCargoLane = (step) => rustSteps.includes(step) && step !== engineStep;
const isPerf = ([, , args]) => args.some((arg) => typeof arg === "string" && (arg.includes("tests/perf/") || arg.endsWith("verify-front/mount-budget.mjs")));
const firstBuild = steps.findIndex(isVite);
function stageOf(step) {
  if (step === engineStep) return "engine";
  if (isVite(step)) return "vite";
  if (isCargoLane(step)) return "cargo";
  const index = steps.indexOf(step);
  if (index >= 0 && index < firstBuild) return "beforeBuild";
  if (isPerf(step) && !step[0].startsWith("Initial load")) return "measured";
  return "afterBuild";
}

async function runStep(step, weight = 1) {
  const [name, cmd, args, cwd] = step;
  await pool.acquire(weight);
  try {
    if (!CONTINUE_ON_ERROR && failure) return;
    const baseRecord = { name, stage: stageOf(step), isNode: cmd === process.execPath, cmd, args, cwd };
    if (SKIP_RUST && name === cliStep[0]) {
      console.log(`  ${name.padEnd(50)}SKIPPED`);
      skipped.push([name, "--no-cargo: needs rustc and the pinned sidecar; it runs in the full chain and rust-gate.", true]);
      reportedSteps.push({ ...baseRecord, status: "skipped", expectedSkip: true });
      return;
    }
    const isCargo = cmd === rustBuild.command;
    const start = Date.now();
    const result = await run(cmd, args, cwd, isCargo && cwd === backend && args[0] !== "fmt" ? rustBuild.env : process.env, isCargo ? CARGO_TIMEOUT_MS : STEP_TIMEOUT_MS);
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    if (result.status === 0) {
      console.log(`  ${name.padEnd(50)}ok   ${elapsed}s`);
      reportedSteps.push({ ...baseRecord, status: "ok", exitStatus: 0 });
    } else if (result.status === SKIPPED_EXIT_CODE) {
      console.log(`  ${name.padEnd(50)}SKIPPED`);
      skipped.push([name, outputOf(result)]);
      reportedSteps.push({ ...baseRecord, status: "skipped", expectedSkip: false });
    } else {
      console.log(`  ${name.padEnd(50)}${result.timedOut ? "TIMEOUT" : "FAILED"}  ${elapsed}s`);
      reportedSteps.push({ ...baseRecord, status: "failed", timedOut: result.timedOut, exitStatus: result.status });
      const entry = { name, cmd, args, e: result };
      failures.push(entry);
      if (!failure) failure = entry;
      if (!CONTINUE_ON_ERROR) {
        for (const child of running) killGroup(child);
      }
    }
  } finally {
    pool.release(weight);
  }
}

const runAll = (list) => Promise.all(list.map((step) => runStep(step)));
async function runInOrder(list, weight) {
  for (const step of list) await runStep(step, weight);
}

let missingOnlySteps = [];
let selectedPlan = null;
if (ONLY_STEPS_FILE) {
  const requestedNames = JSON.parse(readFileSync(ONLY_STEPS_FILE, "utf8"));
  const selection = selectStepsWithPrerequisites(steps, requestedNames, stageOf);
  selectedPlan = selection.selected;
  missingOnlySteps = selection.missingNames;
}

const scope = QUICK && !ONLY_STEPS_FILE ? quickScope({ root, base: BASE, steps, rustSteps, cliStep, engineStep, isVite, requiresDist: REQUIRES_DIST, skipRust: SKIP_RUST }) : {};
// Sin plan, `--quick` no corre la cadena completa en esta máquina: compite con el motor por la CPU.
if (scope.reason) {
  for (const line of quickRefusal(scope.reason)) console.error(line);
  process.exit(1);
}
const activePlan = selectedPlan ?? scope.plan ?? null;
const omitted = activePlan ? steps.filter((step) => !activePlan.has(step)) : [];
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
if (ONLY_STEPS_FILE) console.log(`  --only-steps-file: running ${steps.length - omitted.length} of ${steps.length} steps (${missingOnlySteps.length} absent in this checkout).`);
console.log("");

const keepGoing = () => CONTINUE_ON_ERROR || !failure;
if (steps.includes(engineStep) && planned(engineStep)) await runStep(engineStep);
if (keepGoing()) await runAll(beforeBuild);
if (keepGoing()) await runInOrder(steps.filter((step) => isVite(step) && planned(step)), JOBS);
// `generate_context!` lee `dist/`: cargo antes de vite falla en un checkout limpio.
const cargoLane = SKIP_RUST || !keepGoing() ? Promise.resolve() : runInOrder(steps.filter((step) => isCargoLane(step) && planned(step)), Math.ceil(JOBS / 2));
if (keepGoing()) await runAll(afterBuild);
await cargoLane;
// Miden un techo de gasto; con otros pasos al lado medirían esa carga.
if (keepGoing()) await runInOrder(measured, JOBS);
releaseLock();

if (REPORT_JSON) {
  const allReported = [
    ...reportedSteps,
    ...missingOnlySteps.map((name) => ({ name, status: "missing" })),
  ];
  writeFileSync(
    REPORT_JSON,
    JSON.stringify({ repoRoot, platform: PLATFORM, skipRust: SKIP_RUST, steps: allReported }, null, 2),
  );
}

if (failures.length > 0) {
  const listToPrint = CONTINUE_ON_ERROR ? failures : [failures[0]];
  if (CONTINUE_ON_ERROR) console.error(`\n  Failed steps (${failures.length}):`);
  for (const { name, cmd, args, e } of listToPrint) {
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
  }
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
