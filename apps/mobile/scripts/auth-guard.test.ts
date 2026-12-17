import assert from "node:assert/strict";
import test from "node:test";
import type { Computer } from "../../../packages/platform-client/src/api.ts";
import type { SocketLike } from "../../../packages/features/machines/src/model/relay-frames.ts";
import {
  authRedirectTarget,
  isMachinesContextReady,
  isPublicMobileRoute,
  resolveMobileDeepLink,
  sanitizeMobileDeepLink,
  shouldRetryMachinesRead,
  taskScreenReachability,
} from "../src/lib/authGuard.ts";
import { accountFleet, HostError } from "../src/lib/hosts.ts";
import { retryingRead } from "../src/lib/reload.ts";
import { taskHostOf } from "../src/lib/task-host.ts";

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
  // Resolved host whose initial loadTask failed -> error recovery view instead of infinite loading dots
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: true, hasView: false, hasError: true }),
    "error",
  );
  // Once view is loaded, a later send error keeps the thread ready (does not hide the conversation)
  assert.equal(
    taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: true, hasView: true, hasError: true }),
    "ready",
  );
});

test("registry === null never falsely triggers missing_host and preserves SEC-3 isolation", () => {
  const activeHost = { id: "mch_1", context: "ctx_a" } as never;
  // /v1/machines settled ok and hosts mounted, but /v1/workspaces (registry) has not arrived yet
  const contextReadyBeforeRegistry = isMachinesContextReady({
    signedIn: true,
    fleet: "ok",
    hasFleet: true,
    allHostsMounted: true,
    requiresRegistry: true,
    registryLoaded: false,
    access: null,
  });
  assert.equal(contextReadyBeforeRegistry, false, "contextReady must wait for registry on registry-backed planes");

  // With registry === null, ofActive returns null and taskHostOf returns undefined (SEC-3: never leak host before ownership is known)
  const hostBeforeRegistry = taskHostOf(
    {
      hosts: [activeHost],
      listedContext: "ctx_a",
      ofActive: () => null,
      resolved: () => undefined,
      pinnedHost: () => undefined,
    },
    "mch_1",
    "ws_active",
  );
  assert.equal(hostBeforeRegistry, undefined, "SEC-3: taskHostOf must stay undefined while registry === null");

  // Because contextReady stays false, taskScreenReachability stays loading instead of flashing missing_host
  assert.equal(
    taskScreenReachability({
      machinesReady: true,
      contextReady: contextReadyBeforeRegistry,
      fleet: "ok",
      hasHost: Boolean(hostBeforeRegistry),
      hasView: false,
    }),
    "loading",
    "must stay loading rather than falsely reporting missing_host while registry is null",
  );

  // Once registry loads, contextReady becomes true and active-org task resolves its host cleanly
  const contextReadyAfterRegistry = isMachinesContextReady({
    signedIn: true,
    fleet: "ok",
    hasFleet: true,
    allHostsMounted: true,
    requiresRegistry: true,
    registryLoaded: true,
    access: null,
  });
  assert.equal(contextReadyAfterRegistry, true);
  const hostAfterRegistry = taskHostOf(
    {
      hosts: [activeHost],
      listedContext: "ctx_a",
      ofActive: (ws) => ws === "ws_active",
      resolved: () => undefined,
      pinnedHost: () => undefined,
    },
    "mch_1",
    "ws_active",
  );
  assert.equal(hostAfterRegistry, activeHost);
  // SEC-3: another org's workspace still never receives activeHost
  assert.equal(
    taskHostOf(
      {
        hosts: [activeHost],
        listedContext: "ctx_a",
        ofActive: (ws) => ws === "ws_active",
        resolved: () => undefined,
        pinnedHost: () => undefined,
      },
      "mch_1",
      "ws_other_org",
    ),
    undefined,
  );

  // Legacy plane without registry settles immediately; explicit access/license/no_account also settle
  assert.equal(
    isMachinesContextReady({
      signedIn: true,
      fleet: "ok",
      hasFleet: true,
      allHostsMounted: true,
      requiresRegistry: false,
      registryLoaded: false,
      access: null,
    }),
    true,
  );
  assert.equal(
    isMachinesContextReady({
      signedIn: true,
      fleet: "ok",
      hasFleet: true,
      allHostsMounted: true,
      requiresRegistry: true,
      registryLoaded: false,
      access: "workspace",
    }),
    true,
  );
  assert.equal(
    isMachinesContextReady({
      signedIn: true,
      fleet: "license",
      hasFleet: true,
      allHostsMounted: true,
      requiresRegistry: true,
      registryLoaded: false,
      access: null,
    }),
    true,
  );
});

test("shouldRetryMachinesRead retries transient /v1/workspaces failures even when /v1/machines succeeds", async () => {
  // Retries when machines ok + workspaces null/error on a registry-backed plane
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: null, access: null }, true), true);
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: { kind: "error" }, access: null }, true), true);
  // Stops once workspaces succeeds
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: { kind: "ok" }, access: null }, true), false);
  // Does not retry workspaces on non-registry planes or terminal access/auth states
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: null, access: null }, false), false);
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: null, access: "organization" }, true), false);
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "ok" }, workspaces: { kind: "unauthorized" }, access: null }, true), false);
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "license" }, workspaces: null, access: null }, true), false);
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "unauthorized" }, workspaces: null, access: null }, true), false);
  // Still retries when /v1/machines itself fails transiently
  assert.equal(shouldRetryMachinesRead({ answer: { kind: "error" }, workspaces: { kind: "ok" }, access: null }, true), true);

  // End-to-end with retryingRead: first read has machines ok + workspaces null -> retries -> second read delivers registry
  let calls = 0;
  const scheduled: (() => void)[] = [];
  const delivered: ({ answer: { kind: string }; workspaces: { kind: string } | null; access: null })[] = [];
  const reader = retryingRead(
    async () => {
      calls++;
      return {
        answer: { kind: "ok" },
        workspaces: calls === 1 ? null : { kind: "ok" },
        access: null,
      };
    },
    (read) => delivered.push(read),
    {
      retry: (read) => shouldRetryMachinesRead(read, true),
      schedule: (run) => {
        scheduled.push(run);
        return () => {};
      },
      first: 5_000,
      max: 60_000,
    },
  );
  await reader.run();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].workspaces, null);
  assert.equal(scheduled.length, 1, "transient workspaces failure must schedule a retry");
  scheduled.shift()!();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(delivered.length, 2);
  assert.equal(delivered[1].workspaces?.kind, "ok");
  assert.equal(scheduled.length, 0, "stops retrying once workspaces succeeds");
  reader.stop();
});

class FakeRecoverySocket implements SocketLike {
  static all: FakeRecoverySocket[] = [];
  readyState = 0;
  machineState = "stopped";
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  url: string;
  protocols: string[];
  constructor(url: string, protocols: string[] = []) {
    this.url = url;
    this.protocols = protocols;
    FakeRecoverySocket.all.push(this);
  }
  get protocol() {
    return this.protocols[0];
  }
  open(state: string) {
    this.readyState = 1;
    this.machineState = state;
    this.onopen?.({});
    this.onmessage?.({ data: JSON.stringify({ type: "state", state }) });
  }
  pushState(state: string) {
    this.machineState = state;
    this.onmessage?.({ data: JSON.stringify({ type: "state", state }) });
  }
  send(data: string) {
    const m = JSON.parse(data);
    if (m.type === "call") {
      setTimeout(() => {
        if (this.machineState !== "online") {
          this.onmessage?.({ data: JSON.stringify({ type: "result", id: m.id, error: { code: "machine_off" } }) });
        } else {
          this.onmessage?.({ data: JSON.stringify({ type: "result", id: m.id, value: { turns: [] } }) });
        }
      }, 0);
    }
  }
  close(code = 1000, reason?: string) {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

test("wake and retry recovery flow transitions stopped VM from error -> loading (waking) -> ready", async (t) => {
  FakeRecoverySocket.all = [];
  let wakeCalls = 0;
  const fleet = accountFleet(
    {
      endpoint: "wss://connect.example",
      admit: async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" }),
      wake: async (id) => {
        wakeCalls++;
        setTimeout(() => {
          const sock = FakeRecoverySocket.all.filter((s) => s.url.includes(id)).at(-1);
          sock?.pushState("online");
        }, 5);
        return true;
      },
    },
    (url, protocols) => new FakeRecoverySocket(url, protocols),
  );
  t.after(() => fleet.close());

  const stoppedVm = { computer_id: "mch_vm", name: "Cloud VM", state: "stopped", provider: null, wakeable: true } as Computer;
  const [host] = fleet.set([stoppedVm], "ctx_a");
  await new Promise((r) => setTimeout(r, 5));
  FakeRecoverySocket.all.filter((s) => s.url.includes("mch_vm")).at(-1)?.open("stopped");
  assert.equal(host.canAct(), "wakes");
  assert.equal(host.power(), "off");

  // 1. Initial load fails with machine_off (no cached slice) -> error state (never stuck on loading dots)
  let view: unknown = null;
  let loadError: unknown = null;
  try {
    await host.call("load_session", "ws_1", { project: "", id: "s_1" });
  } catch (err) {
    loadError = err;
  }
  assert.ok(loadError instanceof HostError);
  assert.equal(loadError.code, "machine_off");
  assert.equal(
    taskScreenReachability({
      machinesReady: true,
      contextReady: true,
      fleet: "ok",
      hasHost: true,
      hasView: Boolean(view),
      hasError: Boolean(loadError),
    }),
    "error",
  );

  // 2. User taps Wake & open -> error cleared while waking -> loading state
  loadError = null;
  assert.equal(
    taskScreenReachability({
      machinesReady: true,
      contextReady: true,
      fleet: "ok",
      hasHost: true,
      hasView: Boolean(view),
      hasError: Boolean(loadError),
    }),
    "loading",
  );

  await host.wake();
  assert.equal(wakeCalls, 1);
  assert.equal(host.power(), "on");

  // 3. Reload after wake succeeds -> ready state
  view = await host.call("load_session", "ws_1", { project: "", id: "s_1" });
  assert.ok(view);
  assert.equal(
    taskScreenReachability({
      machinesReady: true,
      contextReady: true,
      fleet: "ok",
      hasHost: true,
      hasView: Boolean(view),
      hasError: Boolean(loadError),
    }),
    "ready",
  );
});

test("deep-link ?to= and danil.web.return sanitize and coordinate safely with AuthGate", () => {
  // Sanitization accepts valid internal paths, strips /m prefix, unwraps nested ?to=, and rejects external/public/root
  assert.equal(sanitizeMobileDeepLink("/task/mch_1/ws_1/_/t_1", "/m"), "/task/mch_1/ws_1/_/t_1");
  assert.equal(sanitizeMobileDeepLink("/m/task/mch_1/ws_1/_/t_1", "/m"), "/task/mch_1/ws_1/_/t_1");
  assert.equal(sanitizeMobileDeepLink("/beta/m/task/mch_1/ws_1/_/t_1?tab=1", "/beta/m"), "/task/mch_1/ws_1/_/t_1?tab=1");
  assert.equal(sanitizeMobileDeepLink("/m/?to=%2Ftask%2Fmch_1%2Fws_1%2F_%2Ft_1", "/m"), "/task/mch_1/ws_1/_/t_1");
  assert.equal(sanitizeMobileDeepLink("//evil.example/task", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("/\\evil.example", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("https://evil.example/task", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("/signin", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("/m/signin", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("/m/", "/m"), null);
  assert.equal(sanitizeMobileDeepLink("/", "/m"), null);

  // Unauthenticated push/reload with ?to= saves the target instead of racing router.replace with AuthGate
  assert.deepEqual(
    resolveMobileDeepLink({
      pathname: "/",
      search: "?to=%2Ftask%2Fmch_1%2Fws_1%2F_%2Ft_1",
      savedReturn: null,
      mobileBase: "/m",
      accountReady: false,
      machinesReady: false,
      hasSession: false,
      bridgeOnly: false,
      demo: false,
    }),
    { kind: "save", target: "/task/mch_1/ws_1/_/t_1" },
  );

  // After WorkOS sign-in returns to /m/ (no ?to=), restores savedReturn once and clears it
  assert.deepEqual(
    resolveMobileDeepLink({
      pathname: "/",
      search: "",
      savedReturn: "/task/mch_1/ws_1/_/t_1",
      mobileBase: "/m",
      accountReady: true,
      machinesReady: true,
      hasSession: true,
      bridgeOnly: false,
      demo: false,
    }),
    { kind: "navigate", target: "/task/mch_1/ws_1/_/t_1", clearSaved: true },
  );

  // Authenticated direct ?to= navigates cleanly once auth is ready
  assert.deepEqual(
    resolveMobileDeepLink({
      pathname: "/",
      search: "?to=%2Ftask%2Fmch_1%2Fws_1%2F_%2Ft_1",
      savedReturn: null,
      mobileBase: "/m",
      accountReady: true,
      machinesReady: true,
      hasSession: true,
      bridgeOnly: false,
      demo: false,
    }),
    { kind: "navigate", target: "/task/mch_1/ws_1/_/t_1", clearSaved: true },
  );

  // Plain visit to / with no ?to= and no savedReturn is a no-op
  assert.equal(
    resolveMobileDeepLink({
      pathname: "/",
      search: "",
      savedReturn: null,
      mobileBase: "/m",
      accountReady: true,
      machinesReady: true,
      hasSession: true,
      bridgeOnly: false,
      demo: false,
    }),
    null,
  );
  assert.equal(isPublicMobileRoute("/signin"), true);
});
