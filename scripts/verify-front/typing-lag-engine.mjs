// El motor simulado del gate de typing lag (`typing-lag.mjs`): habla el relé RPC1 real (`state`/`engine`/`auth`/
// `subscribe`/`call` → `result` y `events`, como `attachFixtures` de scripts/verify-parity/edge-fixtures.mjs), con un
// hilo de 120 mensajes previos y un stream sostenido sobre ese hilo y dos hilos más en fondo. Todo es determinista:
// el contenido sale de tablas fijas y el ritmo de un reloj por tiempo transcurrido, no de `setInterval` (que deriva).

const WORKSPACE = "ws_1";
export const ACTIVE_TASK = "t1";
export const BACKGROUND_TASKS = ["t2", "t3"];
export const TASK_TITLE = "Tarea con historial largo";
/** Texto del primer delta del hilo activo: el arnés espera verlo pintado antes de medir. */
export const STREAM_MARK = "Arranque del stream de medición.";

const MARKDOWN = [
  "## Resumen\n\nRevisé **tres** módulos y dejé _notas_ en cada uno.\n\n- [x] lectura\n- [ ] escritura\n- [ ] pruebas\n",
  "| Archivo | Líneas | Estado |\n|---|---:|---|\n| `store.ts` | 412 | revisar |\n| `view.tsx` | 128 | ok |\n| `rpc.ts` | 77 | ok |\n",
  "```ts\nexport function suma(a: number, b: number): number {\n  return a + b;\n}\nconst total = [1, 2, 3].reduce(suma, 0);\n```\n",
  "La varianza es $\\sigma^2 = \\frac{1}{n}\\sum_{i=1}^{n}(x_i-\\mu)^2$ y la cota queda\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n",
  "> Nota: el turno sigue abierto.\n\n1. Primero se lee.\n2. Luego se escribe.\n3. Al final se prueba con `pnpm verify`.\n",
  "```python\ndef fib(n):\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n```\n\nVer ~~antes~~ ahora en https://danil.ai/docs.\n",
];

/** 120 mensajes previos: pregunta y respuesta alternadas, la respuesta rota entre Markdown GFM, código y fórmulas. */
export function history(count = 120) {
  return Array.from({ length: count }, (_, i) => i % 2 === 0
    ? { role: "user", id: `u${i}`, at: 1_700_000_000_000 + i * 60_000, text: `Pregunta ${i}: ¿qué sigue en el módulo ${i % 7}?` }
    : { role: "assistant", id: `a${i}`, at: 1_700_000_000_000 + i * 60_000, text: `Respuesta ${i}.\n\n${MARKDOWN[i % MARKDOWN.length]}` });
}

/** Trocea el Markdown en fragmentos de 4 a 15 caracteres, como los deltas de un CLI. */
function pieces(seed) {
  const text = MARKDOWN.map((m, i) => MARKDOWN[(i + seed) % MARKDOWN.length]).join("\n");
  const out = [];
  for (let at = 0, k = seed; at < text.length; k++) {
    const size = 4 + ((k * 7) % 12);
    out.push(text.slice(at, at + size));
    at += size;
  }
  return out;
}

const chat = (session, kind, text, extra = {}) => ({ name: "chat", payload: { workspace: WORKSPACE, session, kind, text, meta: null, ok: null, request_id: null, ...extra } });

/**
 * El relé de cada máquina. `streaming()` arranca los turnos y el stream; `stop()` los cierra con `done`.
 * `ready(ms)` se cumple cuando el hilo activo se cargó por `load_session` en algún relé (el que pinta), o rechaza
 * pasado `ms` con lo que el motor vio: un arranque que no llega no cuelga el job hasta su `timeout-minutes`.
 */
export function createEngine({ deltasPerSecond = 60, backgroundDeltasPerSecond = 30, toolEveryMs = 250, historyCount = 120, log = null } = {}) {
  // Un ritmo de 0 dejaría `tick` en un bucle sin fin (`elapsed / 0`): se rechaza al crear el motor.
  for (const [name, value, min] of [["deltasPerSecond", deltasPerSecond, 1], ["backgroundDeltasPerSecond", backgroundDeltasPerSecond, 0], ["toolEveryMs", toolEveryMs, 1], ["historyCount", historyCount, 2]]) {
    if (!Number.isFinite(value) || value < min) throw new Error(`createEngine: ${name}=${value} debe ser >= ${min}`);
  }
  const turns = history(historyCount);
  const sockets = new Set();
  let chatSocket = null;
  let cursor = 0;
  let running = false;
  let timer = null;
  let toolsFrom = null;
  let tools = 0;
  let resolveReady;
  const loaded = new Promise((ok) => { resolveReady = ok; });
  const counts = { deltas: 0, background: 0, tools: 0, frames: 0, send_failures: 0 };
  let calls = 0;
  /** Lo que el motor vio, para los mensajes de error. */
  const state = () => ({ sockets: sockets.size, chat_socket: chatSocket !== null, calls, running, ...counts });
  const ready = (ms) => {
    let timer;
    const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`el relé no cargó el hilo activo en ${ms} ms (${JSON.stringify(state())})`)), ms); });
    return Promise.race([loaded, late]).finally(() => clearTimeout(timer));
  };
  /** Un frame al relé que cargó el hilo abierto (la otra máquina de la organización también abre el suyo); un socket ya cerrado no rompe el stream. */
  const emit = (events) => {
    if (!chatSocket) return;
    try {
      chatSocket.send(JSON.stringify({ type: "events", runtime: "rt-typing-lag", cursor: ++cursor, replay: false, events }));
      counts.frames++;
    } catch (error) {
      counts.send_failures++;
      log?.(`no se pudo mandar al relé: ${String(error?.message ?? error)}`);
      chatSocket = null;
    }
  };
  const session = (id, title) => ({ id, title, last_message: "", provider: "codex", model: "gpt-5.6", refs: [], created_at: 1000, updated_at: 1000, turns: id === ACTIVE_TASK ? historyCount : 2, parent: null, esperando: false });
  const answers = {
    list_workspace_attention: () => [],
    pending_requests: () => ({ questions: [], permissions: [] }),
    list_agents: () => ({ agents: [], rechazados: [] }),
    list_mentions: () => ({ fuentes: [], archivos: [] }),
    list_slash_menu: () => ({ commands: [], skills: [], side_question: null }),
    session_folder: () => "/lab/p1",
    session_usage: () => null,
    list_session_git: () => ({}),
    kn_pending: () => null,
    sync_workspace_context: () => null,
    list_workspaces: () => answers.workspaces_startup(),
    workspaces_startup: () => ({ workspaces: [{ id: WORKSPACE, name: "Alpha", context_root: null }, { id: "ws_2", name: "Beta", context_root: null }], active: WORKSPACE }),
    list_projects: () => [{ id: "p1", name: "Proyecto 1", working_directory: "/lab/p1", kind: "git", portfolio: null, sources: [] }],
    list_live_sessions: () => [session(ACTIVE_TASK, TASK_TITLE), session("t2", "Tarea en fondo 2"), session("t3", "Tarea en fondo 3")],
    load_session: (args) => {
      const id = args?.id ?? ACTIVE_TASK;
      const body = id === ACTIVE_TASK ? turns : [{ role: "user", id: `${id}-u`, at: 1, text: `Pregunta de ${id}` }, { role: "assistant", id: `${id}-a`, at: 2, text: `Respuesta de ${id}` }];
      return { id, provider: "codex", sources: [], model: "gpt-5.6", effort: null, permission_mode: null, turns: body };
    },
    list_surfaces: () => [{ id: "codex", provider: "codex", label: "Codex", catalogo: "todo", usable: true, marca: null, porque: null }],
    list_models: () => ({ provider: "codex", models: [{ id: "gpt-5.6", label: "GPT-5.6", gratis: null, note: null, efforts: [], default_effort: null }], fallback: false }),
    list_providers: () => [{ id: "codex", label: "Codex", available: true, driver: true }],
    list_active_turns: () => (running ? [ACTIVE_TASK, ...BACKGROUND_TASKS] : []),
    task_history: () => ({ history: { archived: false, events: [], recovery: null }, branch: null, path: "/lab", available: true, owned: false, restorable: false, recreatable: false, incomplete: false }),
  };

  /** Responder por un socket que se cerró en medio no es un fallo del escenario: se anota y sigue. */
  const send = (ws, frame) => {
    try { ws.send(JSON.stringify(frame)); } catch (error) { counts.send_failures++; log?.(`no se pudo responder al relé: ${String(error?.message ?? error)}`); }
  };

  /** Atiende un WebSocket de Playwright (`page.routeWebSocket`). */
  function attach(ws) {
    sockets.add(ws);
    send(ws, { type: "state", state: "online" });
    send(ws, { type: "engine", contract: "1", host_version: "1.0.0" });
    ws.onMessage((raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === "ping") send(ws, { type: "pong", t: msg.t });
      else if (msg.type === "auth") send(ws, { type: "auth", expires_at: new Date(Date.now() + 600_000).toISOString() });
      else if (msg.type === "subscribe") {
        log?.(`subscribe ${JSON.stringify(msg).slice(0, 160)}`);
        send(ws, { type: "events", runtime: "rt-typing-lag", cursor: ++cursor, replay: false, events: [] });
      }
      else if (msg.type === "call") {
        calls++;
        log?.(`call ${msg.command} ${JSON.stringify(msg.args ?? {}).slice(0, 120)}${answers[msg.command] ? "" : " (sin respuesta propia: [])"}`);
        const answer = answers[msg.command];
        send(ws, { type: "result", id: msg.id, value: answer ? answer(msg.args) : [] });
        if (msg.command === "load_session" && (msg.args?.id ?? ACTIVE_TASK) === ACTIVE_TASK) {
          if (chatSocket !== ws) log?.(`el hilo activo se pinta por el relé ${[...sockets].indexOf(ws)} de ${sockets.size}`);
          chatSocket = ws;
          resolveReady();
        }
      }
    });
    ws.onClose?.(() => { sockets.delete(ws); if (chatSocket === ws) chatSocket = null; });
  }

  /** Arranca los tres turnos y el stream: deltas por reloj de tiempo transcurrido; los pasos, con `startTools()`. */
  function streaming() {
    if (running) return;
    running = true;
    emit([chat(ACTIVE_TASK, "started", ""), ...BACKGROUND_TASKS.map((id) => chat(id, "started", ""))]);
    emit([chat(ACTIVE_TASK, "delta", `${STREAM_MARK}\n\n`)]);
    const streams = [{ id: ACTIVE_TASK, rate: deltasPerSecond, parts: pieces(0), sent: 0 }, ...BACKGROUND_TASKS.map((id, i) => ({ id, rate: backgroundDeltasPerSecond, parts: pieces(i + 1), sent: 0 }))];
    const t0 = performance.now();
    let openTool = null;
    const tick = () => {
      if (!running) return;
      const elapsed = performance.now() - t0;
      for (const s of streams) {
        const due = Math.floor((elapsed / 1000) * s.rate);
        // Un frame por delta, como el relé, que reenvía cada evento del motor.
        while (s.sent < due) {
          emit([chat(s.id, "delta", s.parts[s.sent % s.parts.length])]);
          s.sent++;
          if (s.id === ACTIVE_TASK) counts.deltas++;
          else counts.background++;
        }
      }
      const dueTools = toolsFrom === null ? 0 : Math.floor((performance.now() - toolsFrom) / toolEveryMs);
      while (tools < dueTools) {
        tools++;
        const events = [];
        if (openTool) events.push(chat(ACTIVE_TASK, "tool_done", "Read", { id: openTool, target: `src/m${tools}.ts`, ok: true }));
        openTool = `tool-${tools}`;
        events.push(chat(ACTIVE_TASK, "tool", "Read", { id: openTool, target: `src/m${tools + 1}.ts` }));
        emit(events);
        counts.tools++;
      }
      timer = setTimeout(tick, 4);
    };
    tick();
  }

  /**
   * Los pasos (`tool`/`tool_done`) empiezan aparte: cada paso abre un tramo y lo dicho antes se pliega en la actividad
   * del turno, así que la marca solo se ve en el DOM antes del primero.
   */
  function startTools() {
    if (running && toolsFrom === null) toolsFrom = performance.now();
  }

  /** Para el stream; con `notify` (por omisión) cierra los turnos con `done`, sin él solo libera el reloj (limpieza). */
  function stop({ notify = true } = {}) {
    if (!running) return;
    running = false;
    clearTimeout(timer);
    if (notify) emit([ACTIVE_TASK, ...BACKGROUND_TASKS].map((id) => chat(id, "done", "", { ok: true })));
  }

  return { attach, streaming, startTools, stop, ready, counts, state };
}
