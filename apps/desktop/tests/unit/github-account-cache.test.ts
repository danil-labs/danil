import assert from "node:assert/strict";
import test from "node:test";
import {
  clearGithubAccountCache,
  deleteGithubAccountCache,
  GITHUB_ACCOUNT_CACHE_PREFIX,
  readGithubAccountCache,
  writeGithubAccountCache,
} from "../../../../packages/features/settings/src/model/github-account-cache.ts";
import type { GithubInstallations, GithubStatus } from "../../../../packages/platform-client/src/github.ts";
import { clearWebCaches } from "../../../../packages/session/src/session-storage.ts";

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
}

const SAMPLE_STATUS: GithubStatus = {
  connected: true,
  status: "active",
  login: "nosoypoot",
  avatar: "https://avatars.githubusercontent.com/u/42",
  avatar_data: "data:image/png;base64,AAAA",
  version: 2,
  install_url: "https://github.com/apps/danil/installations/new",
};

const SAMPLE_INSTALLS: GithubInstallations = {
  installations: [
    {
      key: "danil-labs",
      installation_id: 7,
      account: {
        login: "danil-labs",
        type: "Organization",
        avatar: null,
        avatar_data: "data:image/png;base64,BBBB",
      },
      repository_selection: "all",
      html_url: "https://github.com/organizations/danil-labs/settings/installations/7",
    },
  ],
  install_url: "https://github.com/apps/danil/installations/new",
};

test("round-trips non-secret display metadata and strips any token or secret fields on write and read", () => {
  const store = memoryStorage();
  const dirtyStatus = {
    ...SAMPLE_STATUS,
    token: "gho_secret_top",
    access_token: "gho_secret_access",
    refresh_token: "ghr_secret",
    secret: "top_secret",
  } as unknown as GithubStatus;
  const dirtyInstalls = {
    ...SAMPLE_INSTALLS,
    token: "ghs_secret_installs",
    installations: [
      {
        ...SAMPLE_INSTALLS.installations[0],
        access_token: "ghs_secret_row",
      },
    ],
  } as unknown as GithubInstallations;

  const written = writeGithubAccountCache("ws_1", { status: dirtyStatus, installs: dirtyInstalls, updatedAt: 1700000000000 }, store);
  assert.ok(written);
  const raw = store.entries.get(`${GITHUB_ACCOUNT_CACHE_PREFIX}ws_1`) ?? "";
  assert.ok(raw.length > 0);
  assert.equal(raw.includes("gho_"), false, "no OAuth token persisted");
  assert.equal(raw.includes("ghr_"), false, "no refresh token persisted");
  assert.equal(raw.includes("ghs_"), false, "no installation token persisted");
  assert.equal(raw.includes("top_secret"), false, "no secret field persisted");
  assert.equal(raw.includes("access_token"), false, "no access_token key persisted");

  // Even if someone tampers with localStorage directly, read sanitizes it too.
  store.setItem(
    `${GITHUB_ACCOUNT_CACHE_PREFIX}ws_1`,
    JSON.stringify({ status: dirtyStatus, installs: dirtyInstalls, updatedAt: 1700000000000 }),
  );
  const read = readGithubAccountCache("ws_1", store);
  assert.deepEqual(read, { status: SAMPLE_STATUS, installs: SAMPLE_INSTALLS, updatedAt: 1700000000000 });
  assert.equal("token" in (read!.status as Record<string, unknown>), false);
  assert.equal("refresh_token" in (read!.status as Record<string, unknown>), false);

  deleteGithubAccountCache("ws_1", store);
  assert.equal(readGithubAccountCache("ws_1", store), null);
});

test("safe when storage is unavailable, throws, or contains corrupt JSON", () => {
  const broken = {
    get length(): number {
      throw new Error("SecurityError");
    },
    key(): string | null {
      throw new Error("SecurityError");
    },
    getItem(): string | null {
      throw new Error("SecurityError");
    },
    setItem(): void {
      throw new Error("QuotaExceededError");
    },
    removeItem(): void {
      throw new Error("SecurityError");
    },
  };

  assert.equal(readGithubAccountCache("ws_err", null), null);
  assert.equal(readGithubAccountCache("ws_err", broken), null);
  const saved = writeGithubAccountCache("ws_err", { status: SAMPLE_STATUS, installs: SAMPLE_INSTALLS, updatedAt: 123 }, broken);
  assert.equal(saved?.status.login, "nosoypoot");
  assert.doesNotThrow(() => deleteGithubAccountCache("ws_err", broken));
  assert.doesNotThrow(() => clearGithubAccountCache(broken));

  const corrupt = memoryStorage();
  corrupt.setItem(`${GITHUB_ACCOUNT_CACHE_PREFIX}ws_bad`, "{not valid json");
  assert.equal(readGithubAccountCache("ws_bad", corrupt), null);
  corrupt.setItem(`${GITHUB_ACCOUNT_CACHE_PREFIX}ws_bad2`, JSON.stringify({ status: "nope", updatedAt: 1 }));
  assert.equal(readGithubAccountCache("ws_bad2", corrupt), null);
});

test("clearWebCaches removes both persisted danil.web.* entries and the in-memory cache", () => {
  const store = memoryStorage();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  try {
    writeGithubAccountCache("ws_mem", { status: SAMPLE_STATUS, installs: SAMPLE_INSTALLS, updatedAt: 456 });
    store.setItem("unrelated.key", "keep");
    assert.ok(store.entries.has(`${GITHUB_ACCOUNT_CACHE_PREFIX}ws_mem`));
    assert.equal(readGithubAccountCache("ws_mem")?.status.login, "nosoypoot");

    clearWebCaches(store);

    assert.equal(store.entries.has(`${GITHUB_ACCOUNT_CACHE_PREFIX}ws_mem`), false);
    assert.equal(store.entries.get("unrelated.key"), "keep");
    assert.equal(readGithubAccountCache("ws_mem"), null, "in-memory cache is cleared alongside localStorage");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
