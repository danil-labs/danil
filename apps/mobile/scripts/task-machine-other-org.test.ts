/**
 * Reproducción (bug de producción en `app.danil.ai/m/task/…`: «Algo falló: unknown_machine: mch_…»).
 * El teléfono lista solo las máquinas de su contexto (`contextFor`: la organización activa o el
 * `default_context` del conjunto, que la web cambia con `identity/organizations/select`). Una tarea en
 * la VM de staff de otra organización de la persona queda sin máquina en la flota.
 *
 * Fallan a propósito hasta que la tarea abierta resuelva su máquina por su propia organización.
 *
 *   node --test apps/mobile/scripts/task-machine-other-org.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Computer, SocketLike } from "@terminus/computers";
import { taskScreenReachability } from "../src/lib/authGuard.ts";
import { contextFor, sessionSetOf } from "../src/lib/edge-sessions.ts";
import { sendToTask } from "../src/lib/engine.ts";
import { accountFleet } from "../src/lib/hosts.ts";

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { type: string; id?: string; command?: string }[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  url: string;
  protocols: string[];
  constructor(url: string, protocols: string[] = []) {
    this.url = url;
    this.protocols = protocols;
    FakeSocket.all.push(this);
  }
  open(state: string) {
    this.readyState = 1;
    this.onopen?.({});
    this.onmessage?.({ data: JSON.stringify({ type: "state", state }) });
  }
  send(data: string) {
    const m = JSON.parse(data);
    this.sent.push(m);
    if (m.type === "call") setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "result", id: m.id, value: { ok: true } }) }), 0);
  }
  close(code = 1000, reason?: string) {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** La VM de staff (organización A, apagada) y la de la organización B. */
const STAFF = { computer_id: "mch_staff", name: "mch_staff", state: "stopped", provider: null, wakeable: true } as Computer;
const OTHER = { computer_id: "mch_b", name: "VM B", state: "online", provider: null, wakeable: true } as Computer;
/** `GET /v1/identity/sessions`: tres organizaciones; la web eligió B (`default_context`). */
const SESSIONS = sessionSetOf({
  default_context: "ctx_b",
  items: [{ contexts: [{ context_id: "ctx_a", org: "org_a" }, { context_id: "ctx_b", org: "org_b" }, { context_id: "ctx_c", org: "org_c" }] }],
});
/** `GET /v1/machines` por contexto. */
const LISTED: Record<string, Computer[]> = { ctx_a: [STAFF], ctx_b: [OTHER], ctx_c: [] };
/** `task.error` de `src/lib/i18n.ts` (es), lo que pinta `fail` en la pantalla de la tarea; i18n importa Expo y no carga en Node. */
const taskError = (detail: string) => `Algo falló: ${detail}`;
const DRAFT = { prompt: "hola", provider: "claude", model: null, effort: null, permissionMode: null, attachments: [] } as never;

test("BUG: con la organización B activa, la tarea en la VM de staff de A no tiene máquina (missing_host)", async (t) => {
  FakeSocket.all = [];
  const context = contextFor(SESSIONS, "org_b");
  assert.equal(context, "ctx_b", "el teléfono lleva el contexto de la organización activa");
  const machines = accountFleet(
    { endpoint: "wss://connect.example", admit: async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" }) },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  const hosts = machines.set(LISTED[context!]);
  await sleep(5);
  // `/m/task/mch_staff/<workspace>/<folder>/<id>`: la pantalla busca la máquina por id (`hostOf`).
  const host = hosts.find((h) => h.id === STAFF.computer_id);
  const reach = taskScreenReachability({ machinesReady: true, contextReady: true, fleet: "ok", hasHost: Boolean(host), hasView: false });
  assert.notEqual(reach, "missing_host", "una tarea de otra organización de la persona se abre: su máquina se resuelve por su organización");
});

test("BUG: la pantalla conserva la máquina de A y la lista se relee con el contexto de B: «Algo falló: unknown_machine: mch_staff»", async (t) => {
  FakeSocket.all = [];
  const machines = accountFleet(
    {
      endpoint: "wss://connect.example",
      admit: async (id) => ({ url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" }),
      wake: async (id) => { setTimeout(() => FakeSocket.all.filter((s) => s.url.includes(id)).at(-1)?.open("online"), 0); return true; },
    },
    (url, protocols) => new FakeSocket(url, protocols),
  );
  t.after(() => machines.close());
  // Al abrir la tarea el contexto era A (su organización): la VM de staff es de la flota y la pantalla tiene su `Host`.
  const [staff] = machines.set(LISTED.ctx_a);
  await sleep(5);
  // La web cambió de organización (`default_context` = B) y el teléfono relee su lista con ese contexto
  // (volver al frente, `reloadComputers`): la VM de staff sale de la flota, pero el `Host` sigue en la
  // pantalla (o en `taskQueue`) hasta el próximo render.
  machines.set(LISTED[contextFor(SESSIONS, null)!]);
  const error = await sendToTask(staff, "w_a", "", "s1", DRAFT).then(() => null, (e: unknown) => e);
  // Lo que pinta `fail` en `src/app/task/[host]/[workspace]/[folder]/[id].tsx`.
  const shown = error ? taskError(error instanceof Error ? error.message : String(error)) : null;
  assert.equal(shown?.includes("unknown_machine") ?? false, false, `la persona nunca ve un código crudo; hoy ve: ${shown}`);
  assert.equal(error, null, "el mensaje de una tarea abierta llega a su máquina aunque la lista activa sea de otra organización");
});
