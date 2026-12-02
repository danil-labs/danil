/**
 * El túnel de un puerto de otra máquina (`features/machines/src/model/port-tunnels.ts`):
 * se crea al primer abrir o copiar, dos clics comparten la creación, un motor anterior
 * y un borde sin la ruta degradan con su motivo, y el ticket nunca se reutiliza.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { createPortTunnels, failureOf, type TunnelDeps, withTunnelEdgeContext } from "../../../../packages/features/machines/src/model/port-tunnels.ts";

const UNKNOWN = { code: "command" };
const unknownCommand = (e: unknown) => (e as { code?: string } | null)?.code === "command";
const lease = (id: string, port: number) => ({ tunnel_id: id, workspace: "w", port, pid: 7, command: "node", session: "s1" });

function setup(over: Partial<TunnelDeps> = {}) {
  const calls: string[] = [];
  let n = 0;
  const deps: TunnelDeps = {
    engine: async <T,>(machine: string, command: string, args?: Record<string, unknown>) => {
      calls.push(`${machine} ${command} ${JSON.stringify(args ?? {})}`);
      if (command === "port_tunnel_open") return lease(`tun_${++n}`, Number(args?.port)) as T;
      return { closed: true } as T;
    },
    edge: {
      openTunnel: async (machine, t) => { calls.push(`edge open ${machine} ${t.tunnel_id}`); return { kind: "ok", value: { tunnel_id: t.tunnel_id, preview_url: `https://${t.tunnel_id}.preview.test/`, expires_at: null } }; },
      closeTunnel: async (machine, id) => { calls.push(`edge close ${machine} ${id}`); return { kind: "ok", value: true }; },
      tunnelTicket: async (_m, id) => ({ kind: "ok", value: { url: `https://${id}.preview.test/__danil_auth?ticket=${Math.random()}` } }),
    },
    unknownCommand,
    ...over,
  };
  return { tunnels: createPortTunnels(deps), calls };
}

test("abrir crea el túnel una vez aunque se pulse dos veces a la vez, y cada apertura pide su ticket", async () => {
  const { tunnels, calls } = setup();
  const target = { machine: "cmp_1", port: 3000, pid: 7, session: "s1" };
  const [a, b] = await Promise.all([tunnels.openUrl(target), tunnels.openUrl(target)]);
  assert.equal(calls.filter((c) => c.includes("port_tunnel_open")).length, 1);
  assert.notEqual(a, b, "un ticket es de un solo uso");
  assert.match(calls[0], /"pid":7,"session":"s1"/);
  assert.deepEqual(tunnels.state("cmp_1", 3000), { kind: "active", tunnelId: "tun_1", previewUrl: "https://tun_1.preview.test/" });
  assert.equal(await tunnels.copyUrl(target), "https://tun_1.preview.test/");
});

test("copiar sin preview_url da un ticket nuevo, nunca el localhost", async () => {
  const { tunnels } = setup({
    edge: {
      openTunnel: async (_m, t) => ({ kind: "ok", value: { tunnel_id: t.tunnel_id, preview_url: null, expires_at: null } }),
      closeTunnel: async () => ({ kind: "ok", value: true }),
      tunnelTicket: async () => ({ kind: "ok", value: { url: "https://p.test/__danil_auth?ticket=x" } }),
    },
  });
  assert.equal(await tunnels.copyUrl({ machine: "m", port: 5173 }), "https://p.test/__danil_auth?ticket=x");
});

test("un motor sin port_tunnel_v1 es unsupported, sin tocar el borde", async () => {
  const { tunnels, calls } = setup({ engine: async () => { throw UNKNOWN; } });
  await assert.rejects(tunnels.openUrl({ machine: "m", port: 3000 }));
  assert.deepEqual(tunnels.state("m", 3000), { kind: "failed", reason: "unsupported" });
  assert.equal(calls.some((c) => c.startsWith("edge")), false);
  const announced = setup({ supports: () => false });
  await assert.rejects(announced.tunnels.openUrl({ machine: "m", port: 3000 }));
  assert.equal(announced.calls.length, 0);
});

test("el borde sin la ruta (404/501) es unavailable y suelta el lease del motor", async () => {
  const { tunnels, calls } = setup({
    edge: {
      openTunnel: async () => ({ kind: "unavailable", status: 501 }),
      closeTunnel: async () => ({ kind: "ok", value: true }),
      tunnelTicket: async () => ({ kind: "unavailable", status: 404 }),
    },
  });
  await assert.rejects(tunnels.openUrl({ machine: "m", port: 3000 }));
  assert.deepEqual(tunnels.state("m", 3000), { kind: "failed", reason: "unavailable" });
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(calls.some((c) => c.includes("port_tunnel_close")));
});

test("tras un fallo, el siguiente clic lo vuelve a intentar", async () => {
  let fail = true;
  const { tunnels } = setup({
    engine: async <T,>(_m: string, command: string, args?: Record<string, unknown>) => {
      if (command === "port_tunnel_open" && fail) throw { code: "port_tunnel.error.port_not_listening" };
      return lease("tun_ok", Number(args?.port)) as T;
    },
  });
  await assert.rejects(tunnels.openUrl({ machine: "m", port: 3000 }));
  assert.deepEqual(tunnels.state("m", 3000), { kind: "failed", reason: "not_listening" });
  fail = false;
  await tunnels.openUrl({ machine: "m", port: 3000 });
  assert.equal(tunnels.state("m", 3000)?.kind, "active");
});

test("detener cierra las dos mitades y deja el puerto sin enlace", async () => {
  const { tunnels, calls } = setup();
  await tunnels.ensure({ machine: "m", port: 3000 });
  await tunnels.stop("m", 3000);
  assert.ok(calls.includes('m port_tunnel_close {"tunnelId":"tun_1"}'));
  assert.ok(calls.includes("edge close m tun_1"));
  assert.equal(tunnels.state("m", 3000), null);
});

test("el evento de cierre por puerto cerrado se queda a la vista; los demás cierres lo quitan", async () => {
  const { tunnels } = setup();
  await tunnels.ensure({ machine: "m", port: 3000 });
  await tunnels.ensure({ machine: "m", port: 4000 });
  tunnels.changed({ workspace: "w", tunnel_id: "tun_1", state: "closed", port: 3000, reason: "port_closed" });
  tunnels.changed({ workspace: "w", tunnel_id: "tun_2", state: "closed", port: 4000, reason: "expired" });
  assert.deepEqual(tunnels.state("m", 3000), { kind: "source_closed" });
  assert.equal(tunnels.state("m", 4000), null);
  tunnels.forget("m", 3000);
  assert.equal(tunnels.state("m", 3000), null);
});

test("la lista del motor manda sobre lo recordado", async () => {
  const { tunnels } = setup();
  await tunnels.ensure({ machine: "m", port: 3000 });
  await tunnels.ensure({ machine: "otra", port: 3000 });
  tunnels.reconcile("m", []);
  assert.equal(tunnels.state("m", 3000), null);
  assert.equal(tunnels.state("otra", 3000)?.kind, "active");
});

test("failureOf traduce los códigos del motor", () => {
  assert.equal(failureOf(UNKNOWN, unknownCommand), "unsupported");
  assert.equal(failureOf({ code: "port_tunnel.error.target_forbidden" }, unknownCommand), "forbidden");
  assert.equal(failureOf({ code: "pid_mismatch" }, unknownCommand), "not_listening");
  assert.equal(failureOf(new Error("x"), unknownCommand), "unknown");
});

test("envía workspace, task y next path al registrar túnel y pedir ticket", async () => {
  const seenOpen: unknown[] = [];
  const seenTicket: unknown[] = [];
  const deps: TunnelDeps = {
    engine: async () => ({
      tunnel_id: "tun_path1234",
      workspace: "/tmp/w",
      port: 3000,
      bind_host: "127.0.0.1",
      bind_family: "ipv4",
      pid: 1,
      command: "node",
      session: null,
      project: null,
      external: false,
      visibility: "private",
      created_at: 0,
      expires_at: 9999999999999,
      idle_ttl_seconds: 300,
    }) as never,
    edge: {
      openTunnel: async (_m, body) => {
        seenOpen.push(body);
        return { kind: "ok", value: { tunnel_id: body.tunnel_id, preview_url: "https://tun-path1234.preview.danil.ai/", expires_at: null } };
      },
      closeTunnel: async () => ({ kind: "ok", value: true }),
      tunnelTicket: async (_m, _id, opts) => {
        seenTicket.push(opts);
        return { kind: "ok", value: { url: "https://tun-path1234.preview.danil.ai/__danil_auth?ticket=t&next=%2Fapp" } };
      },
    },
    unknownCommand,
  };
  const tunnels = createPortTunnels(deps);
  const target = { machine: "m1", port: 3000, workspace: "ws_1", task: "tsk_2", path: "/app?a=1" };
  await tunnels.openUrl(target);
  assert.deepEqual(seenOpen[0], { tunnel_id: "tun_path1234", port: 3000, workspace: "ws_1", task: "tsk_2" });
  assert.deepEqual(seenTicket[0], { next: "/app?a=1" });
  assert.equal(await tunnels.copyUrl(target), "https://tun-path1234.preview.danil.ai/app?a=1");
});

test("withTunnelEdgeContext adjunta el contexto activo y respeta un context explícito o null", async () => {
  const seen: Array<{ command: string; args?: Record<string, unknown> }> = [];
  let ctx: string | null = "ctx_1";
  const wrapped = withTunnelEdgeContext(
    async (command, args) => {
      seen.push({ command, args });
      return { ok: true };
    },
    () => ctx,
  );
  await wrapped("danil_edge_fetch", { method: "POST", path: "/v1/machines/m_1/tunnels" });
  ctx = "ctx_2";
  await wrapped("danil_edge_fetch", { method: "POST", path: "/v1/machines/m_1/tunnels/t_1/ticket" });
  await wrapped("danil_edge_fetch", { method: "GET", path: "/v1/machines", context: "ctx_explicit" });
  ctx = null;
  await wrapped("danil_edge_fetch", { method: "POST", path: "/v1/machines/m_1/tunnels" });
  assert.deepEqual(seen, [
    { command: "danil_edge_fetch", args: { method: "POST", path: "/v1/machines/m_1/tunnels", context: "ctx_1" } },
    { command: "danil_edge_fetch", args: { method: "POST", path: "/v1/machines/m_1/tunnels/t_1/ticket", context: "ctx_2" } },
    { command: "danil_edge_fetch", args: { method: "GET", path: "/v1/machines", context: "ctx_explicit" } },
    { command: "danil_edge_fetch", args: { method: "POST", path: "/v1/machines/m_1/tunnels" } },
  ]);
});
