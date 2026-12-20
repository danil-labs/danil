import assert from "node:assert/strict";
import test from "node:test";
import {
  clearPendingOAuthContext,
  OAUTH_PENDING_CONTEXT_KEY,
  parseOAuthReturn,
  readPendingOAuthContext,
} from "../../src/web/oauth-return.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test("parseOAuthReturn extrae state, connect_code, error y error_description solo en /oauth/return", () => {
  assert.deepEqual(parseOAuthReturn("/oauth/return", "?state=01K8ZQ6Y3J4N5P7R9T2V4W6X8Z&connect_code=cc_1"), {
    state: "01K8ZQ6Y3J4N5P7R9T2V4W6X8Z",
    connectCode: "cc_1",
    error: null,
    errorDescription: null,
    completed: false,
  });
  assert.deepEqual(
    parseOAuthReturn("/oauth/return", "?error=invalid_scope&error_description=The+requested+scope+is+invalid"),
    {
      state: null,
      connectCode: null,
      error: "invalid_scope",
      errorDescription: "The requested scope is invalid",
      completed: false,
    },
  );
  // Flujo `navigate` (p. ej. una conexión que el servidor cierra antes de volver): solo confirma.
  assert.equal(parseOAuthReturn("/oauth/return", "?completed=1")?.completed, true);
  assert.equal(parseOAuthReturn("/oauth/return", "?completed=1&error=access_denied")?.error, "access_denied");
  assert.equal(parseOAuthReturn("/billing", "?state=abc&connect_code=123"), null);
});

test("readPendingOAuthContext valida contexto y vigencia, y clearPendingOAuthContext lo limpia", () => {
  const store = memoryStorage();
  store.setItem(OAUTH_PENDING_CONTEXT_KEY, JSON.stringify({ context: "ctx_abc123", expires: 10_000 }));
  assert.equal(readPendingOAuthContext(store, () => 5_000), "ctx_abc123");
  assert.equal(readPendingOAuthContext(store, () => 10_000), null);

  store.setItem(OAUTH_PENDING_CONTEXT_KEY, JSON.stringify({ context: "bad/context!", expires: 10_000 }));
  assert.equal(readPendingOAuthContext(store, () => 5_000), null);

  store.setItem(OAUTH_PENDING_CONTEXT_KEY, JSON.stringify({ context: "ctx_valid", expires: 10_000 }));
  clearPendingOAuthContext(store);
  assert.equal(readPendingOAuthContext(store, () => 5_000), null);
});
