import assert from "node:assert/strict";
import { test } from "node:test";
import { edgeControlPlane } from "../src/lib/edge.ts";
import { creditsRejections } from "../src/lib/failureNotice.ts";

/** Lo que el teléfono lee de `GET /v1/credits/balance` y cómo cuenta un rechazo de Danil Credits. */
function plane(balance: unknown, status = 200) {
  const asked: string[] = [];
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    asked.push(`${url.pathname}@${headers.get("X-Danil-Session")}`);
    if (url.pathname === "/v1/identity/sessions") return Response.json({ items: [{ sub: "user_A", contexts: [{ context_id: "ctx_a", org: "org_a", role: "member" }] }] });
    return Response.json(balance, { status, headers: { "X-Danil-Session-Applied": "ctx_a", "X-Danil-Session-Applied-Org": "org_a" } });
  }) as typeof fetch;
  return { asked, edge: edgeControlPlane({ origin: "https://edge.example", timeoutMs: 1000 }, { fetch: request, context: () => "ctx_a", organization: () => "org_a" }) };
}
const body = (over = {}) => ({ organization_id: "org_a", available: { currency: "MXN", amount_micro: "0" }, danil_credits: { state: "no_balance" }, ...over });

test("lee el veredicto con el contexto y el rol de la organización activa", async () => {
  const p = plane(body());
  await p.edge.sessions();
  assert.deepEqual(await p.edge.creditsAccess("ctx_a"), { org: "org_a", amount: 0, state: "no_balance", personal: false, canBuy: false });
  assert.equal(p.asked.at(-1), "/v1/credits/balance@ctx_a");
});

test("sin el campo, con cero, no se sabe; otra organización o un fallo no se leen como sin saldo", async () => {
  assert.equal((await plane(body({ danil_credits: undefined })).edge.creditsAccess())?.state, null);
  assert.equal(await plane(body({ organization_id: "org_b" })).edge.creditsAccess(), null);
  assert.equal(await plane({ code: "unavailable" }, 503).edge.creditsAccess(), null);
  const other = plane(body());
  assert.equal(await other.edge.creditsAccess("ctx_b"), null);
  assert.deepEqual(other.asked, []);
});

test("abrir y cerrar el selector no repite la lectura; tras un turno, sí", async () => {
  const p = plane(body());
  await p.edge.creditsAccess();
  await p.edge.creditsAccess("ctx_a");
  assert.equal(p.asked.length, 1);
  await p.edge.creditsAccess("ctx_a", true);
  assert.equal(p.asked.length, 2);
  const failing = plane({ code: "unavailable" }, 503);
  await failing.edge.creditsAccess();
  const before = failing.asked.length;
  await failing.edge.creditsAccess();
  assert.ok(failing.asked.length > before);
});

test("solo es de Danil Credits el rechazo del turno pedido con Danil Credits", () => {
  const fallo = { clase: "sin_saldo", detail: "402" };
  const message = (key: string, role: string, extra = {}) => ({ key, kind: "message", role, text: "", ...extra });
  const keys = creditsRejections([
    message("u1", "user", { model: "danil-credits/danil/equilibrado" }), message("f1", "system", { meta: "fallo", fallo }),
    message("u2", "user", { model: "gemini" }), message("f2", "system", { meta: "fallo", fallo }),
    message("u3", "user"), message("f3", "system", { meta: "fallo", fallo: { ...fallo, model: "danil-credits/danil/ligero" } }),
  ]);
  assert.deepEqual([...keys], ["f1", "f3"]);
});
