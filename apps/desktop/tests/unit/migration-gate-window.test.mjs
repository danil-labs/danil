/**
 * The startup migration gate in the built window (`dist/`): a machine that already started with
 * nothing to migrate never paints «Revisando tus datos», even while the engine is slow; a first
 * start paints the panel only when detection really takes time; and real work from the engine
 * still closes the gate over the app.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

const W = { id: "w", name: "Danil", context_root: null };
const STARTUP = { workspaces: [W], active: "w", migrations: [] };
const BASE = {
  window_ready: null,
  window_vitals: null,
  setup_required: false,
  list_providers: [],
  list_projects: [],
  list_sources: [],
  list_live_sessions: [],
  list_live_turns: [],
  list_surfaces: [],
  set_active_workspace: null,
  list_workspaces: { workspaces: [W], active: "w" },
  service_poll: { cursor: 0, gap: false, replay: false, runtime: "test-service", reset: false },
};
const CLEAR_KEY = "harness.layout.migration.clear";
const DETECTING = "Revisando tus datos";
const MIGRATING = "Moviendo tu trabajo a Danil";

const incomplete = {
  ...STARTUP,
  identity_migration: {
    state: "Incomplete",
    source_id: "ai.danil.legacy",
    target_id: "ai.danil.desktop",
    source_root: "/Users/test/Library/Application Support/ai.danil.legacy",
    target_root: "/Users/test/Library/Application Support/ai.danil.desktop",
    machine_id: null,
    progress: { units_moved: 1, paths_rewritten: 0, worktrees_repaired: 1, worktrees_total: 4, claude_folders_renamed: 0 },
    reauth_required: [],
    tasks_ready: [],
    unmigrated_sources: [],
    worktrees: [],
    problems: [],
    error_code: null,
    error_message: null,
    requires_confirmation: true,
  },
};

/** `workspaces_startup` answers after `ms`, like an engine that is still connecting. */
const after = (ms, value) => () => new Promise((resolve) => setTimeout(() => resolve(value), ms));

/** Records, from the first frame, when the pending placeholder and each panel title first show up. */
function watch(w) {
  const seen = { pending: null, detecting: null, migrating: null, detectingWithoutPending: false };
  const start = Date.now();
  new w.MutationObserver(() => {
    const now = Date.now() - start;
    const text = w.document.body.textContent ?? "";
    const pending = w.document.querySelector("[data-migration-pending]") !== null;
    if (pending && seen.pending === null) seen.pending = now;
    if (text.includes(DETECTING)) {
      if (seen.detecting === null) seen.detecting = now;
      if (seen.pending === null) seen.detectingWithoutPending = true;
    }
    if (text.includes(MIGRATING) && seen.migrating === null) seen.migrating = now;
  }).observe(w.document, { childList: true, subtree: true, characterData: true });
  return seen;
}

test("with the nothing-to-migrate mark and a slow engine the window never paints the migration panel", async () => {
  let seen;
  const app = await boot("listo", "migration-gate-mark-slow", { ...BASE, workspaces_startup: after(1500, STARTUP) }, undefined, { [CLEAR_KEY]: "true" }, {
    beforeImport(w) {
      seen = watch(w);
    },
  });
  await sleep(1500);
  assert.equal(seen.pending, null, "no placeholder: the app went in without waiting");
  assert.equal(seen.detecting, null, "«Revisando tus datos» was never painted");
  assert.equal(seen.migrating, null);
  assert.equal(app.w.localStorage.getItem(CLEAR_KEY), "true");
  assert.ok(app.commands.includes("workspaces_startup"), "the engine is still asked in the background");
});

test("a first start without the mark keeps the loading screen first and paints «Revisando tus datos» only when detection is slow", async () => {
  let seen;
  const app = await boot("listo", "migration-gate-first-slow", { ...BASE, workspaces_startup: after(1500, STARTUP) }, undefined, {}, {
    beforeImport(w) {
      seen = watch(w);
    },
  });
  await sleep(300);
  assert.notEqual(seen.pending, null, "the plain loading screen comes first");
  assert.equal(seen.detectingWithoutPending, false);
  assert.ok(seen.detecting !== null && seen.detecting >= seen.pending, "the panel appears once detection really takes time");
  await sleep(1200);
  assert.ok(!(app.w.document.body.textContent ?? "").includes(DETECTING), "nothing to migrate opens the app");
  assert.equal(app.w.localStorage.getItem(CLEAR_KEY), "true", "the next start does not wait");
});

test("a first start whose engine answers fast with nothing to migrate paints no migration panel at all", async () => {
  let seen;
  await boot("listo", "migration-gate-first-fast", { ...BASE, workspaces_startup: after(50, STARTUP) }, undefined, {}, {
    beforeImport(w) {
      seen = watch(w);
    },
  });
  await sleep(300);
  assert.equal(seen.detecting, null);
  assert.equal(seen.migrating, null);
});

test("with the mark, an engine that reports a migration in progress closes the gate and paints the panel", async () => {
  let seen;
  const app = await boot("listo", "migration-gate-mark-migrating", { ...BASE, workspaces_startup: after(200, incomplete) }, undefined, { [CLEAR_KEY]: "true" }, {
    beforeImport(w) {
      seen = watch(w);
    },
  });
  await sleep(200);
  assert.equal(seen.detecting, null);
  assert.notEqual(seen.migrating, null, "«Moviendo tu trabajo a Danil» is painted");
  assert.ok((app.w.document.body.textContent ?? "").includes(MIGRATING));
  assert.equal(app.w.localStorage.getItem(CLEAR_KEY), null, "the next start waits for the engine again");
});

const SEEN_KEY = "harness.layout.migration.acknowledged";
const READY = "Tus datos están listos";
/** A finished move whose saved result has no `target_root`: before the fallback fingerprint it could never be acknowledged. */
const readyWithoutRoot = {
  ...STARTUP,
  identity_migration: { ...incomplete.identity_migration, state: "Completed", target_root: "", requires_confirmation: true },
};

test("with the mark, a finished move without a full fingerprint is shown over the app once and not on the next start", async () => {
  let seen;
  const first = await boot("listo", "migration-gate-mark-ready-once", { ...BASE, workspaces_startup: after(200, readyWithoutRoot) }, undefined, { [CLEAR_KEY]: "true" }, {
    beforeImport(w) {
      seen = watch(w);
    },
  });
  await sleep(400);
  assert.ok((first.w.document.body.textContent ?? "").includes(READY), "the first time it is shown");
  const open = [...first.w.document.querySelectorAll("button")].find((b) => b.textContent?.includes("Abrir Danil"));
  assert.ok(open, "the panel offers to open Danil");
  open.click();
  await sleep(50);
  assert.ok(!(first.w.document.body.textContent ?? "").includes(READY));
  const acknowledged = first.w.localStorage.getItem(SEEN_KEY);
  assert.equal(JSON.parse(acknowledged ?? "[]").length, 1, "the move is remembered");
  assert.equal(first.w.localStorage.getItem(CLEAR_KEY), "true");
  assert.equal(seen.detecting, null);

  let again;
  const second = await boot("listo", "migration-gate-mark-ready-again", { ...BASE, workspaces_startup: after(200, readyWithoutRoot) }, undefined, { [CLEAR_KEY]: "true", [SEEN_KEY]: acknowledged }, {
    beforeImport(w) {
      again = new w.MutationObserver(() => {
        if ((w.document.body.textContent ?? "").includes(READY)) again.painted = true;
      });
      again.observe(w.document, { childList: true, subtree: true, characterData: true });
    },
  });
  await sleep(500);
  assert.ok(second.commands.includes("workspaces_startup"), "the engine was asked and repeated the same move");
  assert.equal(again.painted, undefined, "nothing covers the open app on the next start");
  assert.equal(second.w.localStorage.getItem(CLEAR_KEY), "true");
});
