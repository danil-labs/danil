/**
 * El Router IA gratis en `/m/` con la VM apagada, con la flota real del teléfono sobre un socket de mentira. El teléfono
 * no pide el pase de plataforma: lee si la máquina ya lo ofrece. Preguntar nunca la enciende; al encenderla la persona,
 * la fila vuelve a salir con lo que diga su motor.
 *
 *   node --test apps/mobile/scripts/free-router-wake.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_COMMANDS } from "@danil/protocol";
import { FREE_ROUTER_OPENCODE } from "@danil/tasks";
import type { SocketLike } from "../../../packages/features/machines/src/model/relay-frames.ts";
import type { Computer } from "../../../packages/platform-client/src/api.ts";
import { freeModelsOf } from "../src/lib/engine.ts";
import { freeRouterState } from "../src/lib/free-router.ts";
import { accountFleet } from "../src/lib/hosts.ts";

const PASS = ["set_free_router_union", "free_router_binding", "prove_free_router_binding", "set_free_router_grant", "clear_free_router_grant", "release_free_router_owner"];
const VM = { computer_id: "mch_1", name: "VM", state: "stopped", provider: null, wakeable: true } as Computer;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const policy = { workspace_id: "w1", version: 3, providers: ["kilo", "vercel", "reflection"], lines: [{ clave: "x" }], terms: [], acceptance_ref: "", enabled: true, accepted: true, authority: "platform" };
const answers: Record<string, unknown> = {
  list_workspaces: { active: "w1", workspaces: [{ id: "w1", name: "W" }], free_model_policy: policy },
  list_surfaces: [{ id: "danil-free", provider: FREE_ROUTER_OPENCODE, label: "Router", catalogo: "gratuitos", usable: true, marca: null, porque: null }],
  list_models: { provider: FREE_ROUTER_OPENCODE, models: [{ id: "danil-free/reflection/beam-free", label: "Beam", efforts: [], default_effort: null, gratis: true, note: null }] },
};

class Socket implements SocketLike {
  static last: Socket | null = null;
  static commands: string[] = [];
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  protocols: string[];
  constructor(_url: string, protocols: string[] = []) {
    this.protocols = protocols;
    Socket.last = this;
  }
  get protocol() { return this.protocols[0]; }
  open() { this.readyState = 1; this.onopen?.({}); this.push({ type: "state", state: "online" }); }
  push(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  send(data: string) {
    const m = JSON.parse(data) as { type: string; id?: string; command?: string };
    if (m.type !== "call") return;
    Socket.commands.push(m.command!);
    setTimeout(() => this.push({ type: "result", id: m.id, value: answers[m.command!] ?? { ok: true } }), 0);
  }
  close(code = 1000, reason?: string) { this.readyState = 3; this.onclose?.({ code, reason }); }
}

test("asking for the Router never wakes a sleeping VM on /m/, and it is offered again once the person wakes it", async () => {
  assert.deepEqual(PASS.filter((command) => (APP_COMMANDS as readonly string[]).includes(command)), [], "the phone sends no order of the pass");

  let awake = false;
  let woke = 0;
  const machines = accountFleet({
    endpoint: "wss://connect.example",
    admit: async (id) => {
      if (!awake) throw Object.assign(new Error("machine_stopped"), { code: "machine_stopped" });
      return { url: `wss://connect.example/v1/machines/${id}/session`, ticket: "t", protocol: "danil.machine-session.v1" };
    },
    wake: async () => { woke++; awake = true; setTimeout(() => Socket.last?.open(), 10); return true; },
  }, (url, protocols) => new Socket(url, protocols));
  try {
    const [host] = machines.set([VM]);
    await sleep(15);
    // El selector abierto y vuelto a abrir muchas más veces de las que cabrían en cinco minutos.
    for (let i = 0; i < 300; i++) assert.deepEqual(await freeModelsOf(host, "w1"), []);
    assert.equal(woke, 0);
    assert.deepEqual(Socket.commands, []);

    await host.call("send_message", "w1", { session: null, project: "", prompt: "hola" });
    assert.equal(woke, 1, "the message is the gesture that wakes it");
    const rows = await freeModelsOf(host, "w1");
    assert.equal(rows[0]?.usable, true);
    assert.equal(freeRouterState(rows), "ready");
    assert.equal(woke, 1);
  } finally {
    machines.close();
  }
});
