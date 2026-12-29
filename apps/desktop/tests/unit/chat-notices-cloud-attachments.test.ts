import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { AttachmentsDeps } from "../../../../packages/features/chat/src/queries/attachments.ts";
import type { HandoverDeps } from "../../../../packages/features/chat/src/queries/handover.ts";
import type { SendDeps } from "../../../../packages/features/chat/src/queries/send.ts";
import type { SendGatesDeps } from "../../../../packages/features/chat/src/queries/send-gates.ts";
import type { SendNowDeps } from "../../../../packages/features/chat/src/queries/send-now.ts";

type Fixture = typeof import("../helpers/chat-notices-cloud-attachments-fixture.ts");

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(HERE, "../..");
const FIXTURE = join(HERE, "../helpers/chat-notices-cloud-attachments-fixture.ts");

const out = await mkdtemp(join(tmpdir(), "danil-chat-notices-cloud-"));
after(() => rm(out, { recursive: true, force: true }));

await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-test"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: {
    outDir: out,
    target: "esnext",
    minify: false,
    lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLHeadElement = dom.window.HTMLHeadElement;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.SVGElement = dom.window.SVGElement;
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.MouseEvent = dom.window.MouseEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
dom.window.Element.prototype.scrollIntoView = () => {};

const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const loadJson = (rel: string) => JSON.parse(readFileSync(join(DESKTOP, rel), "utf8")) as Record<string, unknown>;
f.registrarCatalogo(loadJson("src/locales/es/manifiesto.json") as never, {
  ...loadJson("src/locales/es/common.json"),
  ...loadJson("src/locales/es/chat.json"),
  ...loadJson("src/locales/es/shell.json"),
  ...loadJson("src/locales/es/history.json"),
} as never);
f.registrarCatalogo(loadJson("src/locales/en/manifiesto.json") as never, {
  ...loadJson("src/locales/en/common.json"),
  ...loadJson("src/locales/en/chat.json"),
  ...loadJson("src/locales/en/shell.json"),
  ...loadJson("src/locales/en/history.json"),
} as never);
f.elegirLengua("es");

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

test("chooseEffort ignores chat.effort.unsupported silently and still warns on other set_effort errors", async () => {
  const notices: { session: string; error: unknown }[] = [];
  let rejectWith: unknown = { what: { clave: "chat.effort.unsupported" }, detail: "" };

  f.setMachineRoute(async (command) => {
    if (command === "set_effort") throw rejectWith;
    return null;
  });

  try {
    const handover = f.createHandover({
      activeView: {} as HandoverDeps["activeView"],
      agent: () => "codex",
      avisar: (sesion) => (error) => { notices.push({ session: sesion, error }); },
      borrador: () => ({} as never),
      busy: () => true,
      claveAbierta: () => "t1",
      composer: {
        chooseEffort: () => {},
        effortForTurn: () => "high",
        snapshot: () => ({}),
      } as unknown as HandoverDeps["composer"],
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftMachine: () => null,
      drafts: { configure: () => {}, peek: () => undefined } as unknown as HandoverDeps["drafts"],
      esChatDeAgente: () => false,
      filaDe: () => undefined,
      machines: () => [],
      model: () => "",
      modo: () => "auto",
      notifyProfiles: () => {},
      opcionesDeLaTarea: () => ({ headers: {} }),
      permissions: () => [],
      project: () => "p1",
      reatarVistaPrevia: async () => {},
      responderPermiso: async () => {},
      sessionId: () => "t1",
      setDraftBases: (() => {}) as unknown as HandoverDeps["setDraftBases"],
      setError: (() => {}) as unknown as HandoverDeps["setError"],
      setNaciendo: (() => {}) as unknown as HandoverDeps["setNaciendo"],
      setTraspasoPendiente: (() => {}) as unknown as HandoverDeps["setTraspasoPendiente"],
      threads: {} as HandoverDeps["threads"],
      traspasoPendiente: () => null,
      traspasos: () => ({}),
      vivas: () => ["t1"],
      workspaceActivo: () => "ws1",
    });

    handover.chooseEffort("high");
    await flush();
    assert.equal(notices.length, 0, "chat.effort.unsupported must be ignored silently");

    rejectWith = "chat.effort.unsupported";
    handover.chooseEffort("low");
    await flush();
    assert.equal(notices.length, 0, "bare chat.effort.unsupported key must be ignored silently");

    const realError = { what: { clave: "shell.service.failed" }, detail: "io" };
    rejectWith = realError;
    handover.chooseEffort("medium");
    await flush();
    assert.equal(notices.length, 1, "other set_effort errors must still warn");
    assert.deepEqual(notices[0], { session: "t1", error: realError });
  } finally {
    f.setMachineRoute(null);
  }
});

test("StatusNote omits Copy details button and common.failure.generic drops support copy in es and en", () => {
  assert.equal(f.WORDS.es["common.failure.generic"], "No se pudo completar la acción. Inténtalo de nuevo.");
  assert.equal(f.WORDS.en["common.failure.generic"], "The action could not be completed. Try again.");
  assert.equal("common.failure.detail" in f.WORDS.es, false);
  assert.equal("common.failure.detail" in f.WORDS.en, false);

  const host = document.createElement("div");
  document.body.appendChild(host);
  const status = f.statusOf(new Error("boom with stack trace"));
  const dispose = f.render(() => f.StatusNote({ status, variant: "block" }), host);
  try {
    assert.equal(host.querySelector("[data-status-detail]"), null, "Copy details button must not render");
    assert.equal(host.querySelector('[role="alert"]')?.getAttribute("data-status-class"), "error");
    assert.match(host.textContent ?? "", /No se pudo completar la acción\. Inténtalo de nuevo\./);
    assert.doesNotMatch(host.textContent ?? "", /Copiar detalle|soporte/i);

    f.elegirLengua("en");
    assert.equal(host.querySelector("[data-status-detail]"), null);
    assert.match(host.textContent ?? "", /The action could not be completed\. Try again\./);
    assert.doesNotMatch(host.textContent ?? "", /Copy details|support/i);
  } finally {
    f.elegirLengua("es");
    dispose();
    host.remove();
  }
});

test("send.ts passes moved cloud attachments to taskQueues.enqueue when send_message rejects with history.error.busy", async () => {
  const enqueued: unknown[] = [];
  const movedPath = "/home/vm/.danil/attachments/p1/foto.png";
  const localPath = "/Users/alice/foto.png";

  f.setMachineRoute(async (command) => {
    if (command === "turn_authors") return null;
    if (command === "send_message") throw { what: { clave: "history.error.busy" }, detail: "" };
    return null;
  });

  try {
    const send = f.createSend({
      activeView: {
        workspaceProjectId: () => null,
        sessionId: () => "cmp_cloud~t1",
        clearProvisional: () => {},
        openTask: () => {},
      } as unknown as SendDeps["activeView"],
      adoptarNacida: () => {},
      advanceTurn: () => {},
      agents: () => [],
      apagadas: () => ({}),
      attachmentsFor: async (paths) => paths.map(() => movedPath),
      carryModule: () => null,
      catalogos: () => ({}),
      claveAbierta: () => "cmp_cloud~t1",
      conversationScope: (id, projectId) => ({ workspace: "ws1", generation: 1, project: projectId ?? "p1", session: id, route: { headers: {} } }) as never,
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftBases: () => ({}),
      draftOptions: () => undefined,
      drafts: { peek: () => undefined, handover: () => {}, sentSources: () => {}, acceptSources: () => {} } as unknown as SendDeps["drafts"],
      excludedSourceIds: () => [],
      filaDe: () => ({ id: "cmp_cloud~t1", provider: "claude", machine: "cmp_cloud" } as never),
      finishedTurns: new Map(),
      firmas: {},
      grupos: () => [""],
      hablandoCon: () => null,
      handoff: { observe: () => {} } as unknown as SendDeps["handoff"],
      leerTarea: async () => ({ turns: [] } as never),
      lifecycleRevision: 0,
      loadResult: () => {},
      machines: () => [{ id: "cmp_cloud", local: false, on: true, connection: "online" } as never],
      machineWaits: () => ({}),
      marcarQuieta: () => {},
      marcarViva: () => {},
      modelosEnVivo: {},
      opcionesDeLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      pendingStarts: new Map(),
      pintarNaciendo: () => "prov_1",
      project: () => "p1",
      reconcileActiveTurns: async () => {},
      refetchMachines: async () => {},
      refreshSessions: async () => {},
      retirarNaciendo: () => [],
      sessionId: () => "cmp_cloud~t1",
      setArrancando: (() => {}) as unknown as SendDeps["setArrancando"],
      setError: (() => {}) as unknown as SendDeps["setError"],
      settleTurn: async () => {},
      sourceIds: () => [],
      taskQueues: {
        enqueue: (item: unknown) => { enqueued.push(item); },
        adopt: () => {},
      } as unknown as SendDeps["taskQueues"],
      taskSources: () => [],
      threads: {
        rows: () => ({}),
        appendOptimistic: () => {},
        acknowledgeOptimistic: () => {},
        rejectOptimistic: () => {},
        reviseOptimistic: () => {},
        beginActivity: () => {},
        finishActivity: () => {},
        markMachineWait: () => {},
        markAwake: () => {},
        outboxHas: () => false,
        outboxEnqueue: () => {},
      } as unknown as SendDeps["threads"],
      traspasos: () => ({}),
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 } as unknown as SendDeps["workspaceContext"],
    });

    const ok = await send.enviar({
      text: "revisa esta captura",
      provider: "claude",
      model: null,
      effort: null,
      permission_mode: null,
      attachments: [localPath],
    });

    assert.equal(ok, true, "busy rejection should enqueue and return true");
    assert.equal(enqueued.length, 1);
    assert.deepEqual((enqueued[0] as { attachments: string[] }).attachments, [movedPath]);
  } finally {
    f.setMachineRoute(null);
  }
});

test("handleSendFailure falls back to original attachments when movedAttachments is null", () => {
  const enqueued: unknown[] = [];
  const ok = f.handleSendFailure(
    {
      activeView: { clearProvisional: () => {} } as never,
      agents: () => [],
      conversationScope: () => ({}) as never,
      handoff: { observe: () => {} } as never,
      marcarQuieta: () => {},
      retirarNaciendo: () => [],
      sessionId: () => "t1",
      setArrancando: (() => {}) as never,
      taskQueues: { enqueue: (item: unknown) => { enqueued.push(item); } } as never,
      threads: { rejectOptimistic: () => {}, markMachineWait: () => {}, finishActivity: () => {}, outboxEnqueue: () => {} } as never,
      workspaceContext: { generation: () => 1 } as never,
    },
    {
      error: { what: { clave: "history.error.busy" }, detail: "" },
      carryStopped: Symbol("carry"),
      abierta: "t1",
      provisional: null,
      dormida: null,
      naceDormida: null,
      enviado: false,
      generation: 1,
      proyecto: "p1",
      clave: "t1",
      turnoPropio: { role: "user", text: "hola" },
      entrando: [],
      m: { text: "hola", provider: "claude", model: null, effort: null, permission_mode: null, attachments: ["/local/a.png"] },
      movedAttachments: null,
      clientMessageId: "cm_1",
      respuestas: false,
      deLaCola: undefined,
      destination: undefined,
    },
  );
  assert.equal(ok, true);
  assert.deepEqual((enqueued[0] as { attachments: string[] }).attachments, ["/local/a.png"]);
});

test("send-gates.ts moves attachments before enqueuing on remote tasks even when engineCanDispatch is false", async () => {
  const movedCalls: { paths: string[]; options: unknown }[] = [];
  const queuedCalls: { text: string; attachments: string[] }[] = [];
  let remoteRoute: { headers: { "x-danil-machine": string } } | undefined = { headers: { "x-danil-machine": "cmp_cloud" } };
  let canDispatch = false;
  let draftText = "revisa esto";
  let draftFiles = ["/Users/alice/foto.png"];

  const gates = f.createSendGates({
    importCarry: async () => ({} as never),
    abrirConComando: async () => true,
    agent: () => "claude",
    archivos: () => draftFiles,
    attachmentsFor: async (paths, options) => {
      movedCalls.push({ paths, options });
      return paths.map((p) => `/home/vm/.danil/attachments/${p.split("/").pop()}`);
    },
    borrador: () => ({ input: draftText, task_mentions: [], recipients: [] } as never),
    busy: () => true,
    claveAbierta: () => "cmp_cloud~t1",
    cola: () => [],
    configDeLaSesion: () => ({ provider: "claude", model: null, effort: null, permissionMode: null }),
    deLaTarea: () => remoteRoute,
    drafts: {} as never,
    effortDelTurno: () => null,
    ejecutarComando: async () => null,
    encolar: () => {},
    encolarYSoltar: (text, attachments) => { queuedCalls.push({ text, attachments }); },
    engineCanDispatch: () => canDispatch,
    enviar: async () => true,
    filaDe: () => undefined,
    gateSeq: 0,
    input: () => draftText,
    leerTarea: async () => ({ turns: [] } as never),
    machineName: (id) => id,
    machines: () => [],
    model: () => "",
    modo: () => "auto",
    msgs: () => [],
    nuevaSesion: () => {},
    opcionesDeLaTarea: () => ({ headers: {} }),
    pendientesDe: async () => null,
    preguntarAlMargen: async () => {},
    project: () => "p1",
    projectList: () => [],
    queueBusy: () => true,
    runOn: () => null,
    sessionId: () => "cmp_cloud~t1",
    setArchivos: (files) => { draftFiles = files; },
    setAviso: (() => {}) as never,
    setError: (() => {}) as never,
    setInput: (value) => { draftText = value; },
    setPermissions: (() => {}) as never,
    setRunOn: () => {},
    sideCommand: () => null,
    soltarPreguntas: () => {},
    threads: {} as never,
    vivas: () => [],
    workspaceActivo: () => "ws1",
    workspaceContext: { generation: () => 1 } as never,
  } as SendGatesDeps);

  // Remota + engineCanDispatch=false + adjuntos -> DEBE mover adjuntos antes de encolar.
  assert.equal(await gates.mandar(["/Users/alice/foto.png"]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(movedCalls[0].options, { headers: { "x-danil-machine": "cmp_cloud" } });
  assert.deepEqual(queuedCalls[0].attachments, ["/home/vm/.danil/attachments/foto.png"]);

  // Sin adjuntos en remota -> NO llama attachmentsFor.
  draftText = "solo texto";
  assert.equal(await gates.mandar([]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(queuedCalls[1].attachments, []);

  // Local + engineCanDispatch=false + adjuntos -> no mueve, encola tal cual.
  remoteRoute = undefined;
  canDispatch = false;
  draftText = "local sin dispatch";
  draftFiles = ["/Users/alice/local.png"];
  assert.equal(await gates.mandar(["/Users/alice/local.png"]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(queuedCalls[2].attachments, ["/Users/alice/local.png"]);

  // Local + engineCanDispatch=true + adjuntos -> mueve antes de encolar.
  canDispatch = true;
  draftText = "local con dispatch";
  draftFiles = ["/Users/alice/local2.png"];
  assert.equal(await gates.mandar(["/Users/alice/local2.png"]), true);
  assert.equal(movedCalls.length, 2);
  assert.deepEqual(queuedCalls[3].attachments, ["/home/vm/.danil/attachments/local2.png"]);
});

test("pegarImagen routes to targetSession when provided (split inline view) and defaults to sessionId()", async () => {
  const calls: { command: string; machine?: string }[] = [];
  const pegadasEn = new Map<string, string>();
  const routes: Record<string, { headers: { "x-danil-machine": string } } | undefined> = {
    local_main: undefined,
    "cmp_cloud~sub1": { headers: { "x-danil-machine": "cmp_cloud" } },
  };

  f.setMachineRoute(async (command, _args, options) => {
    const machine = (options as { headers?: Record<string, string> } | undefined)?.headers?.["x-danil-machine"];
    calls.push({ command, machine });
    return machine ? `/home/vm/.danil/paste-${calls.length}.png` : `/Users/alice/paste-${calls.length}.png`;
  });

  try {
    const att = f.createAttachments({
      abrirSesion: async () => {},
      activeView: {} as never,
      adjuntosEn: pegadasEn,
      asleep: () => false,
      composer: {} as never,
      confirmContext: () => {},
      deLaTarea: (id) => (id ? routes[id] : undefined),
      documentosEn: () => true,
      draftOptions: () => undefined,
      drafts: {} as never,
      enCache: () => false,
      enMaquina: () => undefined,
      finishedTurns: new Map(),
      grupos: () => [],
      guardarCache: { save: () => {}, flush: () => {}, cancel: () => {} },
      handoff: {} as never,
      lifecycleRevision: 0,
      machineName: (id) => id,
      machines: () => [],
      pegadasEn,
      projectCatalog: {} as never,
      reconcileActiveTurns: async () => {},
      refetchMachines: async () => {},
      refreshSessions: async () => {},
      sesiones: () => ({}),
      sessionId: () => "local_main",
      sessionLists: {} as never,
      setAlta: (() => {}) as never,
      setAviso: (() => {}) as never,
      setBloqueo: (() => {}) as never,
      setCuentasTocadas: (() => {}) as never,
      setDesdeDeTurno: (() => {}) as never,
      setDraftBases: (() => {}) as never,
      setEnCache: (() => {}) as never,
      setError: (() => {}) as never,
      setFolder: (() => {}) as never,
      setMaterialError: (() => {}) as never,
      setProjectReadError: (() => {}) as never,
      setSesiones: (() => {}) as never,
      setSettlingTurns: (() => {}) as never,
      setSources: (() => {}) as never,
      setStartupReadError: (() => {}) as never,
      setTaskSourcesError: (() => {}) as never,
      setVentana: (() => {}) as never,
      setVivas: (() => {}) as never,
      shellCache: null,
      soltarCola: () => {},
      taskQueues: {} as never,
      threads: {} as never,
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 } as never,
    } as AttachmentsDeps);

    const cloudPath = await att.pegarImagen("image/png", "AAAA", "cap.png", "cmp_cloud~sub1");
    assert.equal(cloudPath, "/home/vm/.danil/paste-1.png");
    assert.deepEqual(calls[0], { command: "guardar_adjunto", machine: "cmp_cloud" });
    assert.equal(pegadasEn.get(cloudPath), "cmp_cloud");

    const localPath = await att.pegarImagen("image/png", "BBBB", "local.png");
    assert.equal(localPath, "/Users/alice/paste-2.png");
    assert.deepEqual(calls[1], { command: "guardar_adjunto", machine: undefined });
    assert.equal(pegadasEn.has(localPath), false);
  } finally {
    f.setMachineRoute(null);
  }
});

test("elegirModo silencia chat.mode.unsupported y chat.mode.not_running pero avisa en fallos reales", async () => {
  const notices: { session: string; error: unknown }[] = [];
  const applied: unknown[] = [];
  const approved: unknown[] = [];
  let rejectWith: unknown = { what: { clave: "chat.mode.unsupported" }, detail: "" };

  f.setMachineRoute(async (command) => {
    if (command === "set_permission_mode") throw rejectWith;
    if (command === "load_session") return { permission_mode: "auto" };
    return null;
  });

  try {
    const handover = f.createHandover({
      activeView: {} as HandoverDeps["activeView"],
      agent: () => "codex",
      avisar: (sesion) => (error) => { notices.push({ session: sesion, error }); },
      borrador: () => ({} as never),
      busy: () => true,
      claveAbierta: () => "t1",
      composer: {
        chooseMode: () => {},
        taskMode: (state: unknown) => { applied.push(state); },
        effortForTurn: () => null,
        snapshot: () => ({}),
      } as unknown as HandoverDeps["composer"],
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftMachine: () => null,
      drafts: { configure: () => {}, peek: () => undefined } as unknown as HandoverDeps["drafts"],
      esChatDeAgente: () => false,
      filaDe: () => undefined,
      machines: () => [],
      model: () => "",
      modo: () => "manual",
      notifyProfiles: () => {},
      opcionesDeLaTarea: () => ({ headers: {} }),
      permissions: () => [{ session: "t1", requestId: "p1", tool: "Bash", target: "ls", llegada: 1 }],
      project: () => "p1",
      reatarVistaPrevia: async () => {},
      responderPermiso: async (p) => { approved.push(p); },
      sessionId: () => "t1",
      setDraftBases: (() => {}) as unknown as HandoverDeps["setDraftBases"],
      setError: (() => {}) as unknown as HandoverDeps["setError"],
      setNaciendo: (() => {}) as unknown as HandoverDeps["setNaciendo"],
      setTraspasoPendiente: (() => {}) as unknown as HandoverDeps["setTraspasoPendiente"],
      threads: {} as HandoverDeps["threads"],
      traspasoPendiente: () => null,
      traspasos: () => ({}),
      vivas: () => ["t1"],
      workspaceActivo: () => "ws1",
    });

    handover.elegirModo("auto");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.unsupported debe ignorarse en silencio");
    assert.equal(approved.length, 0, "sin cambio en caliente no debe autoaprobar permisos pendientes");
    assert.equal(applied.length, 1, "el modo guardado se sigue releyendo");

    rejectWith = "chat.mode.not_running";
    handover.elegirModo("ediciones");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.not_running debe ignorarse en silencio");

    const unconfirmed = { what: { clave: "chat.mode.unconfirmed" }, detail: "" };
    rejectWith = unconfirmed;
    handover.elegirModo("auto");
    await flush();
    assert.equal(notices.length, 1, "chat.mode.unconfirmed debe avisarse");
    assert.deepEqual(notices[0], { session: "t1", error: unconfirmed });

    const restartRequired = { what: "no", detail: "handler_policy_requires_restart" };
    rejectWith = restartRequired;
    handover.elegirModo("manual");
    await flush();
    assert.equal(notices.length, 2, "handler_policy_requires_restart debe avisarse");
    assert.deepEqual(notices[1], { session: "t1", error: restartRequired });
  } finally {
    f.setMachineRoute(null);
  }
});

test("SelectorDeModelo muestra pista discreta en el popover cuando appliesNextTurn está activo", async () => {
  assert.equal(f.supportsLiveTurnSettings("claude"), true);
  assert.equal(f.supportsLiveTurnSettings("codex"), false);
  assert.equal(f.supportsLiveTurnSettings("grok"), false);
  assert.equal(f.supportsLiveTurnSettings("antigravity"), false);
  assert.equal(f.supportsLiveTurnSettings("zcode"), false);
  assert.equal(f.supportsLiveTurnSettings("opencode"), false);
  assert.equal(f.supportsLiveTurnSettings("free-router-opencode"), false);

  const [appliesNextTurn, setAppliesNextTurn] = f.createSignal(true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = f.render(() => f.SelectorDeModelo({
    createFreeRouterConsent: () => ({ dialogo: () => null, cargar: async () => {}, guardando: () => false, preguntar: async () => {} }) as never,
    models: [{
      key: "codex/gpt-5",
      agent: "codex",
      surface: "codex",
      proveedor: { id: "codex", label: "Codex", logo: "codex" },
      model: { id: "gpt-5", label: "GPT-5", note: null, efforts: ["low", "high"], default_effort: "high", gratis: null },
      usable: true,
    } as never],
    superficie: "codex",
    model: "gpt-5",
    onChange: () => {},
    efforts: ["low", "high"],
    effort: "high",
    onEffort: () => {},
    modo: "auto",
    modos: [{ id: "auto", label: { clave: "chat.mode.listbox" }, falta: null, por_omision: true }],
    onModo: () => {},
    get appliesNextTurn() { return appliesNextTurn(); },
  }), host);

  try {
    const trigger = host.querySelector("button") as HTMLButtonElement | null;
    assert.ok(trigger, "trigger del selector");
    trigger.click();
    await flush();

    const hintEs = document.querySelector("[data-next-turn-hint]");
    assert.equal(hintEs?.textContent?.trim(), "Aplica en el siguiente turno");

    f.elegirLengua("en");
    await flush();
    assert.equal(document.querySelector("[data-next-turn-hint]")?.textContent?.trim(), "Applies on the next turn");

    setAppliesNextTurn(false);
    await flush();
    assert.equal(document.querySelector("[data-next-turn-hint]"), null, "sin appliesNextTurn no muestra la pista");
  } finally {
    f.elegirLengua("es");
    dispose();
    host.remove();
  }
});

test("createSendNow.mandarAhora omite inject_message en agentes Steer::Cola y conserva sinSteer para Steer::Extension", async () => {
  const injectCalls: unknown[] = [];
  const appended: unknown[] = [];
  let currentProvider = "antigravity";
  let surfaces: { provider: string; capabilities?: { steer?: "native" | "queue" } }[] = [];
  let rejectInject: unknown = null;
  const [sinSteer, setSinSteer] = f.createSignal<string[]>([]);
  const [injecting, setInjecting] = f.createSignal<{ session: string; id: string }[]>([]);

  f.setMachineRoute(async (command, args) => {
    if (command === "inject_message") {
      injectCalls.push({ provider: currentProvider, args });
      if (rejectInject) throw rejectInject;
      return null;
    }
    return null;
  });

  try {
    const sendNow = f.createSendNow({
      agent: () => currentProvider,
      attachmentsFor: async (paths) => paths,
      cola: () => [{ id: "q1", text: "ajusta esto", provider: currentProvider, model: null, effort: null, permission_mode: null, attachments: [] }],
      conversationScope: (id) => ({ workspace: "ws1", generation: 1, project: "p1", session: id, route: undefined }) as never,
      deLaTarea: () => undefined,
      drafts: {} as never,
      effortDelTurno: () => null,
      enFondo: () => [],
      engineCanDispatch: () => true,
      enviar: async () => true,
      filaDe: () => ({ id: "t1", provider: currentProvider } as never),
      handoff: {} as never,
      handoffAt: () => null,
      hilos: () => ({}),
      injecting,
      mandar: async () => true,
      model: () => "",
      modo: () => "auto",
      msgs: () => [],
      project: () => "p1",
      queueBusy: () => true,
      resumeQueue: async () => {},
      sessionId: () => "t1",
      setDesdeDeTurno: (() => {}) as never,
      setError: (() => {}) as never,
      setInjecting,
      setSinSteer,
      sinSteer,
      superficies: () => surfaces,
      taskQueues: { remove: () => {}, enqueue: () => {}, edit: () => {}, prioritize: () => {}, owner: () => "t1", persist: async () => {} } as never,
      threads: {
        appendLive: (_s: string, items: unknown[]) => { appended.push(...items); },
        continueActivity: () => {},
        outboxRepeat: () => false,
      } as never,
      workspaceActivo: () => "ws1",
    } as SendNowDeps);

    // Steer::Cola conocidos (`antigravity` y `zcode`): jamás llaman inject_message ni avisan.
    currentProvider = "antigravity";
    await sendNow.mandarAhora("q1");
    currentProvider = "zcode";
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 0, "antigravity y zcode no deben llamar inject_message");
    assert.equal(appended.length, 0, "no debe aparecer steer_refused para Steer::Cola");

    // Superficie con capabilities.steer === "queue" también bloquea de raíz.
    currentProvider = "custom-acp";
    surfaces = [{ provider: "custom-acp", capabilities: { steer: "queue" } }];
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 0);

    // Codex y Grok sí soportan steer según agents/table.rs.
    surfaces = [];
    currentProvider = "codex";
    await sendNow.mandarAhora("q1");
    currentProvider = "grok";
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 2);

    // Steer::Extension (`opencode`): intenta inyectar; si el servidor rechaza con
    // chat.steer.unsupported, el respaldo dinámico `sinSteer` bloquea reintentos.
    currentProvider = "opencode";
    rejectInject = { what: { clave: "chat.steer.unsupported" }, detail: "" };
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 3);
    assert.deepEqual(sinSteer(), ["opencode"]);
    assert.equal(appended.some((m) => (m as { meta?: string }).meta === "steer_refused"), true);

    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 3, "tras registrarse en sinSteer no vuelve a llamar inject_message");
  } finally {
    f.setMachineRoute(null);
  }
});
