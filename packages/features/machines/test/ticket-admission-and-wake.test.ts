import assert from "node:assert/strict";
import test from "node:test";
import { createAutoWaker, resolveWebWake } from "../src/model/auto-wake.ts";
import { FleetError, fromRelay } from "../src/model/fleet/errors.ts";
import { Fleet } from "../src/model/fleet/fleet.ts";
import { relayLink } from "../src/model/fleet/fleet-types.ts";
import {
  BACKOFF,
  MAX_RETRY_AFTER_MS,
  TRANSIENT_CONFLICT_MAX_RETRIES,
  classifyTicketAdmissionFailure,
  parseRetryAfterMs,
  reconnectDelayMs,
  type SocketLike,
  type TicketAdmissionReply,
} from "../src/model/relay-frames.ts";
import { RelaySession } from "../src/queries/relay.ts";

const turn = () => new Promise((resolve) => setImmediate(resolve));

function createTicketFleet(reply: () => TicketAdmissionReply | null, random = () => 0.5) {
  let tickets = 0;
  const sockets: Array<{ protocols?: string[]; close(): void }> = [];
  const relay = new RelaySession(
    {
      endpoint: "wss://connect.danil.ai",
      computerId: "m1",
      random,
      getAdmission: async () => {
        tickets += 1;
        const failure = reply();
        if (failure) throw classifyTicketAdmissionFailure(failure);
        return {
          url: "wss://connect.danil.ai/v1/machines/m1/session",
          ticket: `t-${tickets}`,
          protocol: "danil.machine-session.v1",
        };
      },
    },
    (_url, protocols) => {
      const socket = {
        protocol: "danil.machine-session.v1",
        protocols,
        readyState: 1,
        onopen: null,
        onclose: null,
        onmessage: null,
        onerror: null,
        send() {},
        close() {},
      };
      sockets.push(socket);
      return socket as unknown as SocketLike;
    },
  );
  const fleet = new Fleet({ connect: () => relayLink(relay as never, () => relay.state()) });
  fleet.setMachines([{ id: "m1", name: "VM", wakes: false, kind: "organization", context: "ctx" } as never]);
  return { relay, fleet, tickets: () => tickets, sockets };
}

test("classifyTicketAdmissionFailure classifies definitive vs transient ticket errors", () => {
  const now = () => Date.parse("2026-12-02T12:00:00Z");
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "machine_stopped" }, now),
    { kind: "blocked", code: "machine_stopped" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "machine_unreachable" }, now),
    { kind: "blocked", code: "machine_unreachable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "license" }, now),
    { kind: "blocked", code: "license_required" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "license_required" }, now),
    { kind: "blocked", code: "license_required" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "not_remotely_startable" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "not_remotely_startable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409 }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "conflict" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "other_conflict" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "other_conflict" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "missing" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "machine_not_found" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "runs_on_denied" }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "runs_on_denied" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403 }, now),
    { kind: "blocked", code: "machine_unreachable", detail: "forbidden" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 403, code: "csrf_failed" }, now),
    { kind: "retry", code: "csrf_failed" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 409, code: "operation_in_progress", retryAfter: "3" }, now),
    { kind: "retry", code: "operation_in_progress", retryAfterMs: 3_000, maxRetries: TRANSIENT_CONFLICT_MAX_RETRIES },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({
      kind: "error",
      status: 409,
      code: "ticket_already_issued",
      retryAfter: "Wed, 02 Dec 2026 12:00:04 GMT",
    }, now),
    { kind: "retry", code: "ticket_already_issued", retryAfterMs: 4_000, maxRetries: TRANSIENT_CONFLICT_MAX_RETRIES },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 429, retryAfter: "7" }, now),
    { kind: "retry", code: "rate_limited", retryAfterMs: 7_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_starting", retryAfter: "2" }, now),
    { kind: "retry", code: "machine_starting", retryAfterMs: 2_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 401 }, now),
    { kind: "retry", code: "unauthorized" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_unreachable" }, now),
    { kind: "retry", code: "machines_unavailable" },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 503, code: "machine_stopped", retryAfter: "2" }, now),
    { kind: "retry", code: "machines_unavailable", retryAfterMs: 2_000 },
  );
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: 429, code: "machine_unreachable" }, now),
    { kind: "retry", code: "rate_limited" },
  );
  assert.equal(parseRetryAfterMs("invalid", now), undefined);
  assert.equal(parseRetryAfterMs("Wed, 02 Dec 2026 11:59:50 GMT", now), 0);
});

test("reconnectDelayMs applies equal jitter and respects bounded Retry-After floor", () => {
  for (let i = 0; i < BACKOFF.length; i += 1) {
    const step = BACKOFF[i];
    assert.equal(reconnectDelayMs(i, undefined, () => 0), step / 2);
    assert.equal(reconnectDelayMs(i, undefined, () => 0.5), Math.round(step * 0.75));
    assert.equal(reconnectDelayMs(i, undefined, () => 1), step);
  }
  assert.equal(reconnectDelayMs(0, 4_000, () => 0), 4_000);
  assert.equal(reconnectDelayMs(0, 4_000, () => 0.5), 4_400);
  assert.equal(reconnectDelayMs(0, 4_000, () => 1), 4_800);
  assert.equal(reconnectDelayMs(0, 999_999, () => 0), MAX_RETRY_AFTER_MS);
  assert.equal(reconnectDelayMs(0, 999_999, () => 1), MAX_RETRY_AFTER_MS + 1_000);
});

for (const refusal of [
  { kind: "error", status: 409 },
  { kind: "error", status: 409, code: "not_remotely_startable" },
  { kind: "missing" },
  { kind: "error", status: 403, code: "runs_on_denied" },
] as TicketAdmissionReply[]) {
  test(`RelaySession + Fleet stop passive loop on definitive ticket refusal (${refusal.kind}/${"code" in refusal ? refusal.code ?? "none" : "none"})`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let current: TicketAdmissionReply | null = refusal;
    const s = createTicketFleet(() => current);
    t.after(() => s.relay.close());
    await turn();
    assert.equal(s.tickets(), 1);
    assert.equal(s.relay.blocked(), "machine_unreachable");
    assert.equal(s.fleet.license("ctx"), null);

    for (let i = 0; i < 12; i += 1) {
      t.mock.timers.tick(10_000);
      await turn();
    }
    assert.equal(s.tickets(), 1, "no passive 10s polling loop");

    s.fleet.retry();
    await turn();
    assert.equal(s.tickets(), 2, "manual Retry triggers a fresh attempt");

    current = null;
    s.fleet.observe("m1", "online", "ctx");
    await turn();
    assert.equal(s.tickets(), 3, "online transition unblocks session");
    assert.equal(s.relay.blocked(), null);
    assert.equal(s.sockets.length, 1);
  });
}

test("RelaySession honors Retry-After + jitter on transient 409/429/503 and caps persistent conflicts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let current: TicketAdmissionReply | null = {
    kind: "error",
    status: 409,
    code: "operation_in_progress",
    retryAfter: "4",
  };
  const s = createTicketFleet(() => current, () => 0.5);
  t.after(() => s.relay.close());
  await turn();
  assert.equal(s.tickets(), 1);
  assert.equal(s.relay.blocked(), null);

  // With Retry-After=4s and random=0.5, wait = 4400ms (4000 + 0.5 * 800).
  t.mock.timers.tick(4_399);
  await turn();
  assert.equal(s.tickets(), 1, "respects Retry-After floor + jitter");
  t.mock.timers.tick(1);
  await turn();
  assert.equal(s.tickets(), 2);

  // Exhaust TRANSIENT_CONFLICT_MAX_RETRIES: 1 initial + 5 retries = 6 attempts, then blocks.
  for (let i = 0; i < TRANSIENT_CONFLICT_MAX_RETRIES; i += 1) {
    t.mock.timers.tick(12_000);
    await turn();
  }
  assert.equal(s.tickets(), 1 + TRANSIENT_CONFLICT_MAX_RETRIES);
  assert.equal(s.relay.blocked(), "machine_unreachable");

  t.mock.timers.tick(60_000);
  await turn();
  assert.equal(s.tickets(), 1 + TRANSIENT_CONFLICT_MAX_RETRIES, "stops after persistent conflict budget");

  // Manual Retry recovers into 429/503 retry flow without blocking.
  current = { kind: "error", status: 429, retryAfter: "3" };
  s.fleet.retry();
  await turn();
  assert.equal(s.tickets(), 2 + TRANSIENT_CONFLICT_MAX_RETRIES);
  assert.equal(s.relay.blocked(), null);
  t.mock.timers.tick(3_300);
  await turn();
  assert.equal(s.tickets(), 3 + TRANSIENT_CONFLICT_MAX_RETRIES);
  current = null;
  t.mock.timers.tick(12_000);
  await turn();
  assert.equal(s.sockets.length, 1);
});

test("createAutoWaker skips background retries on definitive failures and allows explicit user wake", async () => {
  for (const error of [
    new FleetError("machine_off", "vm1", "machine_unreachable", false),
    new FleetError("machine_unreachable", "vm1"),
    new FleetError("not_remotely_startable", "vm1"),
    new FleetError("license_required", "vm1"),
  ]) {
    let attempts = 0;
    let timers = 0;
    let currentError: unknown = error;
    const fleet = {
      machines: () => [{ id: "vm1", name: "VM", wakes: true, hosted: true, context: "ctx", linked: new Set(["ws"]) }],
      power: () => "off",
      lists: () => true,
      wake: async () => {
        attempts += 1;
        if (currentError) throw currentError;
      },
    } as unknown as Fleet;
    const waker = createAutoWaker({
      fleet: () => fleet,
      activeTarget: () => ({ context: "ctx", workspace: "ws" }),
      setTimer: () => {
        timers += 1;
        return timers as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
    });
    waker.wake("ctx", "ws", { auto: true });
    await turn();
    assert.equal(attempts, 1);
    assert.equal(timers, 0, `no background retries for ${error.code}/${String(error.detail)}`);

    waker.wake("ctx", "ws", { auto: true });
    await turn();
    assert.equal(attempts, 1, "subsequent auto wake stays suppressed");

    currentError = null;
    waker.wake("ctx", "ws");
    await turn();
    assert.equal(attempts, 2, "explicit user wake bypasses suppression and succeeds");
    waker.close();
  }
});

test("createAutoWaker.markUnstartable blocks auto wakes until explicit wake or onPowerChange('on')", async () => {
  let attempts = 0;
  const fleet = {
    machines: () => [{ id: "vm1", name: "VM", wakes: true, hosted: true, context: "ctx", linked: new Set(["ws"]) }],
    power: () => "off",
    lists: () => true,
    wake: async () => {
      attempts += 1;
    },
  } as unknown as Fleet;
  const waker = createAutoWaker({
    fleet: () => fleet,
    activeTarget: () => ({ context: "ctx", workspace: "ws" }),
    setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
    clearTimer: () => {},
  });

  waker.markUnstartable("vm1", "ctx");
  waker.wake("ctx", "ws", { auto: true });
  await turn();
  assert.equal(attempts, 0, "auto wake is suppressed while marked unstartable");

  waker.wake("ctx", "ws");
  await turn();
  assert.equal(attempts, 1, "explicit user wake clears unstartable mark");

  waker.markUnstartable("vm1", "ctx");
  waker.wake("ctx", "ws", { auto: true });
  await turn();
  assert.equal(attempts, 1);

  waker.onPowerChange("vm1", "ctx", "on");
  waker.wake("ctx", "ws", { auto: true });
  await turn();
  assert.equal(attempts, 2, "onPowerChange('on') clears unstartable mark for future auto wakes");
  waker.close();
});

test("resolveWebWake distinguishes missing permission, not_remotely_startable, machine_unreachable and transient failures", async () => {
  let wakes = 0;
  let refreshes = 0;
  let unstartableMarks = 0;
  const run = (permitted: boolean, wake: () => Promise<Parameters<typeof resolveWebWake>[0]["wake"] extends () => Promise<infer R> ? R : never>) =>
    resolveWebWake({
      permitted,
      wake,
      onRefresh: () => { refreshes += 1; },
      onUnstartable: () => { unstartableMarks += 1; },
    });

  assert.equal(await run(false, async () => { wakes += 1; return { kind: "unavailable", status: 503 }; }), "not_startable");
  assert.equal(wakes, 0);
  assert.equal(unstartableMarks, 0);

  assert.equal(await run(true, async () => ({ kind: "error", status: 409, code: "not_remotely_startable" })), "not_startable");
  assert.equal(unstartableMarks, 1);

  assert.equal(await run(true, async () => ({ kind: "error", status: 409, code: "machine_unreachable" })), false);
  assert.equal(unstartableMarks, 2);

  assert.equal(await run(true, async () => ({ kind: "error", status: 503 })), false);
  assert.equal(unstartableMarks, 2, "transient 503 never calls markUnstartable");

  assert.equal(await run(true, async () => ({ kind: "unauthorized" })), false);
  assert.equal(refreshes, 1);
  assert.equal(unstartableMarks, 2, "unauthorized refreshes without marking unstartable");

  const admission = { url: "wss://connect.danil.ai/v1/machines/m1/session", ticket: "t-ok", protocol: "danil.machine-session.v1" };
  assert.deepEqual(await run(true, async () => ({ kind: "ok", value: admission })), { ok: true, admission });
  assert.equal(refreshes, 2);
});

test("Fleet.reconnectUnreachable preserves machine_stopped when onState('stopped') arrives before onBlocked('machine_stopped')", async () => {
  let currentReply: TicketAdmissionReply = { kind: "error", status: 409, code: "machine_unreachable" };
  const { relay, fleet, tickets } = createTicketFleet(() => currentReply);
  try {
    fleet.subscribeEvents();
    await turn();
    assert.equal(tickets(), 1);
    assert.equal(relay.blocked(), "machine_unreachable");

    currentReply = { kind: "error", status: 409, code: "machine_stopped" };
    await assert.rejects(
      fleet.send({ machine: "m1", context: "ctx", workspace: "w1", command: "send_message", args: { session: "s1", prompt: "hola" } }),
      (error: unknown) => error instanceof FleetError && error.code === "machine_off" && error.detail === "machine_stopped" && error.canWake === false,
      "must surface machine_stopped rather than masking it as machine_unreachable",
    );
    assert.equal(tickets(), 2);
  } finally {
    fleet.close();
  }
});

test("fromRelay preserves machine_starting, capacity, plan, storage, timeout and queue errors", () => {
  assert.equal(fromRelay({ code: "machine_starting" }, "m1").code, "machine_off");
  assert.equal(fromRelay({ code: "machine_starting" }, "m1").detail, "machine_starting");
  assert.equal(fromRelay({ code: "insufficient_capacity" }, "m1").code, "no_capacity");
  assert.equal(fromRelay({ code: "entitlement_revoked" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "suspended" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "machine_suspended" }, "m1").code, "plan_blocked");
  assert.equal(fromRelay({ code: "storage_busy" }, "m1").code, "storage_busy");
  assert.equal(fromRelay({ code: "start_timeout" }, "m1").code, "start_timeout");
  assert.equal(fromRelay({ code: "queue_full" }, "m1").code, "queue_full");
});
