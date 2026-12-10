import assert from "node:assert/strict";
import test from "node:test";
import {
  observeViewportSuspend,
  VIEWPORT_MOUNT_MARGIN,
  VIEWPORT_SUSPEND_GRACE_MS,
  VIEWPORT_SUSPEND_MARGIN,
} from "../src/model/viewportSuspend.ts";

type ObserverRecord = {
  rootMargin: string;
  disconnected: boolean;
  fire: (isIntersecting: boolean) => void;
};

function installFakeIntersectionObserver() {
  const original = globalThis.IntersectionObserver;
  const records: ObserverRecord[] = [];
  class FakeIntersectionObserver {
    readonly callback: IntersectionObserverCallback;
    readonly record: ObserverRecord;
    target: Element | null = null;
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback;
      this.record = {
        rootMargin: options?.rootMargin ?? "",
        disconnected: false,
        fire: (isIntersecting: boolean) => {
          if (this.record.disconnected || !this.target) return;
          this.callback([{ isIntersecting, target: this.target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
        },
      };
      records.push(this.record);
    }
    observe(target: Element) { this.target = target; }
    unobserve() {}
    disconnect() { this.record.disconnected = true; }
    takeRecords(): IntersectionObserverEntry[] { return []; }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", {
    value: FakeIntersectionObserver,
    configurable: true,
    writable: true,
  });
  return {
    records,
    restore: () => {
      Object.defineProperty(globalThis, "IntersectionObserver", {
        value: original,
        configurable: true,
        writable: true,
      });
    },
  };
}

test("observeViewportSuspend mounts immediately when IntersectionObserver is unavailable", () => {
  const original = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { value: undefined, configurable: true, writable: true });
  try {
    let enters = 0;
    let suspends = 0;
    const ctrl = observeViewportSuspend({} as Element, {
      onEnter: () => { enters++; },
      onSuspend: () => { suspends++; },
    });
    assert.equal(enters, 1);
    assert.equal(suspends, 0);
    ctrl.recheck();
    ctrl.dispose();
    assert.equal(suspends, 0);
  } finally {
    Object.defineProperty(globalThis, "IntersectionObserver", { value: original, configurable: true, writable: true });
  }
});

test("observeViewportSuspend applies mount/suspend hysteresis and cancels grace timer on quick return", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = installFakeIntersectionObserver();
  try {
    let enters = 0;
    let suspends = 0;
    const ctrl = observeViewportSuspend({} as Element, {
      onEnter: () => { enters++; },
      onSuspend: () => { suspends++; },
    });
    assert.equal(fake.records.length, 2);
    const [mountObs, keepAliveObs] = fake.records;
    assert.equal(mountObs.rootMargin, VIEWPORT_MOUNT_MARGIN);
    assert.equal(keepAliveObs.rootMargin, VIEWPORT_SUSPEND_MARGIN);

    // Enters keep-alive zone only (between 300px and 1000px): does not mount yet.
    keepAliveObs.fire(true);
    assert.equal(enters, 0);

    // Enters mount zone (300px): mounts once.
    mountObs.fire(true);
    assert.equal(enters, 1);

    // Exits 300px while still within 1000px: stays mounted (hysteresis).
    mountObs.fire(false);
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS * 2);
    assert.equal(suspends, 0);

    // Exits 1000px, then re-enters 1000px before grace expires: cancels suspension.
    keepAliveObs.fire(false);
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS - 1);
    assert.equal(suspends, 0);
    keepAliveObs.fire(true);
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS * 2);
    assert.equal(suspends, 0);

    // Exits 1000px and stays away for full grace delay: suspends once.
    keepAliveObs.fire(false);
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS - 1);
    assert.equal(suspends, 0);
    t.mock.timers.tick(1);
    assert.equal(suspends, 1);

    // Re-enters 300px: mounts again cleanly.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    assert.equal(enters, 2);

    ctrl.dispose();
    assert.equal(mountObs.disconnected, true);
    assert.equal(keepAliveObs.disconnected, true);
  } finally {
    fake.restore();
  }
});

test("observeViewportSuspend respects canSuspend blocker and suspends after recheck when cleared", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = installFakeIntersectionObserver();
  try {
    let blocked = false;
    let suspends = 0;
    const ctrl = observeViewportSuspend({} as Element, {
      onEnter: () => {},
      onSuspend: () => { suspends++; },
      canSuspend: () => !blocked,
    });
    const [mountObs, keepAliveObs] = fake.records;
    mountObs.fire(true);
    keepAliveObs.fire(true);

    // Block suspension (e.g. expanded modal) before leaving far offscreen.
    blocked = true;
    keepAliveObs.fire(false);
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS * 3);
    assert.equal(suspends, 0);

    // Clear blocker while still offscreen and recheck: suspends after grace delay.
    blocked = false;
    ctrl.recheck();
    t.mock.timers.tick(VIEWPORT_SUSPEND_GRACE_MS - 1);
    assert.equal(suspends, 0);
    t.mock.timers.tick(1);
    assert.equal(suspends, 1);

    ctrl.dispose();
  } finally {
    fake.restore();
  }
});
