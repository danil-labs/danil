import assert from "node:assert/strict";
import test from "node:test";
import {
  APP_ACTIONS,
  APP_FEATURES,
  APP_READS,
  browserClose,
  browserDecideDomain,
  browserReleaseControl,
  browserStopAgent,
  browserTakeControl,
  browserInput,
  browserNavigate,
  browserOpen,
  browserResize,
  browserStatus,
  decodeBase64Bytes,
  encodeUtf8Base64,
  isUnknownCommand,
  scaleViewportPoint,
  terminalClose,
  terminalList,
  terminalOpen,
  terminalResize,
  terminalWrite,
} from "../../../../packages/engine-client/src/index.ts";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { createActiveView } from "../../../../packages/ui/src/lib/activeView.ts";

test("ActiveView opens core terminal and browser screens and clears project/plugin state", () => {
  const av = createActiveView();
  av.openTerminal();
  assert.equal(av.view().kind, "terminal");
  assert.equal(av.project(), "");
  assert.equal(av.activePluginId(), null);

  av.openBrowser();
  assert.equal(av.view().kind, "browser");
  assert.equal(av.project(), "");
  assert.equal(av.activePluginId(), null);

  av.openDraft("proj-1");
  assert.equal(av.view().kind, "draft");
  assert.equal(av.project(), "proj-1");
});

test("terminal and browser RPC commands are allowlisted in APP_READS, APP_ACTIONS, and APP_FEATURES", () => {
  assert.ok(APP_READS.includes("terminal_list"));
  assert.ok(APP_READS.includes("browser_status"));
  for (const action of [
    "terminal_open",
    "terminal_write",
    "terminal_resize",
    "terminal_close",
    "browser_open",
    "browser_navigate",
    "browser_input",
    "browser_resize",
    "browser_close",
    "browser_take_control",
    "browser_release_control",
    "browser_stop_agent",
    "browser_approve_domain",
    "browser_deny_domain",
    "browser_viewer",
  ] as const) {
    assert.ok(APP_ACTIONS.includes(action), `missing action ${action}`);
  }
  assert.equal(APP_FEATURES.terminal.length, 5);
  assert.equal(APP_FEATURES.browser.length, 12);
});

test("sessions.ts wrappers serialize exact camelCase RPC1 payloads matching terminal_v1 and browser_v1", async () => {
  const calls: { command: string; args: unknown }[] = [];
  setMachineRoute(async (command, args) => {
    calls.push({ command, args });
    if (command === "terminal_list") return [];
    if (command === "browser_status") return null;
    return true;
  });
  try {
    await terminalList();
    await terminalOpen({ cols: 100, rows: 30, cwd: "/tmp/work" });
    await terminalWrite({ sessionId: "trm_1", dataB64: "aGk=" });
    await terminalResize({ sessionId: "trm_1", cols: 120, rows: 40 });
    await terminalClose("trm_1");

    await browserStatus();
    await browserOpen({ url: "https://danil.ai", width: 1280, height: 800 });
    await browserNavigate({ sessionId: "brw_1", action: "goto", url: "https://danil.ai/docs" });
    await browserNavigate({ sessionId: "brw_1", action: "back" });
    await browserNavigate({ sessionId: "brw_1", action: "forward" });
    await browserNavigate({ sessionId: "brw_1", action: "reload" });
    await browserInput({
      sessionId: "brw_1",
      input: { kind: "mouse", event_type: "mousePressed", x: 10, y: 20, button: "left", click_count: 1 },
    });
    await browserInput({
      sessionId: "brw_1",
      input: { kind: "wheel", x: 10, y: 20, delta_x: 0, delta_y: 120, modifiers: 0 },
    });
    await browserInput({
      sessionId: "brw_1",
      input: { kind: "key", event_type: "keyDown", key: "Enter", code: "Enter", modifiers: 0, windows_virtual_key_code: 13 },
    });
    await browserInput({ sessionId: "brw_1", input: { kind: "text", text: "a" } });
    await browserResize({ sessionId: "brw_1", width: 1024, height: 768 });
    await browserClose("brw_1");
    await browserTakeControl("brw_1");
    await browserReleaseControl("brw_1");
    await browserStopAgent("brw_1");
    await browserDecideDomain({ sessionId: "brw_1", domain: "banco.example", allow: true });
    await browserDecideDomain({ sessionId: "brw_1", domain: "banco.example", allow: false });

    assert.deepEqual(calls, [
      { command: "terminal_list", args: {} },
      { command: "terminal_open", args: { cols: 100, rows: 30, cwd: "/tmp/work" } },
      { command: "terminal_write", args: { sessionId: "trm_1", dataB64: "aGk=" } },
      { command: "terminal_resize", args: { sessionId: "trm_1", cols: 120, rows: 40 } },
      { command: "terminal_close", args: { sessionId: "trm_1" } },
      { command: "browser_status", args: {} },
      { command: "browser_open", args: { url: "https://danil.ai", width: 1280, height: 800 } },
      { command: "browser_navigate", args: { sessionId: "brw_1", action: "goto", url: "https://danil.ai/docs" } },
      { command: "browser_navigate", args: { sessionId: "brw_1", action: "back" } },
      { command: "browser_navigate", args: { sessionId: "brw_1", action: "forward" } },
      { command: "browser_navigate", args: { sessionId: "brw_1", action: "reload" } },
      {
        command: "browser_input",
        args: {
          sessionId: "brw_1",
          input: { kind: "mouse", event_type: "mousePressed", x: 10, y: 20, button: "left", click_count: 1 },
        },
      },
      {
        command: "browser_input",
        args: {
          sessionId: "brw_1",
          input: { kind: "wheel", x: 10, y: 20, delta_x: 0, delta_y: 120, modifiers: 0 },
        },
      },
      {
        command: "browser_input",
        args: {
          sessionId: "brw_1",
          input: { kind: "key", event_type: "keyDown", key: "Enter", code: "Enter", modifiers: 0, windows_virtual_key_code: 13 },
        },
      },
      { command: "browser_input", args: { sessionId: "brw_1", input: { kind: "text", text: "a" } } },
      { command: "browser_resize", args: { sessionId: "brw_1", width: 1024, height: 768 } },
      { command: "browser_close", args: { sessionId: "brw_1" } },
      { command: "browser_take_control", args: { sessionId: "brw_1" } },
      { command: "browser_release_control", args: { sessionId: "brw_1" } },
      { command: "browser_stop_agent", args: { sessionId: "brw_1" } },
      { command: "browser_approve_domain", args: { sessionId: "brw_1", domain: "banco.example" } },
      { command: "browser_deny_domain", args: { sessionId: "brw_1", domain: "banco.example" } },
    ]);
  } finally {
    setMachineRoute(null);
  }
});

test("sessions.ts detects unsupported older engine via isUnknownCommand", async () => {
  setMachineRoute(async () => {
    throw { code: "unknown_command", message: "unknown command" };
  });
  try {
    await assert.rejects(() => terminalList(), (err) => isUnknownCommand(err));
    await assert.rejects(() => browserStatus(), (err) => isUnknownCommand(err));
  } finally {
    setMachineRoute(null);
  }
});

test("encodeUtf8Base64 and decodeBase64Bytes roundtrip ASCII and UTF-8 terminal bytes", () => {
  const sample = "ls -la /tmp/café\r\n";
  const b64 = encodeUtf8Base64(sample);
  const decoded = new TextDecoder("utf-8").decode(decodeBase64Bytes(b64));
  assert.equal(decoded, sample);
});

test("scaleViewportPoint clamps and scales DOM click coordinates to Chromium viewport", () => {
  const rect = { left: 100, top: 50, width: 640, height: 400 };
  assert.deepEqual(scaleViewportPoint(420, 250, rect, 1280, 800), { x: 640, y: 400 });
  assert.deepEqual(scaleViewportPoint(0, 0, rect, 1280, 800), { x: 0, y: 0 });
  assert.deepEqual(scaleViewportPoint(9999, 9999, rect, 1280, 800), { x: 1280, y: 800 });
});
