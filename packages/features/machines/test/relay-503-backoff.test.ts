import assert from "node:assert/strict";
import test from "node:test";
import { Fleet } from "../src/model/fleet/fleet.ts";
import { relayLink } from "../src/model/fleet/fleet-types.ts";
import {
  BACKOFF,
  STABLE_SESSION_MS,
  classifyTicketAdmissionFailure,
  type SocketLike,
  type TicketAdmissionReply,
} from "../src/model/relay-frames.ts";
import { createContextRelayPool } from "../src/queries/context-relay-pool.ts";
import { RelaySession } from "../src/queries/relay.ts";

type FakeSocket = SocketLike & {
  protocols?: string[];
  closed: boolean;
  open(): void;
  drop(code?: number, reason?: string): void;
  pushState(state: string): void;
};

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function createFakeSocket(protocols?: string[]): FakeSocket {
  const socket: FakeSocket = {
    protocol: "danil.machine-session.v1",
    protocols,
    readyState: 0,
    closed: false,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send() {},
    close() {
      this.readyState = 3;
      this.closed = true;
    },
    open() {
      this.readyState = 1;
      this.onopen?.({});
    },
    drop(code = 1006, reason = "") {
      this.readyState = 3;
      this.closed = true;
      this.onclose?.({ code, reason });
    },
    pushState(state: string) {
      this.onmessage?.({ data: JSON.stringify({ type: "state", state }) });
    },
  };
  return socket;
}

function createRelayHarness(options: {
  reply: () => TicketAdmissionReply | null;
  random?: () => number;
  stableSessionMs?: number;
  isHidden?: () => boolean;
}) {
  let ticketCalls = 0;
  const sockets: FakeSocket[] = [];
  const relay = new RelaySession(
    {
      endpoint: "wss://connect.danil.ai",
      computerId: "m1",
      random: options.random ?? (() => 0.5),
      stableSessionMs: options.stableSessionMs,
      isHidden: options.isHidden,
      getAdmission: async () => {
        ticketCalls += 1;
        const failure = options.reply();
        if (failure) throw classifyTicketAdmissionFailure(failure);
        return {
          url: "wss://connect.danil.ai/v1/machines/m1/session",
          ticket: `ticket-${ticketCalls}`,
          protocol: "danil.machine-session.v1",
        };
      },
    },
    (_url, protocols) => {
      const sock = createFakeSocket(protocols);
      sockets.push(sock);
      return sock;
    },
  );
  return { relay, sockets, tickets: () => ticketCalls };
}

test("persistent 503 scales backoff smoothly up to [30s, 60s] (<= 2 req/min steady state) and recovers on 201", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(BACKOFF, [500, 1000, 2000, 5000, 10000, 20000, 30000, 60000]);
  assert.equal(STABLE_SESSION_MS, 10_000);

  let current: TicketAdmissionReply | null = { kind: "unavailable", status: 503 };
  const h = createRelayHarness({ reply: () => current, random: () => 0.5 });
  t.after(() => h.relay.close());

  h.relay.start();
  await flush();
  assert.equal(h.tickets(), 1);
  assert.equal(h.relay.blocked(), null);

  const expected = BACKOFF.map((step) => Math.round(step * 0.75));
  for (let i = 0; i < expected.length; i += 1) {
    const before = h.tickets();
    t.mock.timers.tick(expected[i] - 1);
    await flush();
    assert.equal(h.tickets(), before, `attempt ${i} must wait ${expected[i]}ms`);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(h.tickets(), before + 1, `attempt ${i} retries at ${expected[i]}ms`);
  }

  // Steady state at cap with worst-case random=0 (30s): at most 6 requests in 3 minutes (<= 2 req/min).
  const capH = createRelayHarness({ reply: () => ({ kind: "unavailable", status: 503 }), random: () => 0 });
  t.after(() => capH.relay.close());
  capH.relay.start();
  await flush();
  for (let i = 0; i < BACKOFF.length - 1; i += 1) {
    t.mock.timers.tick(BACKOFF[i] / 2);
    await flush();
  }
  const steadyStart = capH.tickets();
  for (let sec = 0; sec < 180; sec += 1) {
    t.mock.timers.tick(1_000);
    await flush();
  }
  const steadyRequests = capH.tickets() - steadyStart;
  assert.ok(steadyRequests <= 6, `steady-state 503 rate must stay <= 2 req/min (got ${steadyRequests} in 180s)`);

  // Recover automatically when 201 returns on the next scheduled attempt.
  current = null;
  t.mock.timers.tick(45_000);
  await flush();
  assert.equal(h.sockets.length, 1);
  h.sockets[0].open();
  assert.equal(h.relay.connected(), true);
  assert.equal(h.relay.blocked(), null);
});

test("socket flapping before STABLE_SESSION_MS preserves backoff; staying open >= STABLE_SESSION_MS resets attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let current: TicketAdmissionReply | null = { kind: "unavailable", status: 503 };
  const h = createRelayHarness({ reply: () => current, random: () => 0.5 });
  t.after(() => h.relay.close());

  h.relay.start();
  await flush();
  // Advance attempt from 0 -> 4 using four 503s (next wait at attempt=4 with random=0.5 is 7500ms).
  for (let i = 0; i < 4; i += 1) {
    t.mock.timers.tick(Math.round(BACKOFF[i] * 0.75));
    await flush();
  }
  assert.equal(h.tickets(), 5);

  // Admission succeeds, socket opens, then drops after 2s (< STABLE_SESSION_MS).
  current = null;
  t.mock.timers.tick(7_500);
  await flush();
  assert.equal(h.sockets.length, 1);
  h.sockets[0].open();
  t.mock.timers.tick(2_000);
  await flush();
  h.sockets[0].drop(1006);

  // Backoff must NOT reset to 375ms; attempt=5 waits 15_000ms (BACKOFF[5] * 0.75).
  t.mock.timers.tick(14_999);
  await flush();
  assert.equal(h.sockets.length, 1, "flapping socket must not reset backoff to 500ms");
  t.mock.timers.tick(1);
  await flush();
  assert.equal(h.sockets.length, 2);

  // Next socket remains open >= STABLE_SESSION_MS (10s), then drops: backoff resets to attempt=0 (375ms).
  h.sockets[1].open();
  t.mock.timers.tick(STABLE_SESSION_MS);
  await flush();
  h.sockets[1].drop(1006);
  t.mock.timers.tick(374);
  await flush();
  assert.equal(h.sockets.length, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(h.sockets.length, 3, "stable session resets backoff to attempt=0");

  // stableSessionMs <= 0 resets attempt immediately on open.
  let immediateReply: TicketAdmissionReply | null = { kind: "unavailable", status: 503 };
  const imm = createRelayHarness({ reply: () => immediateReply, random: () => 0.5, stableSessionMs: 0 });
  t.after(() => imm.relay.close());
  imm.relay.start();
  await flush();
  t.mock.timers.tick(375);
  await flush();
  immediateReply = null;
  t.mock.timers.tick(750);
  await flush();
  imm.sockets[0].open();
  imm.sockets[0].drop(1006);
  t.mock.timers.tick(375);
  await flush();
  assert.equal(imm.sockets.length, 2, "stableSessionMs=0 resets immediately");
});

test("Fleet.observe('online') preserves backoff across pool while explicit fleet.retry() and wake reset immediately", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let current: TicketAdmissionReply | null = { kind: "unavailable", status: 503 };
  let harness!: ReturnType<typeof createRelayHarness>;
  const pool = createContextRelayPool();
  const fleet = new Fleet({
    connect: (info) =>
      pool.link(info.id, () => {
        harness = createRelayHarness({ reply: () => current, random: () => 0.5 });
        return relayLink(harness.relay as never, () => harness.relay.state());
      }),
    wake: async () => ({
      ok: true,
      admission: { url: "wss://connect.danil.ai/v1/machines/m1/session", ticket: "wake-ticket", protocol: "danil.machine-session.v1" },
    }),
  });
  t.after(() => fleet.close());
  fleet.setMachines([{ id: "m1", name: "VM", wakes: true, kind: "organization", context: "ctx" }]);
  await flush();

  // Accumulate attempt=5 via initial attempt + four 503 retries + blocked 409 on the fifth retry.
  for (let i = 0; i < 4; i += 1) {
    t.mock.timers.tick(Math.round(BACKOFF[i] * 0.75));
    await flush();
  }
  assert.equal(harness.tickets(), 5);

  // 409 machine_unreachable parks session at attempt=5.
  current = { kind: "error", status: 409, code: "machine_unreachable" };
  t.mock.timers.tick(Math.round(BACKOFF[4] * 0.75));
  await flush();
  assert.equal(harness.tickets(), 6);
  assert.equal(harness.relay.blocked(), "machine_unreachable");

  // Passive online observation reopens with preserveBackoff=true (attempt stays at 5 -> 15_000ms).
  fleet.observe("m1", "offline", "ctx");
  current = { kind: "unavailable", status: 503 };
  fleet.observe("m1", "online", "ctx");
  await flush();
  assert.equal(harness.tickets(), 7);
  t.mock.timers.tick(14_999);
  await flush();
  assert.equal(harness.tickets(), 7, "passive observe('online') preserves accumulated backoff");
  t.mock.timers.tick(1);
  await flush();
  assert.equal(harness.tickets(), 8);

  // Explicit fleet.retry() resets backoff immediately (attempt -> 0 -> 375ms).
  current = { kind: "error", status: 409, code: "machine_unreachable" };
  t.mock.timers.tick(Math.round(BACKOFF[6] * 0.75));
  await flush();
  assert.equal(harness.tickets(), 9);
  assert.equal(harness.relay.blocked(), "machine_unreachable");

  current = { kind: "unavailable", status: 503 };
  fleet.retry();
  await flush();
  assert.equal(harness.tickets(), 10);
  t.mock.timers.tick(374);
  await flush();
  assert.equal(harness.tickets(), 10);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(harness.tickets(), 11, "explicit fleet.retry() resets backoff to attempt=0");

  // Wake admission also resets backoff immediately even if socket later drops before STABLE_SESSION_MS.
  for (let i = 1; i <= 4; i += 1) {
    t.mock.timers.tick(Math.round(BACKOFF[i] * 0.75));
    await flush();
  }
  current = { kind: "error", status: 409, code: "machine_stopped" };
  t.mock.timers.tick(Math.round(BACKOFF[5] * 0.75));
  await flush();
  assert.equal(harness.relay.blocked(), "machine_stopped");

  const waking = fleet.wake("m1", "ctx");
  await flush();
  assert.equal(harness.sockets.length, 1);
  harness.sockets[0].open();
  harness.sockets[0].pushState("online");
  await waking;

  current = { kind: "unavailable", status: 503 };
  t.mock.timers.tick(1_000);
  await flush();
  harness.sockets[0].drop(1006);
  const ticketsBefore = harness.tickets();
  t.mock.timers.tick(374);
  await flush();
  assert.equal(harness.tickets(), ticketsBefore);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(harness.tickets(), ticketsBefore + 1, "wake admission resets backoff immediately");
});

test("isHidden elevates reconnect delay to [30s, 60s] ceiling, honors larger Retry-After, and preserves attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let hidden = true;
  let current: TicketAdmissionReply = { kind: "unavailable", status: 503 };
  const h = createRelayHarness({ reply: () => current, random: () => 0.5, isHidden: () => hidden });
  t.after(() => h.relay.close());

  h.relay.start();
  await flush();
  assert.equal(h.tickets(), 1);

  // First 503 while hidden jumps straight to ceiling (BACKOFF[7] * 0.75 = 45_000ms).
  t.mock.timers.tick(44_999);
  await flush();
  assert.equal(h.tickets(), 1);
  current = { kind: "unavailable", status: 503, retryAfter: "90" };
  t.mock.timers.tick(1);
  await flush();
  assert.equal(h.tickets(), 2);

  // Larger Retry-After (90s) is respected (with random=0.5: 90_000 + 0.5 * 1_000 = 90_500ms).
  t.mock.timers.tick(90_499);
  await flush();
  assert.equal(h.tickets(), 2);
  hidden = false;
  current = { kind: "unavailable", status: 503 };
  t.mock.timers.tick(1);
  await flush();
  assert.equal(h.tickets(), 3);

  // When tab becomes visible again, attempt was NOT reset (now attempt=2 -> BACKOFF[2] * 0.75 = 1_500ms).
  t.mock.timers.tick(1_499);
  await flush();
  assert.equal(h.tickets(), 3);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(h.tickets(), 4);

  // Hidden jitter bounds stay strictly inside [30_000, 60_000].
  for (const [rand, expectedMs] of [[0, 30_000], [1, 60_000]] as const) {
    const b = createRelayHarness({ reply: () => ({ kind: "unavailable", status: 503 }), random: () => rand, isHidden: () => true });
    t.after(() => b.relay.close());
    b.relay.start();
    await flush();
    t.mock.timers.tick(expectedMs - 1);
    await flush();
    assert.equal(b.tickets(), 1);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(b.tickets(), 2);
  }
});
