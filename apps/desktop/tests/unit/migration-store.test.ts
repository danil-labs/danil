import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import {
  createMigrationStore,
  formatProgressPercent,
  groupReconnectItems,
  isUnsupportedMigrationError,
  migrationFingerprint,
  normalizeMigrationPayload,
  type EngineIdentityMigrationStatus,
  type MigrationInvoke,
} from "../../../../packages/features/migration/src/index.ts";

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

function makeStatus(overrides: Partial<EngineIdentityMigrationStatus> = {}): EngineIdentityMigrationStatus {
  return {
    state: "Completed",
    source_id: "ai.danil.legacy",
    target_id: "ai.danil.desktop",
    source_root: "/Users/test/Library/Application Support/ai.danil.legacy",
    target_root: "/Users/test/Library/Application Support/ai.danil.desktop",
    machine_id: "m_new_01",
    progress: {
      units_moved: 0,
      paths_rewritten: 0,
      worktrees_repaired: 0,
      worktrees_total: 0,
      claude_folders_renamed: 0,
    },
    reauth_required: [],
    tasks_ready: [],
    unmigrated_sources: [],
    worktrees: [],
    problems: [],
    error_code: null,
    error_message: null,
    requires_confirmation: true,
    ...overrides,
  };
}

function makeStartup(identity_migration?: EngineIdentityMigrationStatus | null) {
  const base: Record<string, unknown> = {
    workspaces: [{ id: "w1", name: "Principal", context_root: null }],
    active: "w1",
    migrations: [],
  };
  if (identity_migration !== undefined) {
    base.identity_migration = identity_migration;
  }
  return base;
}

test("estado inicial detectando pasa a nada-que-migrar cuando workspaces_startup trae identity_migration null o ausente", async () => {
  for (const response of [makeStartup(null), makeStartup(undefined)]) {
    let resolveInvoke!: (value: unknown) => void;
    const calls: string[] = [];
    const invoke: MigrationInvoke = (command) => {
      calls.push(command);
      return new Promise((resolve) => {
        resolveInvoke = resolve;
      });
    };

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      assert.deepEqual(store.state(), { estado: "detectando" });
      assert.equal(store.blocksStartup(), true);

      resolveInvoke(response);
      await tick();

      assert.deepEqual(calls, ["workspaces_startup"]);
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }
});

test("deshabilitado (web) no invoca al motor y deja pasar en nada-que-migrar", async () => {
  const calls: string[] = [];
  const invoke: MigrationInvoke = async (command) => {
    calls.push(command);
    return makeStartup(makeStatus({ state: "Incomplete" }));
  };

  const { store, dispose } = createRoot((dispose) => {
    const [enabled] = createSignal(false);
    return {
      store: createMigrationStore({ invoke, enabled, pollMs: 0 }),
      dispose,
    };
  });

  try {
    await tick();
    assert.deepEqual(calls, []);
    assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
    assert.equal(store.blocksStartup(), false);
  } finally {
    dispose();
  }
});

test("motor anterior sin comando degrada a nada-que-migrar con las formas reales del proxy Tauri", async () => {
  const proxyErrors: unknown[] = [
    { what: { clave: "shell.service.command" }, detail: "command" },
    { detail: { code: "command" } },
    { code: "unknown_command", message: "unknown command workspaces_startup" },
  ];

  for (const proxyError of proxyErrors) {
    assert.equal(isUnsupportedMigrationError(proxyError), true);
    const invoke: MigrationInvoke = async () => {
      throw proxyError;
    };

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      await tick();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }
});

test("workspaces_startup real recorre detectando -> Incomplete (migrando con progreso) -> Completed con reauth_required -> confirmar", async () => {
  const responses: unknown[] = [
    makeStartup(
      makeStatus({
        state: "Incomplete",
        progress: {
          units_moved: 3,
          paths_rewritten: 12,
          worktrees_repaired: 2,
          worktrees_total: 4,
          claude_folders_renamed: 1,
        },
      }),
    ),
    makeStartup(
      makeStatus({
        state: "Completed",
        reauth_required: ["Cuenta de Danil", "Claude Code", "MCP Stripe"],
        requires_confirmation: true,
      }),
    ),
  ];
  let index = 0;
  const calls: string[] = [];
  const invoke: MigrationInvoke = async (command) => {
    calls.push(command);
    return responses[Math.min(index++, responses.length - 1)];
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 15 }),
    dispose,
  }));

  try {
    await tick(10);
    assert.deepEqual(store.state(), {
      estado: "migrando",
      avance: { paso: undefined, completados: 2, total: 4, porcentaje: undefined },
    });
    assert.equal(store.blocksStartup(), true);

    await tick(35);
    assert.deepEqual(calls, ["workspaces_startup", "workspaces_startup"]);
    assert.deepEqual(store.state(), {
      estado: "requiere-reautenticar",
      reconectar: [
        { id: "Cuenta de Danil", label: "Cuenta de Danil" },
        { id: "Claude Code", label: "Claude Code" },
        { id: "MCP Stripe", label: "MCP Stripe" },
      ],
    });
    assert.equal(store.blocksStartup(), true);

    store.acknowledge();
    assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
    assert.equal(store.blocksStartup(), false);
  } finally {
    dispose();
  }
});

test("Completed respeta requires_confirmation: true bloquea en listo hasta confirmar, false deja pasar", async () => {
  {
    const invoke: MigrationInvoke = async () =>
      makeStartup(makeStatus({ state: "Completed", reauth_required: [], requires_confirmation: true }));

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      await tick();
      assert.deepEqual(store.state(), { estado: "listo" });
      assert.equal(store.blocksStartup(), true);

      store.acknowledge();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }

  {
    const invoke: MigrationInvoke = async () =>
      makeStartup(makeStatus({ state: "Completed", reauth_required: [], requires_confirmation: false }));

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      await tick();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }
});

test("Failed expone error_message y error_code, permite Reintentar vía workspaces_startup y se recupera a listo", async () => {
  const calls: string[] = [];
  const invoke: MigrationInvoke = async (command) => {
    calls.push(command);
    if (calls.length === 1) {
      return makeStartup(
        makeStatus({
          state: "Failed",
          error_code: "EXDEV",
          error_message: "volúmenes distintos",
        }),
      );
    }
    return makeStartup(makeStatus({ state: "Completed", requires_confirmation: true }));
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 0 }),
    dispose,
  }));

  try {
    await tick();
    assert.deepEqual(store.state(), { estado: "fallido", causa: "volúmenes distintos (EXDEV)" });
    assert.equal(store.blocksStartup(), true);

    store.retry();
    await tick();
    assert.deepEqual(calls, ["workspaces_startup", "workspaces_startup"]);
    assert.deepEqual(store.state(), { estado: "listo" });
    assert.equal(store.retrying(), false);
  } finally {
    dispose();
  }
});

test("Blocked y excepciones del motor degradan a fallido y permiten Continuar sin migrar", async () => {
  {
    const invoke: MigrationInvoke = async () =>
      makeStartup(
        makeStatus({
          state: "Blocked",
          error_code: "source_locked",
          error_message: "otra instancia mantiene abierto el directorio origen",
        }),
      );

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      await tick();
      assert.deepEqual(store.state(), {
        estado: "fallido",
        causa: "otra instancia mantiene abierto el directorio origen (source_locked)",
      });
      assert.equal(store.blocksStartup(), true);

      store.continueWithoutMigrating();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }

  {
    const invoke: MigrationInvoke = async () => {
      throw new Error("permiso denegado en carpeta destino");
    };

    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke, pollMs: 0 }),
      dispose,
    }));

    try {
      await tick();
      assert.deepEqual(store.state(), {
        estado: "fallido",
        causa: "permiso denegado en carpeta destino",
      });
      assert.equal(store.blocksStartup(), true);

      store.continueWithoutMigrating();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
    } finally {
      dispose();
    }
  }
});

test("timeout por RPC degrada limpio a fallido y habilita Reintentar y Continuar sin migrar", async () => {
  let attempt = 0;
  const invoke: MigrationInvoke = () => {
    attempt += 1;
    if (attempt === 1) return new Promise(() => {});
    return Promise.resolve(makeStartup(makeStatus({ state: "Completed", requires_confirmation: true })));
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 0, timeoutMs: 25 }),
    dispose,
  }));

  try {
    await tick(55);
    assert.deepEqual(store.state(), { estado: "fallido", causa: "migration_timeout" });
    assert.equal(store.blocksStartup(), true);

    store.retry();
    await tick(20);
    assert.deepEqual(store.state(), { estado: "listo" });
  } finally {
    dispose();
  }
});

test("presupuesto máximo de sondeo degrada limpio a fallido y retry lo reinicia", async () => {
  let attempts = 0;
  const invoke: MigrationInvoke = async () => {
    attempts += 1;
    if (attempts > 3) {
      return makeStartup(makeStatus({ state: "Completed", requires_confirmation: true }));
    }
    return makeStartup(
      makeStatus({
        state: "Incomplete",
        progress: {
          units_moved: 1,
          paths_rewritten: 4,
          worktrees_repaired: 1,
          worktrees_total: 4,
          claude_folders_renamed: 0,
        },
      }),
    );
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 10, maxPolls: 2 }),
    dispose,
  }));

  try {
    await tick(80);
    assert.deepEqual(store.state(), { estado: "fallido", causa: "migration_poll_budget_exceeded" });
    assert.equal(store.blocksStartup(), true);

    store.retry();
    await tick(25);
    assert.equal(attempts, 4);
    assert.deepEqual(store.state(), { estado: "listo" });
  } finally {
    dispose();
  }
});

test("reentrancia y token de vuelo: retry concurrente se ignora y respuestas viejas no pisan el vuelo activo", async () => {
  const calls: string[] = [];
  const resolvers: Array<(value: unknown) => void> = [];

  const invoke: MigrationInvoke = (command) => {
    calls.push(command);
    return new Promise((resolve) => {
      resolvers.push(resolve);
    });
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 0, timeoutMs: 0 }),
    dispose,
  }));

  try {
    await tick(10);
    assert.deepEqual(calls, ["workspaces_startup"]);
    assert.equal(resolvers.length, 1);

    // Dos llamadas consecutivas a retry() solo despachan un RPC adicional.
    store.retry();
    store.retry();
    await tick(10);
    assert.deepEqual(calls, ["workspaces_startup", "workspaces_startup"]);
    assert.equal(resolvers.length, 2);
    assert.equal(store.retrying(), true);

    // Respuesta tardía del primer vuelo queda descartada y no apaga `retrying`.
    resolvers[0](
      makeStartup(makeStatus({ state: "Failed", error_code: "stale", error_message: "respuesta_vieja" })),
    );
    await tick(10);
    assert.equal(store.retrying(), true);
    assert.notDeepEqual(store.state(), { estado: "fallido", causa: "respuesta_vieja (stale)" });

    // Al resolver el retry vigente, el estado adopta el resultado del vuelo activo.
    resolvers[1](makeStartup(makeStatus({ state: "Completed", requires_confirmation: true })));
    await tick(10);
    assert.equal(store.retrying(), false);
    assert.deepEqual(store.state(), { estado: "listo" });
  } finally {
    dispose();
  }
});

test("normalización del modelo cubre variantes snake_case/PascalCase de IdentityMigrationStatus y utilidades", () => {
  assert.deepEqual(normalizeMigrationPayload(null), { estado: "nada-que-migrar" });
  assert.deepEqual(normalizeMigrationPayload(makeStartup(null)), { estado: "nada-que-migrar" });
  assert.deepEqual(normalizeMigrationPayload(makeStartup(undefined)), { estado: "nada-que-migrar" });
  assert.deepEqual(
    normalizeMigrationPayload(
      makeStartup(
        makeStatus({
          state: "incomplete",
          progress: {
            units_moved: 2,
            paths_rewritten: 5,
            worktrees_repaired: 3,
            worktrees_total: 4,
            claude_folders_renamed: 1,
          },
        }),
      ),
    ),
    {
      estado: "migrando",
      avance: { paso: undefined, completados: 3, total: 4, porcentaje: undefined },
    },
  );
  assert.deepEqual(
    normalizeMigrationPayload(
      makeStartup(makeStatus({ state: "incomplete", error_code: "partial_copy", error_message: null })),
    ),
    { estado: "fallido", causa: "partial_copy" },
  );
  assert.deepEqual(
    normalizeMigrationPayload(
      makeStartup(makeStatus({ state: "blocked", error_code: null, error_message: null, problems: ["disco lleno"] })),
    ),
    { estado: "fallido", causa: "disco lleno" },
  );
  assert.deepEqual(
    normalizeMigrationPayload(
      makeStartup(makeStatus({ state: "completed", reauth_required: ["GitHub"], requires_confirmation: false })),
    ),
    {
      estado: "requiere-reautenticar",
      reconectar: [{ id: "GitHub", label: "GitHub" }],
    },
  );
  assert.deepEqual(
    normalizeMigrationPayload(makeStartup(makeStatus({ state: "failed", error_code: "io_err", error_message: null }))),
    { estado: "fallido", causa: "io_err" },
  );
  assert.equal(formatProgressPercent({ completados: 3, total: 4 }), 75);
  assert.equal(formatProgressPercent({ porcentaje: 40 }), 40);
  assert.equal(formatProgressPercent({ paso: "Moviendo" }), null);
  assert.equal(isUnsupportedMigrationError({ code: "unknown_command" }), true);
  assert.equal(isUnsupportedMigrationError(new Error("permission denied")), false);
});

test("una mudanza terminada y confirmada no vuelve a abrir la compuerta en el siguiente arranque", async () => {
  const remembered = new Set<string>();
  const seen = { has: (f: string) => remembered.has(f), add: (f: string) => void remembered.add(f) };
  const done = makeStartup(makeStatus({ state: "Completed", reauth_required: ["ws1: cuenta claude/a"] }));
  const invoke: MigrationInvoke = async () => done;

  const first = createRoot((dispose) => ({ store: createMigrationStore({ invoke, pollMs: 0, seen }), dispose }));
  try {
    await tick(10);
    assert.equal(first.store.state().estado, "requiere-reautenticar");
    first.store.acknowledge();
    assert.equal(remembered.size, 1);
  } finally {
    first.dispose();
  }

  // Siguiente arranque: el motor reporta la misma mudanza.
  const second = createRoot((dispose) => ({ store: createMigrationStore({ invoke, pollMs: 0, seen }), dispose }));
  try {
    await tick(10);
    assert.deepEqual(second.store.state(), { estado: "nada-que-migrar" });
    assert.equal(second.store.blocksStartup(), false);
  } finally {
    second.dispose();
  }

  // Otra mudanza (otro destino) sí se muestra; una incompleta, siempre.
  for (const status of [
    makeStatus({ state: "Completed", target_root: "/otra/raiz", reauth_required: ["x"] }),
    makeStatus({ state: "Incomplete", progress: { units_moved: 1, paths_rewritten: 0, worktrees_repaired: 0, worktrees_total: 0, claude_folders_renamed: 0 } }),
  ]) {
    const other = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: async () => makeStartup(status), pollMs: 0, seen }),
      dispose,
    }));
    try {
      await tick(10);
      assert.equal(other.store.blocksStartup(), true, JSON.stringify(status));
    } finally {
      other.dispose();
    }
  }
});

test("groupReconnectItems deduplica y limpia todas las entradas crudas reales del motor sin exponer IDs ni archivos internos", () => {
  const rawFromEngine = [
    "2h92e8fz: cuenta antigravity/c028072r",
    "3ba870a9: conexiones (providers)",
    "4pbfdw8w: conexiones (boveda.json)",
    "4pbfdw8w: conexiones (boveda.lock)",
    "4pbfdw8w: conexiones (providers)",
    "4pbfdw8w: cuenta antigravity/1h6ygj10",
    "4pbfdw8w: cuenta antigravity/active.json",
    "4pbfdw8w: cuenta antigravity/zhmpyap3",
    "4pbfdw8w: cuenta claude/5etefqeq",
    "4pbfdw8w: cuenta claude/active.json",
    "4pbfdw8w: cuenta claude/home",
    "4pbfdw8w: cuenta codex/login",
    "4pbfdw8w: cuenta opencode/active.json",
    "87dtp15v: conexiones (boveda.json)",
    "87dtp15v: conexiones (boveda.lock)",
    "87dtp15v: conexiones (integrations)",
    "87dtp15v: conexiones (providers)",
    "87dtp15v: cuenta claude/2vnx6006",
    "rb95z099: cuenta codex/login",
    "rb95z099: cuenta opencode/7cex55qv",
    "rb95z099: cuenta opencode/active.json",
    "seldon-authority.json: conexiones y credenciales de la raíz",
    "w9gedb7f: conexiones (boveda.json)",
    "w9gedb7f: conexiones (boveda.lock)",
    "w9gedb7f: conexiones (integrations)",
    "w9gedb7f: conexiones (providers)",
    "w9gedb7f: cuenta claude/active.json",
    "w9gedb7f: cuenta claude/home",
    "w9gedb7f: cuenta claude/login",
    "w9gedb7f: cuenta claude/y6nqfygj",
    "w9gedb7f: cuenta codex/2rzx8gbh",
    "w9gedb7f: cuenta codex/active.json",
    "wtzyd3vy: cuenta claude/fgtezkp3",
    "wtzyd3vy: cuenta claude/mjpzt76h",
    "wtzyd3vy: cuenta claude/rgjg9bef",
    "xsqaxhb4: cuenta claude/qfpk8mab",
  ].map((label) => ({ id: label, label }));

  const grouped = groupReconnectItems(rawFromEngine);
  assert.deepEqual(grouped, [
    { id: "danil", kind: "danil", label: "Danil" },
    { id: "ai:claude", kind: "ai", provider: "claude", label: "Claude" },
    { id: "ai:codex", kind: "ai", provider: "codex", label: "ChatGPT/Codex" },
    { id: "ai:antigravity", kind: "ai", provider: "antigravity", label: "Antigravity" },
    { id: "ai:opencode", kind: "ai", provider: "opencode", label: "OpenCode" },
    { id: "connections", kind: "connections", label: "connections" },
  ]);

  // Ningún elemento agrupado expone IDs internos de workspace ni archivos del disco.
  for (const item of grouped) {
    assert.doesNotMatch(item.label, /boveda|active\.json|\.lock|seldon|4pbfdw8w|2h92e8fz|c028072r/i);
  }
});

test("groupReconnectItems ignora ruido de metadatos cuando hay otra entrada pero conserva la categoría si es la única", () => {
  assert.deepEqual(
    groupReconnectItems([{ id: "1", label: "4pbfdw8w: cuenta opencode/active.json" }]),
    [{ id: "ai:opencode", kind: "ai", provider: "opencode", label: "OpenCode" }],
  );

  assert.deepEqual(
    groupReconnectItems([{ id: "1", label: "4pbfdw8w: conexiones (boveda.lock)" }]),
    [{ id: "connections", kind: "connections", label: "connections" }],
  );

  assert.deepEqual(
    groupReconnectItems([
      { id: "1", label: "4pbfdw8w: cuenta claude/5etefqeq" },
      { id: "2", label: "4pbfdw8w: boveda.lock" },
      { id: "3", label: "4pbfdw8w: active.json" },
    ]),
    [{ id: "ai:claude", kind: "ai", provider: "claude", label: "Claude" }],
  );
});

test("groupReconnectItems acepta etiquetas limpias y sanea elementos futuros desconocidos", () => {
  const grouped = groupReconnectItems([
    { id: "1", label: "MCP Stripe" },
    { id: "2", label: "GitHub" },
    { id: "3", label: "Claude Code" },
    { id: "4", label: "Cuenta de Danil" },
    { id: "5", label: "9x8y7z6w: cuenta cursor/a1b2c3d4" },
    { id: "6", label: "9x8y7z6w: Linear Workspace/7f8e9d0c" },
  ]);

  assert.deepEqual(grouped, [
    { id: "danil", kind: "danil", label: "Danil" },
    { id: "ai:claude", kind: "ai", provider: "claude", label: "Claude" },
    { id: "ai:cursor", kind: "ai", label: "Cursor" },
    { id: "github", kind: "github", label: "GitHub" },
    { id: "mcp:mcp stripe", kind: "mcp", label: "MCP Stripe" },
    { id: "other:linear workspace", kind: "other", label: "Linear Workspace" },
  ]);
});

test("groupReconnectItems procesa entradas patológicas en tiempo lineal sin ReDoS y limpia paréntesis internos", () => {
  const pathological = [
    "(".repeat(2000),
    " ".repeat(2000),
    `ws1:${" ".repeat(2000)}Servicio (boveda.lock) (active.JSON) (prod)`,
    `${"(".repeat(2000)}nested.json)`,
    `${"(".repeat(2000)}normal)`,
    "mcp: Stripe (boveda.lock)",
  ].map((label, idx) => ({ id: String(idx), label }));

  const startedAt = performance.now();
  const grouped = groupReconnectItems(pathological);
  const elapsedMs = performance.now() - startedAt;

  assert.ok(elapsedMs < 100, `groupReconnectItems tardó ${elapsedMs.toFixed(1)}ms en entradas patológicas`);
  assert.ok(grouped.some((item) => item.kind === "other" && item.label === "Servicio (prod)"));
  assert.ok(grouped.some((item) => item.kind === "mcp" && item.label === "mcp: Stripe"));
});

/** La marca «esta máquina ya no tiene nada que migrar», como la guarda `MigrationGate` en `prefs`. */
function clearMark(initial: boolean) {
  const mark = { value: initial, writes: [] as boolean[] };
  return {
    mark,
    clear: {
      get: () => mark.value,
      set: (value: boolean) => {
        mark.value = value;
        mark.writes.push(value);
      },
    },
  };
}

function slowEngine() {
  const pending: Array<(value: unknown) => void> = [];
  const invoke: MigrationInvoke = () => new Promise((resolve) => void pending.push(resolve));
  return { invoke, answer: (value: unknown) => pending.shift()?.(value) };
}

const incomplete = () =>
  makeStartup(
    makeStatus({
      state: "Incomplete",
      progress: { units_moved: 1, paths_rewritten: 0, worktrees_repaired: 1, worktrees_total: 4, claude_folders_renamed: 0 },
    }),
  );

test("arranque con la marca de nada-que-migrar y el motor lento: deja pasar sin pintar el panel y consulta en segundo plano", async () => {
  const { mark, clear } = clearMark(true);
  const engine = slowEngine();
  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke: engine.invoke, pollMs: 0, revealMs: 20, clear }),
    dispose,
  }));

  try {
    // Ni al montar ni pasado el plazo de detección: el motor sigue sin contestar.
    assert.equal(store.blocksStartup(), false);
    assert.equal(store.showsPanel(), false);
    await tick(50);
    assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
    assert.equal(store.blocksStartup(), false);
    assert.equal(store.showsPanel(), false);

    engine.answer(makeStartup(null));
    await tick();
    assert.equal(store.blocksStartup(), false);
    assert.equal(mark.value, true);
  } finally {
    dispose();
  }
});

test("primer arranque sin marca: detectando no se pinta antes del plazo y una migración pendiente sí se pinta", async () => {
  // Detección lenta: la pantalla de carga se queda hasta el plazo; después, el panel.
  {
    const { mark, clear } = clearMark(false);
    const engine = slowEngine();
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: engine.invoke, pollMs: 0, revealMs: 40, clear }),
      dispose,
    }));
    try {
      await tick(10);
      assert.deepEqual(store.state(), { estado: "detectando" });
      assert.equal(store.blocksStartup(), true);
      assert.equal(store.showsPanel(), false);

      await tick(50);
      assert.equal(store.showsPanel(), true);

      engine.answer(incomplete());
      await tick();
      assert.equal(store.state().estado, "migrando");
      assert.equal(store.blocksStartup(), true);
      assert.equal(store.showsPanel(), true);
      assert.equal(mark.value, false);
    } finally {
      dispose();
    }
  }

  // Trabajo real que llega antes del plazo se pinta en cuanto llega.
  {
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: async () => incomplete(), pollMs: 0, revealMs: 10_000, ...clearMark(false) }),
      dispose,
    }));
    try {
      await tick(10);
      assert.equal(store.state().estado, "migrando");
      assert.equal(store.showsPanel(), true);
    } finally {
      dispose();
    }
  }

  // «Nada que migrar» que llega antes del plazo: ningún panel en ningún momento, y queda la marca.
  {
    const { mark, clear } = clearMark(false);
    const engine = slowEngine();
    const seenPanel: boolean[] = [];
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: engine.invoke, pollMs: 0, revealMs: 60, clear }),
      dispose,
    }));
    try {
      seenPanel.push(store.showsPanel());
      await tick(20);
      seenPanel.push(store.showsPanel());
      engine.answer(makeStartup(null));
      await tick(70);
      seenPanel.push(store.showsPanel());
      assert.deepEqual(seenPanel, [false, false, false]);
      assert.equal(store.blocksStartup(), false);
      assert.equal(mark.value, true);
    } finally {
      dispose();
    }
  }
});

test("arranque con la marca: si el motor responde migrando o un fallo de migración, se pinta y bloquea", async () => {
  for (const [response, estado] of [
    [incomplete(), "migrando"],
    [makeStartup(makeStatus({ state: "Failed", error_code: "EXDEV", error_message: "volúmenes distintos" })), "fallido"],
    [makeStartup(makeStatus({ state: "Completed", reauth_required: ["GitHub"] })), "requiere-reautenticar"],
  ] as const) {
    const { mark, clear } = clearMark(true);
    const engine = slowEngine();
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: engine.invoke, pollMs: 0, revealMs: 0, clear }),
      dispose,
    }));
    try {
      await tick(10);
      assert.equal(store.blocksStartup(), false);

      engine.answer(response);
      await tick();
      assert.equal(store.state().estado, estado);
      assert.equal(store.blocksStartup(), true);
      assert.equal(store.showsPanel(), true);
      // El siguiente arranque vuelve a esperar al motor.
      assert.equal(mark.value, false);
    } finally {
      dispose();
    }
  }
});

test("con la marca, no poder leer al motor no bloquea; sin la marca sigue siendo fallido; motor sin comando deja la marca", async () => {
  const broken: MigrationInvoke = async () => {
    throw new Error("socket cerrado");
  };
  {
    const { mark, clear } = clearMark(true);
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: broken, pollMs: 0, clear }),
      dispose,
    }));
    try {
      await tick();
      assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
      assert.equal(store.blocksStartup(), false);
      assert.deepEqual(mark.writes, []);
    } finally {
      dispose();
    }
  }
  {
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: broken, pollMs: 0, ...clearMark(false) }),
      dispose,
    }));
    try {
      await tick();
      assert.deepEqual(store.state(), { estado: "fallido", causa: "socket cerrado" });
      assert.equal(store.blocksStartup(), true);
    } finally {
      dispose();
    }
  }
  {
    const { mark, clear } = clearMark(false);
    const { store, dispose } = createRoot((dispose) => ({
      store: createMigrationStore({
        invoke: async () => {
          throw { code: "unknown_command", message: "unknown command workspaces_startup" };
        },
        pollMs: 0,
        clear,
      }),
      dispose,
    }));
    try {
      await tick();
      assert.equal(store.blocksStartup(), false);
      assert.equal(mark.value, true);
    } finally {
      dispose();
    }
  }
});

test("confirmar una mudanza terminada deja la marca para que el siguiente arranque no espere al motor", async () => {
  const { mark, clear } = clearMark(false);
  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({
      invoke: async () => makeStartup(makeStatus({ state: "Completed", requires_confirmation: true })),
      pollMs: 0,
      clear,
    }),
    dispose,
  }));
  try {
    await tick();
    assert.equal(store.state().estado, "listo");
    assert.equal(mark.value, false);
    store.acknowledge();
    assert.equal(mark.value, true);
  } finally {
    dispose();
  }
});

/** Lo que `MigrationGate` guarda en `migration.acknowledged`, compartido entre arranques. */
function seenStore() {
  const remembered = new Set<string>();
  return { remembered, seen: { has: (f: string) => remembered.has(f), add: (f: string) => void remembered.add(f) } };
}

/** Mudanzas terminadas que el motor podría reportar sin `target_root` (resultado guardado sin raíces) o sin ids. */
const unfingerprinted = () => [
  makeStartup(makeStatus({ state: "Completed", target_root: "" })),
  makeStartup(makeStatus({ state: "Completed", target_root: "", reauth_required: ["GitHub"] })),
  makeStartup({ state: "ready" } as unknown as EngineIdentityMigrationStatus),
  makeStartup({ state: "reauth_required", reauth_required: ["GitHub"] } as unknown as EngineIdentityMigrationStatus),
];

test("toda mudanza terminada tiene huella estable aunque falte target_root; lo que no terminó no tiene", () => {
  for (const payload of unfingerprinted()) {
    const fingerprint = migrationFingerprint(payload);
    assert.ok(fingerprint, JSON.stringify(payload));
    assert.equal(migrationFingerprint(structuredClone(payload)), fingerprint);
  }
  // `machine_id` llega cuando la persona inicia sesión: no cambia la huella.
  assert.equal(
    migrationFingerprint(makeStartup(makeStatus({ target_root: "", machine_id: null }))),
    migrationFingerprint(makeStartup(makeStatus({ target_root: "", machine_id: "m_new_02" }))),
  );
  // La huella completa no cambia de forma: lo ya confirmado sigue confirmado.
  assert.equal(
    migrationFingerprint(makeStartup(makeStatus())),
    "ai.danil.legacy>ai.danil.desktop@/Users/test/Library/Application Support/ai.danil.desktop",
  );
  assert.notEqual(
    migrationFingerprint(makeStartup(makeStatus({ target_root: "" }))),
    migrationFingerprint(makeStartup(makeStatus({ target_root: "", source_root: "/otra/raiz" }))),
  );
  assert.equal(migrationFingerprint("ready"), migrationFingerprint({ state: "ready" }));
  assert.equal(migrationFingerprint(incomplete()), null);
  assert.equal(migrationFingerprint(makeStartup(makeStatus({ state: "Failed", target_root: "" }))), null);
  assert.equal(migrationFingerprint(makeStartup(makeStatus({ requires_confirmation: false }))), null);
  assert.equal(migrationFingerprint(makeStartup(null)), null);
});

test("con la marca, una mudanza terminada sin huella sale sobre la app una sola vez y no en el siguiente arranque", async () => {
  for (const payload of unfingerprinted()) {
    const { remembered, seen } = seenStore();
    const { mark, clear } = clearMark(true);
    const engine = slowEngine();
    const first = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: engine.invoke, pollMs: 0, revealMs: 0, clear, seen }),
      dispose,
    }));
    try {
      await tick(10);
      assert.equal(first.store.blocksStartup(), false, "la app entra sin esperar");
      engine.answer(payload);
      await tick();
      assert.ok(["listo", "requiere-reautenticar"].includes(first.store.state().estado), JSON.stringify(payload));
      assert.equal(first.store.showsPanel(), true, "la primera vez se avisa");
      first.store.acknowledge();
      assert.equal(first.store.blocksStartup(), false);
      assert.equal(remembered.size, 1, "queda reconocida");
      assert.equal(mark.value, true);
    } finally {
      first.dispose();
    }

    // Siguiente arranque, con la marca: el motor repite la misma mudanza y nada se superpone.
    const writes = mark.writes.length;
    const engine2 = slowEngine();
    const panels: boolean[] = [];
    const second = createRoot((dispose) => ({
      store: createMigrationStore({ invoke: engine2.invoke, pollMs: 0, revealMs: 0, clear, seen }),
      dispose,
    }));
    try {
      panels.push(second.store.blocksStartup(), second.store.showsPanel());
      engine2.answer(structuredClone(payload));
      await tick();
      panels.push(second.store.blocksStartup(), second.store.showsPanel());
      assert.deepEqual(panels, [false, false, false, false], JSON.stringify(payload));
      assert.deepEqual(second.store.state(), { estado: "nada-que-migrar" });
      assert.equal(mark.value, true);
      assert.deepEqual(mark.writes.slice(writes), [true]);
    } finally {
      second.dispose();
    }
  }
});

test("sin la marca, el primer arranque con una mudanza terminada sin huella la muestra una vez y luego queda reconocida", async () => {
  const { remembered, seen } = seenStore();
  const payload = makeStartup(makeStatus({ state: "Completed", target_root: "", machine_id: null }));
  const { mark, clear } = clearMark(false);
  const first = createRoot((dispose) => ({
    store: createMigrationStore({ invoke: async () => payload, pollMs: 0, revealMs: 0, clear, seen }),
    dispose,
  }));
  try {
    await tick();
    assert.equal(first.store.state().estado, "listo");
    assert.equal(first.store.blocksStartup(), true);
    assert.equal(first.store.showsPanel(), true);
    first.store.acknowledge();
    assert.equal(remembered.size, 1);
  } finally {
    first.dispose();
  }

  // Aunque la marca se hubiera perdido y el motor ya traiga `machine_id`, la mudanza sigue reconocida.
  for (const markSet of [true, false]) {
    mark.value = markSet;
    const next = createRoot((dispose) => ({
      store: createMigrationStore({
        invoke: async () => makeStartup(makeStatus({ state: "Completed", target_root: "", machine_id: "m_new_01" })),
        pollMs: 0,
        revealMs: 0,
        clear,
        seen,
      }),
      dispose,
    }));
    try {
      await tick();
      assert.deepEqual(next.store.state(), { estado: "nada-que-migrar" });
      assert.equal(next.store.blocksStartup(), false);
      assert.equal(mark.value, true);
    } finally {
      next.dispose();
    }
  }
});

test("deshabilitado (web) ignora la marca y no la escribe", async () => {
  const { mark, clear } = clearMark(false);
  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke: async () => makeStartup(null), enabled: () => false, pollMs: 0, clear }),
    dispose,
  }));
  try {
    await tick();
    assert.equal(store.blocksStartup(), false);
    assert.equal(store.showsPanel(), false);
    assert.deepEqual(mark.writes, []);
  } finally {
    dispose();
  }
});

test("groupReconnectItems excluye los archivos internos de runtime danil-* y seldon-* sin exponerlos como respaldo", () => {
  const internalOnly = [
    "danil-token",
    "danil-endpoint.json",
    "danil-endpoint.capabilities.json",
    "danil-runtime.lock",
    "seldon-token",
    "seldon-endpoint.json",
    "seldon-endpoint.capabilities.json",
    "seldon-runtime.lock",
    "4pbfdw8w: danil-token",
    "4pbfdw8w: danil-endpoint.json",
    "4pbfdw8w: danil-endpoint.capabilities.json",
    "4pbfdw8w: danil-runtime.lock",
    "/data/danil-token",
    "/data/danil-endpoint.json",
    "danil-endpoint.json: descriptor del motor",
    "danil-token: secreto",
    "seldon-token: secreto",
    "4pbfdw8w: C:\\data\\danil-token",
    "C:\\data\\seldon-endpoint.json: descriptor",
  ].map((label, idx) => ({ id: String(idx), label }));

  assert.deepEqual(groupReconnectItems(internalOnly), []);

  const mixed = [
    ...internalOnly,
    { id: "real", label: "4pbfdw8w: cuenta claude/5etefqeq" },
  ];
  assert.deepEqual(groupReconnectItems(mixed), [
    { id: "ai:claude", kind: "ai", provider: "claude", label: "Claude" },
  ]);
});
