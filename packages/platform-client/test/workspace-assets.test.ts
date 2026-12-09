import assert from "node:assert/strict";
import { test } from "node:test";
import { listComputers, startComputer } from "../src/api.ts";
import { edgeIdentity, edgeTransport } from "../src/edge.ts";
import { canAct, defaultComputer, isManaged, powerOf, systemOf, wakes } from "../src/machine.ts";
import { type BlobFetch, accountAssetUrl, readAccountAsset } from "../src/workspace-assets.ts";

test("solo una VM administrada se despierta; apagado es neutro", () => {
  assert.equal(powerOf("online"), "on");
  assert.equal(powerOf("stopped"), "off");
  assert.equal(powerOf("provisioning"), "off");
  assert.equal(powerOf("version_mismatch"), "outdated");
  assert.equal(isManaged({ provider: "aws-ec2" }), true);
  // La regla de la web: sin proveedor es una VM de antes; `kind` y `wakeable` mandan.
  assert.equal(wakes({ provider: null }), true);
  assert.equal(wakes({ provider: null, kind: "physical" }), false);
  assert.equal(wakes({ provider: "aws-ec2", wakeable: false }), false);
  assert.equal(canAct({ provider: "aws-ec2" }, "offline"), "wakes");
  assert.equal(canAct({ kind: "physical" }, "offline"), "asleep");
  assert.equal(canAct({ kind: "physical" }, "online"), "now");
  assert.equal(canAct({ provider: "aws-ec2" }, "outdated"), "outdated");
  const mac = { computer_id: "cmp_mac", provider: null, kind: "physical" };
  const vm = { computer_id: "cmp_vm", provider: "aws-ec2" };
  assert.equal(defaultComputer([mac, vm]), vm);
  assert.equal(defaultComputer([mac]), mac);
  assert.equal(systemOf("linux"), "linux");
  assert.equal(systemOf(" Darwin "), "macos");
  assert.equal(systemOf("win32"), "windows");
  assert.equal(systemOf("freebsd"), null);
  assert.equal(systemOf(null), null);
});

test("la API dice licencia, no tuya y error sin confundirlos", async () => {
  const answer = (status: number, body: unknown = null) => async () => ({ status, ok: status < 300, json: async () => body });
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "license_required" }))).kind, "license");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: { code: "unknown_user" } }))).kind, "no_account");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "unknown_user" }))).kind, "no_account");
  assert.equal((await listComputers("x.example", "t", answer(403))).kind, "error");
  assert.equal((await listComputers("x.example", "t", answer(401))).kind, "unauthorized");
  assert.equal((await startComputer("x.example", "t", "cmp", answer(404))).kind, "missing");
  const ok = await listComputers("x.example", "t", answer(200, [{ computer_id: "cmp_a", state: "online" }, { bad: 1 }]));
  assert.deepEqual(ok.kind === "ok" ? ok.value.map((c) => c.computer_id) : null, ["cmp_a"]);
  let seen: Record<string, string> | undefined;
  await listComputers("x.example", "tok", async (_url, init) => {
    seen = init?.headers;
    return { status: 200, ok: true, json: async () => [] };
  });
  assert.equal(seen?.authorization, "Bearer tok");
  assert.equal((await listComputers("x.example", "t", answer(403, { error: "access_denied" }))).code, "access_denied");
});

const ENDPOINT = "https://computers.test";
const LOGO = `${ENDPOINT}/v1/workspaces/w1/logo`;
const serve = (status: number, blob: Blob, seen: { url?: string; auth?: string } = {}): BlobFetch => async (input, init) => {
  seen.url = input;
  seen.auth = init?.headers?.authorization;
  return { status, ok: status >= 200 && status < 300, blob: async () => blob };
};
const png = (bytes = 8) => new Blob([new Uint8Array(bytes)], { type: "image/png" });

test("el logo de la cuenta se lee con la sesión y solo del plano de control", async () => {
  const seen: { url?: string; auth?: string } = {};
  const blob = await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, png(), seen));
  assert.equal(blob?.type, "image/png");
  assert.equal(seen.url, LOGO);
  assert.equal(seen.auth, "Bearer jwt");
  // Otro origen: la sesión no sale.
  let asked = false;
  assert.equal(await readAccountAsset(ENDPOINT, "https://elsewhere.example/logo.png", "logo", "jwt", async () => { asked = true; throw new Error("no"); }), null);
  assert.equal(asked, false);
  assert.equal(accountAssetUrl(ENDPOINT, "no es una url"), null);
  assert.equal(accountAssetUrl(ENDPOINT, null), null);
});

test("lo que no se puede pintar es null, sin error", async () => {
  let unauthorized = 0;
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(401, png()), () => unauthorized++), null);
  assert.equal(unauthorized, 1);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(404, png())), null);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, new Blob(["<svg/>"], { type: "image/svg+xml" }))), null);
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", serve(200, png(1024 * 1024 + 1))), null);
  assert.ok(await readAccountAsset(ENDPOINT, LOGO, "background", "jwt", serve(200, png(1024 * 1024 + 1))));
  assert.equal(await readAccountAsset(ENDPOINT, LOGO, "logo", "jwt", async () => { throw new Error("red"); }), null);
});

/**
 * El borde `/v1` desde un navegador (`edge.ts`): la cookie de la página, CSRF en cada
 * escritura, nunca un Bearer, y la persona de `identity/me` leída con tolerancia.
 */
const ORIGIN = "https://edge.example";

function recorder(answer: (request: Request) => Response | Promise<Response>) {
  const calls: Request[] = [];
  const request: typeof fetch = async (input, init) => {
    const r = new Request(input, init);
    calls.push(r);
    return answer(r);
  };
  return { calls, request };
}

test("la persona: id obligatorio; nombre, correo, workspace y organizaciones opcionales; campos nuevos se ignoran", async () => {
  const bodies: unknown[] = [
    { id: "user_A", name: "Ana", email: "ana@example.com", workspace: "11", organizations: [{ id: "org_1", name: "Danil" }], extra: { nested: true } },
    { id: "user_B" },
  ];
  const { request } = recorder(async () => Response.json(bodies.shift()));
  const identity = edgeIdentity(edgeTransport({ origin: ORIGIN, timeoutMs: 1000 }, request), ORIGIN);
  assert.deepEqual(await identity.me(), { id: "user_A", name: "Ana", email: "ana@example.com", workspace: "11", organizations: [{ id: "org_1", name: "Danil" }] });
  assert.deepEqual(await identity.me(), { id: "user_B", name: null, email: null, workspace: null, organizations: [] });
});
