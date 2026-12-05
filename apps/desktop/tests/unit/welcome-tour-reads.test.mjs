/** F6: el recorrido de bienvenida pide el plan solo si hay que mostrarlo y lee a la persona una vez por sesión. */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleFixture } from "../helpers/vite-fixture.mjs";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/eager-reads-fixture.ts");
let fixture;
let bundle;
before(async () => {
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true, writable: true });
  bundle = await bundleFixture(FIXTURE, { name: "welcome-tour" });
  fixture = bundle.mod;
});
after(() => bundle?.dispose());

function readers(welcome) {
  const calls = { welcome: 0, audience: 0 };
  return {
    calls,
    readers: {
      welcome: async () => { calls.welcome++; return typeof welcome === "function" ? welcome() : welcome; },
      audience: async () => { calls.audience++; return { plan: "team", role: "owner" }; },
    },
  };
}

test("F6: whoever already saw the tour does not trigger GET /v1/billing/organization", async () => {
  fixture.forgetWelcome();
  const { calls, readers: r } = readers({ person: "user_A", show: false });
  assert.equal(await fixture.readTour(r), null);
  assert.equal(calls.audience, 0, "show === false: no plan read");
  for (let i = 0; i < 5; i++) assert.equal(await fixture.readTour(r), null);
  assert.equal(calls.welcome, 1, "remounts reuse the identity read of this session");
  assert.equal(calls.audience, 0);
});

test("F6: the tour reads the plan once it has to be shown", async () => {
  fixture.forgetWelcome();
  const { calls, readers: r } = readers({ person: "user_B", show: true });
  assert.deepEqual(await fixture.readTour(r), { person: "user_B", audience: { plan: "team", role: "owner" } });
  assert.equal(calls.welcome, 1);
  assert.equal(calls.audience, 1);
});

test("F6: a failed identity read is not remembered", async () => {
  fixture.forgetWelcome();
  let answer = null;
  const { calls, readers: r } = readers(() => answer);
  assert.equal(await fixture.readTour(r), null);
  answer = { person: "user_C", show: false };
  assert.equal(await fixture.readTour(r), null);
  assert.equal(calls.welcome, 2, "a failure is read again on the next mount");
  assert.equal(await fixture.readTour(r), null);
  assert.equal(calls.welcome, 2);
  assert.equal(calls.audience, 0);
});

test("F6: simultaneous mounts share a single identity read", async () => {
  fixture.forgetWelcome();
  const { calls, readers: r } = readers({ person: "user_D", show: false });
  await Promise.all([fixture.readTour(r), fixture.readTour(r), fixture.readTour(r)]);
  assert.equal(calls.welcome, 1);
});
