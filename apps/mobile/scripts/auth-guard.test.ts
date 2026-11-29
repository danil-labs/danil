import assert from "node:assert/strict";
import test from "node:test";
import { authRedirectTarget, isPublicMobileRoute, taskScreenReachability } from "../src/lib/authGuard.ts";

test("isPublicMobileRoute recognizes /signin and /pair with or without trailing slash", () => {
  assert.equal(isPublicMobileRoute("/signin"), true);
  assert.equal(isPublicMobileRoute("/signin/"), true);
  assert.equal(isPublicMobileRoute("/pair"), true);
  assert.equal(isPublicMobileRoute("/"), false);
  assert.equal(isPublicMobileRoute("/task/mch_1/ws_1/p1/t1"), false);
  assert.equal(isPublicMobileRoute("/agent/ws_1/architect"), false);
});

test("authRedirectTarget redirects signed-out users stuck on /task/mch_... to /signin", () => {
  assert.equal(
    authRedirectTarget({
      pathname: "/task/mch_abc/ws_1/p1/t1",
      accountReady: true,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: false,
      demo: false,
    }),
    "/signin",
  );
  assert.equal(
    authRedirectTarget({
      pathname: "/agent/ws_1/architect",
      accountReady: true,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: false,
      demo: false,
    }),
    "/signin",
  );
});

test("authRedirectTarget never loops on /signin or redirects while loading, signed in, demo, or bridgeOnly", () => {
  assert.equal(
    authRedirectTarget({
      pathname: "/signin",
      accountReady: true,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: false,
      demo: false,
    }),
    null,
  );
  assert.equal(
    authRedirectTarget({
      pathname: "/task/mch_abc/ws_1/p1/t1",
      accountReady: false,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: false,
      demo: false,
    }),
    null,
  );
  assert.equal(
    authRedirectTarget({
      pathname: "/task/mch_abc/ws_1/p1/t1",
      accountReady: true,
      machinesReady: true,
      hasSession: true,
      bridgeOnly: false,
      demo: false,
    }),
    null,
  );
  assert.equal(
    authRedirectTarget({
      pathname: "/task/mch_abc/ws_1/p1/t1",
      accountReady: true,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: true,
      demo: false,
    }),
    null,
  );
  assert.equal(
    authRedirectTarget({
      pathname: "/task/mch_abc/ws_1/p1/t1",
      accountReady: true,
      machinesReady: true,
      hasSession: false,
      bridgeOnly: false,
      demo: true,
    }),
    null,
  );
});

test("taskScreenReachability distinguishes boot/pending enumeration from confirmed missing host", () => {
  // Account+pairing ready, but machine enumeration still in progress -> must stay loading (never flash unavailable)
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: false, fleet: "loading", hasHost: false, hasView: false }),
    "loading",
  );
  // Transient fleet error -> stays loading while retrying instead of claiming missing
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "error", hasHost: false, hasView: false }),
    "loading",
  );
  // Enumeration settled ok and host absent -> confirmed missing_host
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: false, hasView: false }),
    "missing_host",
  );
  // Host present while loading view -> loading; once view arrives -> ready
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: true, hasView: false }),
    "loading",
  );
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: true, hasView: true }),
    "ready",
  );
});
