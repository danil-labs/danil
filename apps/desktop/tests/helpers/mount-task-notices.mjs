import assert from "node:assert/strict";

export async function taskNoticeScenarios({ boot, sleep, responses }) {
  let delayed = null;
  let delayNext = false;
  const app = await boot("listo", "task-notices", {
    ...responses,
    list_workspace_attention: [],
    mark_task_seen: null,
    tray_notify: () => delayNext
      ? new Promise((resolve) => { delayed = resolve; delayNext = false; })
      : "focused",
    load_session: ({ id }) => ({ ...responses.load_session, id }),
    list_live_sessions: [responses.list_live_sessions[0], { ...responses.list_live_sessions[0], id: "s2", title: "Segunda tarea" }],
  });
  try {
    const doc = app.w.document;
    const toast = () => doc.querySelector('[data-task-notice="failed"]');
    const calls = () => app.commands.filter((c) => c === "tray_notify").length;
    const attention = (tasks) => app.emit("attention", [{ workspace: "w", tasks }]);
    const failure = { session: "s1", project: "", state: "failed" };
    const click = async (id) => {
      const row = doc.querySelector(`[data-sesion="${id}"]`);
      assert.ok(row, `task ${id} is available`);
      row.click();
      await sleep(120);
    };
    await sleep(200);
    attention([failure]);
    await sleep(50);
    assert.ok(toast(), "a new failure outside the task shows a toast");
    const announced = calls();
    attention([failure]);
    await sleep(30);
    assert.equal(calls(), announced, "identical attention does not repeat the toast");
    await click("s1");
    assert.equal(toast(), null, "opening the task from the rail dismisses its toast");
    assert.equal(doc.querySelector("[data-tira]"), null, "no top tab strip is rendered");
    const userAgent = app.w.navigator.userAgent;
    Object.defineProperty(app.w.navigator, "userAgent", { value: "Windows", configurable: true });
    const maximizes = () => app.commands.filter((c) => c === "plugin:window|toggle_maximize").length;
    const beforeMax = maximizes();
    const header = doc.querySelector("[data-tauri-drag-region]");
    assert.ok(header, "the window header is available");
    header.dispatchEvent(new app.w.MouseEvent("dblclick", { bubbles: true }));
    await sleep(30);
    assert.equal(maximizes(), beforeMax + 1, "double-clicking the Windows header still maximizes");
    Object.defineProperty(app.w.navigator, "userAgent", { value: userAgent, configurable: true });
    await click("s2");
    attention([]);
    attention([failure]);
    await sleep(50);
    assert.equal(toast(), null, "the same failure returning in attention stays acknowledged");
    assert.equal(calls(), announced, "the same failure does not notify the OS again");

    app.emit("chat", { workspace: "w", session: "s1", kind: "started" });
    attention([failure]);
    await sleep(30);
    assert.equal(toast(), null, "the old failed snapshot during a retry is not a new error");
    attention([]);
    attention([failure]);
    await sleep(50);
    assert.ok(toast(), "a new attempt can notify a new failure");
    await click("s1");
    assert.equal(toast(), null, "switching back to the task dismisses its toast");
    await click("s2");
    app.emit("chat", { workspace: "w", session: "s1", kind: "started" });
    attention([]);
    attention([failure]);
    await sleep(50);
    assert.ok(toast());
    toast().querySelector('button[aria-label]').click();
    attention([]);
    attention([failure]);
    await sleep(50);
    assert.equal(toast(), null, "manual dismissal also survives repeated attention");

    app.emit("chat", { workspace: "w", session: "s1", kind: "started" });
    attention([]);
    delayNext = true;
    attention([failure]);
    await sleep(30);
    assert.ok(delayed, "the native notification is pending");
    await click("s1");
    await click("s2");
    delayed("focused");
    await sleep(50);
    assert.equal(toast(), null, "a late native answer cannot resurrect an acknowledged toast");

    app.emit("chat", { workspace: "w", session: "s1", kind: "started" });
    attention([]);
    delayNext = true;
    attention([failure]);
    await sleep(30);
    attention([]);
    delayed("focused");
    await sleep(50);
    assert.equal(toast(), null, "a resolved failure cannot appear after the native answer");

    await click("s1");
    app.emit("chat", { workspace: "w", session: "s1", kind: "started" });
    attention([]);
    attention([failure]);
    await sleep(50);
    assert.equal(toast(), null);

    const finished = { session: "s2", project: "", state: "unseen" };
    const base = calls();
    attention([finished]);
    await sleep(100);
    assert.equal(calls(), base, "a finished task waits before notifying");
    attention([]);
    await sleep(4100);
    assert.equal(calls(), base, "a task seen in another window does not notify");
    attention([finished]);
    await sleep(4100);
    assert.equal(calls(), base + 1, "a finished task nobody saw still notifies");
    attention([]);
    attention([{ session: "s1", project: "", state: "unseen" }]);
    await sleep(50);
    assert.equal(calls(), base + 2, "the task this window shows notifies without waiting");
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
}
