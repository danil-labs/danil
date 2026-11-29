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

test("taskScreenReachability distinguishes loading, missing_host, and ready", () => {
  assert.equal(taskScreenReachability({ machinesReady: false, hasHost: false, hasView: false }), "loading");
  assert.equal(taskScreenReachability({ machinesReady: true, hasHost: false, hasView: false }), "missing_host");
  assert.equal(taskScreenReachability({ machinesReady: true, hasHost: true, hasView: false }), "loading");
  assert.equal(taskScreenReachability({ machinesReady: true, hasHost: true, hasView: true }), "ready");
});
