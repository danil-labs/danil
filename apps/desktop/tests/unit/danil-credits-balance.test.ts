import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { setCapabilities } from "../../../../packages/host/src/platform.ts";
import { createDanilCreditsBalance } from "../../../../packages/features/chat/src/queries/danil-credits-balance.ts";
import type { DanilCreditsReading, DanilCreditsSource } from "../../../../packages/features/chat/src/model/danil-credits.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const ofA: DanilCreditsReading = { amount: 0, state: "no_balance", personal: false, canBuy: true };
const ofB: DanilCreditsReading = { amount: 50, state: "available", personal: false, canBuy: false };

function mount() {
  return createRoot((dispose) => ({ balance: createDanilCreditsBalance(), dispose }));
}

function sourceOf(scope?: () => string) {
  const lab = { reading: ofA, reads: 0 };
  const source: DanilCreditsSource = { readBalance: async () => { lab.reads++; return lab.reading; }, subscribe: () => () => {}, recharge: async () => {}, ...(scope ? { scope } : {}) };
  setCapabilities({ danilCredits: source } as Parameters<typeof setCapabilities>[0]);
  return lab;
}

test("en Desk, el saldo de una organización no se ve en otra tras un cambio que nadie escuchó", async () => {
  const lab = sourceOf();
  const first = mount();
  await tick();
  assert.equal(first.balance.access()?.state, "no_balance");
  first.dispose();
  lab.reading = ofB;
  const second = mount();
  assert.equal(second.balance.access(), null);
  await tick();
  assert.deepEqual(second.balance.access(), ofB);
  assert.equal(lab.reads, 2);
  second.dispose();
});

test("con clave de contexto (web), volver a montar aprovecha la lectura de esa organización", async () => {
  const lab = sourceOf(() => "ctx_a");
  const first = mount();
  await tick();
  first.dispose();
  const second = mount();
  assert.deepEqual(second.balance.access(), ofA);
  await tick();
  assert.equal(lab.reads, 1);
  second.dispose();
});

test("una relectura que falla conserva el veredicto; una respuesta sin él lo quita", async () => {
  const lab = sourceOf(() => "ctx_a");
  const seen = mount();
  await tick();
  (lab as { reading: DanilCreditsReading | null }).reading = null;
  await seen.balance.refresh();
  assert.equal(seen.balance.access()?.state, "no_balance");
  lab.reading = { ...ofA, state: null };
  await seen.balance.refresh();
  assert.equal(seen.balance.access()?.state, null);
  seen.dispose();
});

test("«Agregar créditos» se oculta solo a quien se sabe que no puede comprar", async () => {
  const lab = sourceOf();
  for (const [reading, offered] of [[ofA, true], [ofB, false], [{ ...ofB, canBuy: null }, true]] as const) {
    lab.reading = reading;
    const seen = mount();
    await tick();
    assert.equal(Boolean(seen.balance.recharge()), offered);
    seen.dispose();
  }
});
