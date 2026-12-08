import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import {
  formatProgressPercent,
  isUnsupportedMigrationError,
  normalizeMigrationPayload,
} from "../../../../packages/features/migration/src/model.ts";
import {
  createMigrationStore,
  type MigrationInvoke,
} from "../../../../packages/features/migration/src/store.ts";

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

test("motor anterior sin comando degrada a nada-que-migrar sin bloquear", async () => {
  const invoke: MigrationInvoke = async () => {
    throw { code: "unknown_command", message: "unknown command identity_migration_status" };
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
