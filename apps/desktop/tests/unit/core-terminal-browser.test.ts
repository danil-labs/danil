import assert from "node:assert/strict";
import test from "node:test";
import {
  APP_ACTIONS,
  APP_FEATURES,
  APP_READS,
  decodeBase64Bytes,
  encodeUtf8Base64,
  scaleViewportPoint,
} from "../../../../packages/engine-client/src/index.ts";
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
  ] as const) {
    assert.ok(APP_ACTIONS.includes(action), `missing action ${action}`);
  }
  assert.equal(APP_FEATURES.terminal.length, 5);
  assert.equal(APP_FEATURES.browser.length, 6);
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
