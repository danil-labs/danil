import assert from "node:assert/strict";
import test from "node:test";
import { statusOfTurn } from "../../../../packages/ui/src/lib/status/index.ts";
import { type CreditsAccess, canBuyCredits, creditsNotice, creditsRejection, danilCreditsState, isCreditsRejection, modelOfTurn } from "../../../../packages/ui/src/lib/tasks/credits-access.ts";
import { WORDS } from "../../../../packages/ui/src/words.ts";

const access = (over: Partial<CreditsAccess> = {}): CreditsAccess => ({ state: "no_balance", personal: false, canBuy: false, ...over });
const CREDITS = "danil-credits/danil/equilibrado";

test("el veredicto sale solo del campo del servidor: ni un saldo en cero ni un valor nuevo cuentan como sin saldo", () => {
  assert.equal(danilCreditsState({ danil_credits: { state: "no_balance" } }), "no_balance");
  assert.equal(danilCreditsState({ available: { currency: "MXN", amount_micro: "0" }, admission: { admitted: false } }), null);
  assert.equal(danilCreditsState({ danil_credits: { state: "algo_nuevo" } }), null);
  for (const body of [null, undefined, "x", {}, { danil_credits: null }]) assert.equal(danilCreditsState(body), null);
});

test("sin saber o disponible no hay aviso", () => {
  assert.equal(creditsNotice(null), null);
  assert.equal(creditsNotice(access({ state: null })), null);
  assert.equal(creditsNotice(access({ state: "available" })), null);
});

test("el aviso distingue la causa y a la persona, y comprar solo sale a quien puede", () => {
  const es = (over: Partial<CreditsAccess>) => { const n = creditsNotice(access(over))!; return [WORDS.es[n.title as keyof typeof WORDS.es], WORDS.es[n.body as keyof typeof WORDS.es], n.buy]; };
  assert.deepEqual(es({ canBuy: true }), ["Tu organización no tiene créditos de Danil.", "Puedes usar tu propia cuenta de IA.", true]);
  assert.deepEqual(es({}), ["Tu organización no tiene créditos de Danil.", "Puedes usar tu propia cuenta de IA o pedir a un administrador que compre créditos.", false]);
  assert.deepEqual(es({ personal: true, canBuy: true }), ["No tienes créditos de Danil.", "Puedes usar tu propia cuenta de IA.", true]);
  assert.deepEqual(es({ canBuy: null }), ["Tu organización no tiene créditos de Danil.", "Puedes usar tu propia cuenta de IA.", false]);
  assert.deepEqual(es({ state: "not_admitted", canBuy: true }), ["Danil Credits no está disponible para ti por ahora.", "Puedes usar tu propia cuenta de IA.", false]);
  assert.deepEqual([canBuyCredits("owner"), canBuyCredits("admin"), canBuyCredits("member"), canBuyCredits(undefined)], [true, true, false, null]);
});

test("todas las frases existen en los dos idiomas", () => {
  for (const state of ["no_balance", "not_admitted"] as const) for (const personal of [true, false]) for (const canBuy of [true, false]) {
    const n = creditsNotice({ state, personal, canBuy })!;
    for (const key of [n.title, n.body]) for (const words of [WORDS.es, WORDS.en]) assert.ok(key in words, key);
  }
});

test("la fila del rechazo no afirma que falte saldo si el servidor no lo dice, y la cuenta propia conserva su frase", () => {
  const status = statusOfTurn({ clase: "sin_saldo", detail: "402" });
  assert.equal(isCreditsRejection(status, CREDITS), true);
  assert.equal(isCreditsRejection(status, "gpt-5"), false);
  assert.equal(isCreditsRejection(status, null), false);
  assert.equal(isCreditsRejection(statusOfTurn({ clase: "sin_saldo", motivo: "insufficient_funds_for_request" }), CREDITS), false);
  const unknown = creditsRejection(status, null);
  assert.deepEqual([unknown.what, unknown.action, unknown.secondaryAction], [{ clave: "chat.credits_notice.rejected" }, "switch_account", undefined]);
  const buyer = creditsRejection(status, access({ canBuy: true }));
  assert.deepEqual([buyer.what, buyer.action, buyer.secondaryAction], [{ clave: "chat.credits_notice.no_balance.org" }, "switch_account", "top_up"]);
  assert.equal(creditsRejection(status, access({ state: "not_admitted", canBuy: true })).secondaryAction, undefined);
});

test("el modelo del turno que falló es el de su mensaje, no el de uno posterior", () => {
  const msgs = [{ role: "user", model: CREDITS }, { role: "system" }, { role: "user", model: "gemini" }, { role: "system" }];
  assert.equal(modelOfTurn(msgs, 1), CREDITS);
  assert.equal(modelOfTurn(msgs, 3), "gemini");
  assert.equal(modelOfTurn([{ role: "system" }], 0), null);
  // Contestar un permiso o una pregunta deja una fila de la persona a mitad del turno: no pide otro.
  assert.equal(modelOfTurn([{ role: "user", model: CREDITS }, { role: "user", text: "", permission: { allow: true } }, { role: "user", respuestas: [] }, { role: "system" }], 3), CREDITS);
});
