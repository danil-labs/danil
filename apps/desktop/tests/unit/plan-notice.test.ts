import { strict as assert } from "node:assert";
import { test } from "node:test";
import { creditsLine, planNotice } from "../../../../packages/features/chat/src/model/plan-notice.ts";
import { clearPlanAccessCache, hasBusinessChannels, parseCreditsSplit, parsePlanAccess, peekPlanAccess, readPlanAccess } from "../../../../packages/platform-client/src/organization-access.ts";
import { CHANNELS_PLAN_GATE_ENABLED, showsBusinessChannels } from "../../../../packages/shell/src/shell/business-channels-rule.ts";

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


type Reply = { status: number; body?: unknown } | Error;
/** Un `edgeFetch` falso: responde la cola en orden y anota ruta y contexto de cada llamada. */
function fakeEdge(replies: Reply[]) {
  const calls: { path: string; context: string | undefined }[] = [];
  const send = (async (_method: string, path: string, _body?: unknown, _key?: string, context?: string) => {
    calls.push({ path, context });
    const next = replies.shift() ?? { status: 200, body: org("org_1") };
    if (next instanceof Error) throw next;
    return { ...next, headers: {} };
  }) as never;
  return { send, calls };
}
const org = (id: string, extra: Record<string, unknown> = {}) => ({ organization_id: id, plan_key: "team", edition: "business", state: "active", payer: { is_you: true }, ...extra });
const noSleep = async () => {};

test("una lectura por contexto real: las simultáneas comparten la petición, llevan su X-Danil-Session y se reutilizan 30 s", async () => {
  clearPlanAccessCache();
  let clock = 1_000_000;
  const now = () => clock;
  const { send, calls } = fakeEdge([{ status: 200, body: org("org_1") }, { status: 200, body: org("org_2", { edition: null }) }]);
  const [rail, composer] = await Promise.all([readPlanAccess("ctx_1", "org_1", { send, now }), readPlanAccess("ctx_1", null, { send, now })]);
  assert.deepEqual(calls, [{ path: "/v1/billing/organization", context: "ctx_1" }]);
  assert.equal(hasBusinessChannels(rail), true);
  assert.deepEqual(composer, rail);
  // Otro contexto es otra lectura, nunca la del primero.
  const other = await readPlanAccess("ctx_2", "org_2", { send, now });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].context, "ctx_2");
  assert.equal(hasBusinessChannels(other), false);
  // Dentro de 30 s no se vuelve a pedir; lo guardado se ve sin pedir (sin parpadeo al volver).
  clock += 5_000;
  await readPlanAccess("ctx_1", "org_1", { send, now });
  assert.equal(calls.length, 2);
  assert.equal(peekPlanAccess("ctx_1", "org_1", now)?.organization_id, "org_1");
  // Al cambiar de sesión o cuenta se olvida todo.
  clearPlanAccessCache();
  assert.equal(peekPlanAccess("ctx_1", "org_1", now), undefined);
});

test("un fallo pasajero se reintenta con espera acotada y nunca se guarda; uno definitivo no se reintenta", async () => {
  clearPlanAccessCache();
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const flaky = fakeEdge([{ status: 503 }, new TypeError("Failed to fetch"), { status: 200, body: org("org_1") }]);
  assert.equal((await readPlanAccess("ctx_f", "org_1", { send: flaky.send, sleep }))?.organization_id, "org_1");
  assert.equal(flaky.calls.length, 3);
  assert.equal(waits.length, 2);
  assert.ok(waits[0] >= 250 && waits[0] <= 750 && waits[1] >= 500 && waits[1] <= 1500, `espera con jitter: ${waits}`);

  clearPlanAccessCache();
  const down = fakeEdge([{ status: 503 }, { status: 503 }, { status: 502 }, { status: 500 }]);
  assert.equal(await readPlanAccess("ctx_d", null, { send: down.send, sleep: noSleep }), null);
  assert.equal(down.calls.length, 4, "1 intento y 3 reintentos, no más");
  // El fallo no quedó guardado: la siguiente vez se relee.
  const back = fakeEdge([{ status: 200, body: org("org_1") }]);
  assert.notEqual(await readPlanAccess("ctx_d", null, { send: back.send, sleep: noSleep }), null);
  assert.equal(back.calls.length, 1);

  clearPlanAccessCache();
  const missing = fakeEdge([{ status: 404, body: { code: "not_found" } }]);
  assert.equal(await readPlanAccess("ctx_m", null, { send: missing.send, sleep: noSleep }), null);
  // Desk: una ruta fuera de la lista cerrada de Rust llega como negativa con `code`; tampoco se reintenta.
  const desk = fakeEdge([Object.assign(new Error("refused"), { code: "invalid_request" })]);
  assert.equal(await readPlanAccess(null, null, { send: desk.send, sleep: noSleep }), null);
  assert.equal(missing.calls.length + desk.calls.length, 2);
});

test("cancelar (desmontar o cambiar de workspace) corta los reintentos", async () => {
  clearPlanAccessCache();
  const stop = new AbortController();
  const down = fakeEdge([{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]);
  const sleep = async () => stop.abort();
  assert.equal(await readPlanAccess("ctx_a", null, { send: down.send, sleep, signal: stop.signal }), null);
  assert.equal(down.calls.length, 1);
});

test("shared(): un lector que cancela no corta la lectura de los demás, aunque compartan señal o no traigan", async () => {
  clearPlanAccessCache();
  const down = fakeEdge([{ status: 503 }, { status: 200, body: org("org_1") }]);
  let wake: (() => void) | null = null;
  const sleep = (_ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => { wake = resolve; signal?.addEventListener("abort", () => resolve(), { once: true }); });
  const left = new AbortController();
  const right = new AbortController();
  const a = readPlanAccess("ctx_s", null, { send: down.send, sleep, signal: left.signal });
  const b = readPlanAccess("ctx_s", null, { send: down.send, sleep, signal: left.signal });
  const c = readPlanAccess("ctx_s", null, { send: down.send, sleep, signal: right.signal });
  await new Promise((resolve) => setTimeout(resolve, 0));
  left.abort();
  (wake as (() => void) | null)?.();
  const [ra, rb, rc] = await Promise.all([a, b, c]);
  assert.equal(rc?.organization_id, "org_1", "quien sigue esperando recibe el plan");
  assert.equal(ra?.organization_id, "org_1");
  assert.equal(rb?.organization_id, "org_1");
  assert.equal(down.calls.length, 2, "una sola lectura con su reintento, no cortada");
});

test("shared(): si todos cancelan, el siguiente arranca una lectura nueva en vez de heredar la abandonada", async () => {
  clearPlanAccessCache();
  const edge = fakeEdge([{ status: 503 }, { status: 200, body: org("org_1") }]);
  const pending: Array<() => void> = [];
  const sleep = (_ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => { pending.push(resolve); signal?.addEventListener("abort", () => resolve(), { once: true }); });
  const stop = new AbortController();
  const first = readPlanAccess("ctx_r", null, { send: edge.send, sleep, signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 0));
  stop.abort();
  assert.equal(await first, null, "la abandonada termina sin valor");
  const second = await readPlanAccess("ctx_r", null, { send: edge.send, sleep: noSleep });
  assert.equal(second?.organization_id, "org_1", "la nueva lectura llega con el plan");
  assert.equal(edge.calls.length, 2);
  const gone = new AbortController();
  gone.abort();
  assert.equal(await readPlanAccess("ctx_z", null, { send: edge.send, signal: gone.signal }), null, "una señal ya cancelada no pide nada");
  assert.equal(edge.calls.length, 2);
});

test("una respuesta de otra organización se descarta: nunca se pinta el plan de otra", async () => {
  clearPlanAccessCache();
  const { send } = fakeEdge([{ status: 200, body: org("org_other") }]);
  assert.equal(await readPlanAccess("ctx_x", "org_mine", { send, sleep: noSleep }), null);
  assert.equal(peekPlanAccess("ctx_x", "org_mine"), undefined);
});

test("sin filtro por plan, web y Desk enseñan Canales, Conectores, Inventario y Campañas junto con Inbox en todos los planes", () => {
  // Decisión de Alejandro (2026-12-02): sin filtro por plan, Canales, Conectores, Inventario y Campañas se ven
  // junto con Inbox en todos los planes, en la web y en Desk, aunque no haya dato del plan.
  assert.equal(CHANNELS_PLAN_GATE_ENABLED, false);
  const plans = [null, undefined, access({ plan_key: "free" }), access({ plan_key: "pro" }), access({}), access({ edition: "business" }), access({ plan_key: "enterprise" })];
  for (const nativeWindow of [false, true]) {
    for (const plan of plans) assert.equal(showsBusinessChannels(nativeWindow, plan), true, `nativeWindow=${nativeWindow} plan=${plan?.plan_key ?? plan}`);
  }
  // La regla de plan sigue definida para cuando se vuelva a encender el filtro.
  assert.equal(hasBusinessChannels(access({ edition: "business" })), true);
  assert.equal(hasBusinessChannels(access({ plan_key: "pro" })), false);
});
