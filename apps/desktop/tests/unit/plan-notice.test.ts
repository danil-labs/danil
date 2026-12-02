import { strict as assert } from "node:assert";
import { test } from "node:test";
import { creditsLine, planNotice } from "../../../../packages/features/chat/src/model/plan-notice.ts";
import { hasBusinessChannels, parseCreditsSplit, parsePlanAccess, readPlanAccess } from "../../../../packages/platform-client/src/organization-access.ts";

const access = (body: Record<string, unknown>) => parsePlanAccess({ organization_id: "org_1", plan_key: "team", state: "suspended", payer: { is_you: true }, ...body });

test("el plan de treasury se lee tolerante: lo que falta queda en null y lo roto no se lee (regla 10)", () => {
  assert.deepEqual(access({ edition: "business" }), { organization_id: "org_1", plan_key: "team", state: "suspended", edition: "business", payer: true });
  assert.equal(access({ edition: undefined })?.edition, null);
  assert.equal(access({ payer: undefined })?.payer, null);
  assert.equal(access({ state: "dormant" }), null);
  assert.equal(access({ plan_key: "" }), null);
  // Un plan que el contrato no conoce no se adivina: sin canales ni aviso.
  assert.equal(access({ plan_key: "platinum" }), null);
  assert.equal(parsePlanAccess(null), null);
  assert.equal(parsePlanAccess("team"), null);
});

test("canales solo con Business o Enterprise; sin dato, no", () => {
  assert.equal(hasBusinessChannels(access({ edition: "business" })), true);
  assert.equal(hasBusinessChannels(access({ plan_key: "enterprise" })), true);
  assert.equal(hasBusinessChannels(access({})), false);
  assert.equal(hasBusinessChannels(access({ plan_key: "pro", edition: "business" })), false);
  assert.equal(hasBusinessChannels(access({ plan_key: "free" })), false);
  assert.equal(hasBusinessChannels(null), false);
});

test("Team o Business suspendido: quien paga reactiva; quien no, aviso de miembro sin cobro", () => {
  assert.deepEqual(planNotice(access({ edition: "business" })), { kind: "team_owner", plan: "Business" });
  assert.deepEqual(planNotice(access({})), { kind: "team_owner", plan: "Team" });
  assert.deepEqual(planNotice(access({ plan_key: "enterprise" })), { kind: "team_owner", plan: "Enterprise" });
  assert.deepEqual(planNotice(access({ payer: { is_you: false } })), { kind: "team_member", plan: "Team" });
  // Sin saber quién paga, nunca se ofrece cobrar.
  assert.deepEqual(planNotice(access({ edition: "business", payer: undefined })), { kind: "team_member", plan: "Business" });
});

test("Pro suspendido avisa con Reactivar Pro; un plan activo, Free o sin respuesta no avisa", () => {
  assert.deepEqual(planNotice(access({ plan_key: "pro" })), { kind: "pro_expired", plan: "Pro" });
  assert.equal(planNotice(access({ state: "active" })), null);
  assert.equal(planNotice(access({ state: "canceled_pending" })), null);
  assert.equal(planNotice(access({ plan_key: "free", state: "none" })), null);
  assert.equal(planNotice(null), null);
});

test("el saldo distingue comprado de incluido cuando treasury lo da, y si no viene no se adivina", () => {
  const money = (amount: string) => ({ currency: "MXN", amount_micro: amount });
  const split = parseCreditsSplit({ organization_id: "org_1", purchased: money("145000000"), included: money("0") }, "org_1");
  assert.deepEqual(split, { organization_id: "org_1", purchased: 145, included: 0 });
  assert.deepEqual(creditsLine(split), { key: "chat.plan_notice.pro.credits_split", purchased: 145, included: 0 });
  const onlyPurchased = parseCreditsSplit({ organization_id: "org_1", purchased: money("5000000") }, "org_1");
  assert.deepEqual(creditsLine(onlyPurchased), { key: "chat.plan_notice.pro.credits_purchased", purchased: 5, included: null });
  assert.equal(creditsLine(parseCreditsSplit({ organization_id: "org_1" }, "org_1")), null);
  // El saldo de otra organización no se enseña.
  assert.equal(parseCreditsSplit({ organization_id: "org_2", purchased: money("1") }, "org_1"), null);
  assert.equal(creditsLine(null), null);
});

test("riel, bienvenida y composer comparten una sola lectura al abrir; otra clave más tarde relee y un fallo no se guarda", async () => {
  let clock = 1_000_000;
  const now = () => clock;
  const paths: string[] = [];
  let status = 200;
  const send = (async (_method: string, path: string) => {
    paths.push(path);
    return { status, body: { organization_id: "org_1", plan_key: "team", edition: "business", state: "active", payer: { is_you: true } }, headers: {} };
  }) as unknown as Parameters<typeof readPlanAccess>[1];
  const [rail, composer, tour] = await Promise.all([readPlanAccess("ws_a", send, now), readPlanAccess("123", send, now), readPlanAccess("", send, now)]);
  assert.equal(paths.length, 1);
  assert.equal(paths[0], "/v1/billing/organization");
  assert.equal(hasBusinessChannels(rail), true);
  assert.deepEqual(composer, rail);
  assert.deepEqual(tour, rail);
  // La misma clave dentro de 30 s no vuelve a pedir.
  clock += 5_000;
  await readPlanAccess("ws_a", send, now);
  assert.equal(paths.length, 1);
  // Otra clave después del arranque (otro workspace) no se suma a una lectura vieja.
  await readPlanAccess("ws_b", send, now);
  assert.equal(paths.length, 2);
  // Un fallo no queda guardado: la próxima vez se relee.
  status = 503;
  clock += 1_000;
  assert.equal(await readPlanAccess("ws_c", send, now), null);
  status = 200;
  clock += 1_000;
  assert.notEqual(await readPlanAccess("ws_c", send, now), null);
  assert.equal(paths.length, 4);
});
