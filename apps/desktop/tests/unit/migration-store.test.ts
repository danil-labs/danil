import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import {
  createMigrationStore,
  formatProgressPercent,
  isUnsupportedMigrationError,
  normalizeMigrationPayload,
  type MigrationInvoke,
} from "../../../../packages/features/migration/src/index.ts";

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

test("estado inicial detectando pasa a nada-que-migrar cuando el motor no reporta migración", async () => {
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

    resolveInvoke({ estado: "nada-que-migrar" });
    await tick();

    assert.deepEqual(calls, ["identity_migration_status"]);
    assert.deepEqual(store.state(), { estado: "nada-que-migrar" });
    assert.equal(store.blocksStartup(), false);
  } finally {
    dispose();
  }
});

test("deshabilitado (web) no invoca al motor y deja pasar en nada-que-migrar", async () => {
  const calls: string[] = [];
  const invoke: MigrationInvoke = async (command) => {
    calls.push(command);
    return { estado: "migrando", avance: { porcentaje: 50 } };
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
    { code: "unknown_command", message: "unknown command identity_migration_status" },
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

test("máquina de estados recorre detectando -> migrando (con avance) -> requiere-reautenticar -> confirmar", async () => {
  const responses: unknown[] = [
    { estado: "migrando", avance: { paso: "Reparando worktrees", completados: 2, total: 4 } },
    {
      estado: "requiere-reautenticar",
      reconectar: [
        { id: "danil", label: "Cuenta de Danil", kind: "account" },
        { id: "claude", label: "Claude Code", kind: "cli" },
        "MCP Stripe",
      ],
    },
  ];
  let index = 0;
  const invoke: MigrationInvoke = async () => responses[Math.min(index++, responses.length - 1)];

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 15 }),
    dispose,
  }));

  try {
    await tick(10);
    assert.deepEqual(store.state(), {
      estado: "migrando",
      avance: { paso: "Reparando worktrees", completados: 2, total: 4, porcentaje: undefined },
    });
    assert.equal(store.blocksStartup(), true);

    await tick(35);
    assert.deepEqual(store.state(), {
      estado: "requiere-reautenticar",
      reconectar: [
        { id: "danil", label: "Cuenta de Danil", kind: "account" },
        { id: "claude", label: "Claude Code", kind: "cli" },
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

test("estado listo bloquea hasta confirmar y luego abre la app", async () => {
  const invoke: MigrationInvoke = async () => ({ estado: "listo" });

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
});

test("fallido expone la causa, permite Reintentar y se recupera a listo", async () => {
  const calls: string[] = [];
  const invoke: MigrationInvoke = async (command) => {
    calls.push(command);
    if (command === "identity_migration_status") {
      return { estado: "fallido", causa: "EXDEV: volúmenes distintos" };
    }
    if (command === "identity_migration_retry") {
      return { estado: "listo" };
    }
    return { estado: "nada-que-migrar" };
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 0 }),
    dispose,
  }));

  try {
    await tick();
    assert.deepEqual(store.state(), { estado: "fallido", causa: "EXDEV: volúmenes distintos" });
    assert.equal(store.blocksStartup(), true);

    store.retry();
    await tick();
    assert.deepEqual(calls, ["identity_migration_status", "identity_migration_retry"]);
    assert.deepEqual(store.state(), { estado: "listo" });
    assert.equal(store.retrying(), false);
  } finally {
    dispose();
  }
});

test("fallido por excepción del motor permite Continuar sin migrar sin dejar varada a la persona", async () => {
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
});

test("timeout por RPC degrada limpio a fallido y habilita Reintentar y Continuar sin migrar", async () => {
  let attempt = 0;
  const invoke: MigrationInvoke = () => {
    attempt += 1;
    if (attempt === 1) return new Promise(() => {});
    return Promise.resolve({ estado: "listo" });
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
  let retryCalled = false;
  const invoke: MigrationInvoke = async (command) => {
    if (command === "identity_migration_retry") {
      retryCalled = true;
      return { estado: "listo" };
    }
    return { estado: "migrando", avance: { paso: "Moviendo" } };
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
    assert.equal(retryCalled, true);
    assert.deepEqual(store.state(), { estado: "listo" });
  } finally {
    dispose();
  }
});

test("reentrancia y token de vuelo: retry concurrente se ignora y respuestas viejas no pisan el vuelo activo", async () => {
  const calls: string[] = [];
  let resolveInitial!: (value: unknown) => void;
  let resolveRetry!: (value: unknown) => void;

  const invoke: MigrationInvoke = (command) => {
    calls.push(command);
    if (command === "identity_migration_status") {
      return new Promise((resolve) => {
        resolveInitial = resolve;
      });
    }
    return new Promise((resolve) => {
      resolveRetry = resolve;
    });
  };

  const { store, dispose } = createRoot((dispose) => ({
    store: createMigrationStore({ invoke, pollMs: 0, timeoutMs: 0 }),
    dispose,
  }));

  try {
    await tick(10);
    assert.deepEqual(calls, ["identity_migration_status"]);

    // Dos llamadas consecutivas a retry() solo despachan un RPC.
    store.retry();
    store.retry();
    await tick(10);
    assert.deepEqual(calls, ["identity_migration_status", "identity_migration_retry"]);
    assert.equal(store.retrying(), true);

    // Respuesta tardía del status inicial queda descartada y no apaga `retrying`.
    resolveInitial({ estado: "fallido", causa: "respuesta_vieja" });
    await tick(10);
    assert.equal(store.retrying(), true);
    assert.notDeepEqual(store.state(), { estado: "fallido", causa: "respuesta_vieja" });

    // Al resolver el retry vigente, el estado adopta el resultado del vuelo activo.
    resolveRetry({ estado: "listo" });
    await tick(10);
    assert.equal(store.retrying(), false);
    assert.deepEqual(store.state(), { estado: "listo" });
  } finally {
    dispose();
  }
});

test("normalización del modelo cubre alias del motor y utilidades de progreso/error", () => {
  assert.deepEqual(normalizeMigrationPayload(null), { estado: "nada-que-migrar" });
  assert.deepEqual(normalizeMigrationPayload({ state: "detecting" }), { estado: "detectando" });
  assert.deepEqual(normalizeMigrationPayload({ state: "running", progress: { step: "Workspaces", percent: 120 } }), {
    estado: "migrando",
    avance: { paso: "Workspaces", completados: undefined, total: undefined, porcentaje: 100 },
  });
  assert.deepEqual(normalizeMigrationPayload({ status: "reauth_required", reconnect: ["GitHub"] }), {
    estado: "requiere-reautenticar",
    reconectar: [{ id: "GitHub", label: "GitHub" }],
  });
  assert.deepEqual(normalizeMigrationPayload({ status: "completed" }), { estado: "listo" });
  assert.deepEqual(normalizeMigrationPayload({ status: "failed", reason: "disk_full" }), {
    estado: "fallido",
    causa: "disk_full",
  });
  assert.equal(formatProgressPercent({ completados: 3, total: 4 }), 75);
  assert.equal(formatProgressPercent({ porcentaje: 40 }), 40);
  assert.equal(formatProgressPercent({ paso: "Moviendo" }), null);
  assert.equal(isUnsupportedMigrationError({ code: "unknown_command" }), true);
  assert.equal(isUnsupportedMigrationError(new Error("permission denied")), false);
});
