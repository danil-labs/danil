import assert from "node:assert/strict";
import { test } from "node:test";
import { groupAccounts, limitingWindow, resetLabel, usageTone, windowLabel, windowLeft } from "../src/lib/account-usage.ts";

test("la misma suscripción une máquinas, elige una encendida y conserva el id de cada chip", () => {
  const groups = groupAccounts("claude", [
    { machine: "vm", on: false, accounts: [{ id: "personal", identity: "Ana@Example.com", plan: " Pro " }, { id: "team", identity: "ana@example.com", plan: "Team" }] },
    { machine: "mac", on: true, accounts: [{ id: "copy", identity: "ana@example.com", plan: "pro" }] },
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].members, [{ machine: "vm", id: "personal", on: false }, { machine: "mac", id: "copy", on: true }]);
  assert.equal(groups[0].row.id, "copy");
  assert.deepEqual(groups[0].usageFrom, { machine: "mac", id: "copy", on: true });
  assert.deepEqual(groups[1].members, [{ machine: "vm", id: "team", on: false }]);
});

test("la barra mide el límite que frena primero, dure lo que dure", () => {
  const now = 1_000_000_000_000;
  const w = (label: string, left: number, hours: number | null, scope: string | null = null) =>
    ({ label, used_pct: 100 - left, resets_at: hours === null ? null : now + hours * 3_600_000, scope });
  const pick = (...windows: ReturnType<typeof w>[]) => limitingWindow(windows, now)?.label;
  assert.equal(pick(w("5h", 90, 2), w("semana", 0, 48)), "semana");
  assert.equal(pick(w("5h", 10, 1), w("semana", 70, 96)), "5h");
  assert.equal(pick(w("mes", 82, 144)), "mes", "un proveedor con un solo límite");
  assert.equal(pick(w("5h", 88, 4), w("semana", 60, 72), w("mes", 35, 432)), "mes");
  assert.equal(pick(w("5h", 0, 1), w("semana", 0, 48)), "semana", "agotadas las dos, la que tarda más");
  assert.equal(pick(w("semana", 40, 48), w("5h", 40, 1)), "5h");
  assert.equal(pick(w("sin fecha", 40, null), w("5h", 40, 1)), "5h");
  assert.equal(pick(w("vencida", 0, -1), w("5h", 60, 1)), "5h", "la que ya tuvo reset está entera");
  assert.equal(limitingWindow([], now), null);
});

test("una bolsa de un modelo no tapa el límite general de la cuenta", () => {
  const now = 1_000_000_000_000;
  const w = (label: string, left: number, scope: string | null) => ({ label, used_pct: 100 - left, resets_at: now + 3_600_000, scope });
  assert.equal(limitingWindow([w("Opus", 0, "Opus"), w("semana", 48, null)], now)?.label, "semana");
  assert.equal(limitingWindow([w("claude", 0, "modelos Claude y GPT"), w("gemini", 91, "modelos Gemini")], now)?.label, "gemini");
  assert.equal(limitingWindow([w("a", 80, "GLM A"), w("b", 0, "GLM B")], now)?.label, "a");
});

test("lo que queda, su tono y cuándo vuelve, con las palabras del escritorio", () => {
  assert.equal(windowLeft({ used_pct: 37.6 }), 62);
  assert.equal(windowLeft({ used_pct: 120 }), 0);
  assert.equal(usageTone(4), "error");
  assert.equal(usageTone(20), "warning");
  assert.equal(usageTone(60), "neutral");
  const now = 1_000_000_000_000;
  assert.equal(resetLabel("es", null, 0, now), "sin empezar");
  assert.equal(resetLabel("es", null, 3, now), "sin fecha de reset");
  assert.equal(resetLabel("es", now - 1, 3, now), "ya reseteó");
  assert.equal(resetLabel("es", now + 25 * 60_000, 3, now), "reset en 25 min");
  assert.equal(resetLabel("es", now + 3 * 3_600_000, 3, now), "reset en 3 h");
  assert.equal(resetLabel("es", now + 5 * 86_400_000, 3, now), "reset en 5 días");
  assert.equal(windowLabel("es", { used_pct: 38, resets_at: now + 3 * 3_600_000 }, now), "resta 62% · reset en 3 h");

});

test("una ventana cuyo reset ya pasó se ve entera, no con el uso viejo", () => {
  const now = 1_000_000_000_000;
  assert.equal(windowLeft({ used_pct: 100, resets_at: now - 1 }, now), 100);
  assert.equal(windowLeft({ used_pct: 100, resets_at: now }, now), 100);
  assert.equal(windowLeft({ used_pct: 100, resets_at: now + 60_000 }, now), 0);
  assert.equal(windowLeft({ used_pct: 100, resets_at: null }, now), 0);
  assert.equal(windowLabel("es", { used_pct: 97, resets_at: now - 60_000 }, now), "resta 100% · ya reseteó");
});
