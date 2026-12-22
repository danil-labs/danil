import assert from "node:assert/strict";
import test from "node:test";
import {
  clearGithubAccountCache,
  deleteGithubAccountCache,
  GITHUB_ACCOUNT_CACHE_PREFIX,
  githubAccountCacheKey,
  readGithubAccountCache,
  writeGithubAccountCache,
} from "../../../../packages/features/settings/src/model/github-account-cache.ts";
import type { GithubInstallations, GithubStatus } from "../../../../packages/platform-client/src/github.ts";
import { clearSessionCopies } from "../../../../packages/session/src/session-storage.ts";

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

const SCOPE_A = { personId: "user_a", organizationId: "org_a" };
const SCOPE_B = { personId: "user_a", organizationId: "org_b" };
const SCOPE_C = { personId: "user_a", organizationId: "org_c" };
const SCOPE_OTHER_PERSON = { personId: "user_b", organizationId: "org_a" };

const SAMPLE_STATUS_A: GithubStatus = {
  connected: true,
  status: "active",
  login: "corp-dev",
  avatar: "https://avatars.githubusercontent.com/u/42",
  avatar_data: "data:image/png;base64,AAAA",
  version: 2,
  install_url: "https://github.com/apps/danil/installations/new",
  organization_id: "org_a",
  scope: "organization",
  github_user_connections: { active: 2, limit: 10, warning: false },
};

const SAMPLE_STATUS_B: GithubStatus = {
  connected: false,
  status: null,
  login: null,
  avatar: null,
  avatar_data: null,
  version: null,
  install_url: "https://github.com/apps/danil/installations/new",
  organization_id: "org_b",
  scope: "organization",
};

const SAMPLE_STATUS_C: GithubStatus = {
  connected: true,
  status: "active",
  login: "personal-dev",
  avatar: null,
  avatar_data: null,
  version: 1,
  install_url: "https://github.com/apps/danil/installations/new",
  organization_id: "org_c",
  scope: "organization",
};

const SAMPLE_INSTALLS: GithubInstallations = {
  installations: [
    {
      key: "acme-org",
      installation_id: 7,
      account: {
        login: "acme-org",
        type: "Organization",
        avatar: null,
        avatar_data: "data:image/png;base64,BBBB",
      },
      repository_selection: "all",
      html_url: "https://github.com/organizations/acme-org/settings/installations/7",
    },
  ],
  install_url: "https://github.com/apps/danil/installations/new",
};

test("round-trips non-secret display metadata keyed by (person_id, organization_id) and strips secrets", () => {
  const store = memoryStorage();
  const dirtyStatus = {
    ...SAMPLE_STATUS_A,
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

  const keyA = `${GITHUB_ACCOUNT_CACHE_PREFIX}${githubAccountCacheKey(SCOPE_A)}`;
  const written = writeGithubAccountCache(SCOPE_A, { status: dirtyStatus, installs: dirtyInstalls, updatedAt: 1700000000000 }, store);
  assert.ok(written);
  const raw = store.entries.get(keyA) ?? "";
  assert.ok(raw.length > 0);
  assert.equal(raw.includes("gho_"), false, "no OAuth token persisted");
  assert.equal(raw.includes("ghr_"), false, "no refresh token persisted");
  assert.equal(raw.includes("ghs_"), false, "no installation token persisted");
  assert.equal(raw.includes("top_secret"), false, "no secret field persisted");
  assert.equal(raw.includes("access_token"), false, "no access_token key persisted");

  // Even if someone tampers with localStorage directly, read sanitizes it too.
  store.setItem(
    keyA,
    JSON.stringify({ status: dirtyStatus, installs: dirtyInstalls, updatedAt: 1700000000000 }),
  );
  const read = readGithubAccountCache(SCOPE_A, store);
  assert.deepEqual(read, { status: SAMPLE_STATUS_A, installs: SAMPLE_INSTALLS, updatedAt: 1700000000000 });
  assert.equal("token" in (read!.status as Record<string, unknown>), false);
  assert.equal("refresh_token" in (read!.status as Record<string, unknown>), false);

  deleteGithubAccountCache(SCOPE_A, store);
  assert.equal(readGithubAccountCache(SCOPE_A, store), null);
});

test("isolates Org A connected / Org B disconnected / Org C other account and invalidates only target org", () => {
  const store = memoryStorage();
  writeGithubAccountCache(SCOPE_A, { status: SAMPLE_STATUS_A, installs: SAMPLE_INSTALLS, updatedAt: 100 }, store);
  writeGithubAccountCache(SCOPE_B, { status: SAMPLE_STATUS_B, installs: null, updatedAt: 200 }, store);
  writeGithubAccountCache(SCOPE_C, { status: SAMPLE_STATUS_C, installs: SAMPLE_INSTALLS, updatedAt: 300 }, store);

  assert.equal(readGithubAccountCache(SCOPE_A, store)?.status.login, "corp-dev");
  assert.equal(readGithubAccountCache(SCOPE_B, store)?.status.connected, false);
  assert.equal(readGithubAccountCache(SCOPE_C, store)?.status.login, "personal-dev");
  assert.equal(readGithubAccountCache(SCOPE_OTHER_PERSON, store), null, "different person_id never reads another person's org cache");

  // Deleting Org A leaves Org B and Org C intact.
  deleteGithubAccountCache(SCOPE_A, store);
  assert.equal(readGithubAccountCache(SCOPE_A, store), null);
  assert.equal(readGithubAccountCache(SCOPE_B, store)?.status.connected, false);
  assert.equal(readGithubAccountCache(SCOPE_C, store)?.status.login, "personal-dev");

  // Missing personId or organizationId fails closed (no global cache key).
  assert.equal(writeGithubAccountCache({ personId: "", organizationId: "org_a" }, { status: SAMPLE_STATUS_A, installs: null }, store), null);
  assert.equal(writeGithubAccountCache({ personId: "user_a", organizationId: "" }, { status: SAMPLE_STATUS_A, installs: null }, store), null);
  assert.equal(readGithubAccountCache(null, store), null);

  // Mismatched organization_id payload is rejected on write.
  assert.equal(writeGithubAccountCache(SCOPE_B, { status: SAMPLE_STATUS_A, installs: SAMPLE_INSTALLS }, store), null);
  assert.equal(readGithubAccountCache(SCOPE_B, store)?.status.connected, false);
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

  assert.equal(readGithubAccountCache(SCOPE_A, null), null);
  assert.equal(readGithubAccountCache(SCOPE_A, broken), null);
  const saved = writeGithubAccountCache(SCOPE_A, { status: SAMPLE_STATUS_A, installs: SAMPLE_INSTALLS, updatedAt: 123 }, broken);
  assert.equal(saved?.status.login, "corp-dev");
  assert.doesNotThrow(() => deleteGithubAccountCache(SCOPE_A, broken));
  assert.doesNotThrow(() => clearGithubAccountCache(broken));

  const corrupt = memoryStorage();
  corrupt.setItem(`${GITHUB_ACCOUNT_CACHE_PREFIX}${githubAccountCacheKey(SCOPE_A)}`, "{not valid json");
  assert.equal(readGithubAccountCache(SCOPE_A, corrupt), null);
  corrupt.setItem(`${GITHUB_ACCOUNT_CACHE_PREFIX}${githubAccountCacheKey(SCOPE_B)}`, JSON.stringify({ status: "nope", updatedAt: 1 }));
  assert.equal(readGithubAccountCache(SCOPE_B, corrupt), null);
});

test("clearSessionCopies removes both persisted danil.web.* entries and the in-memory cache", () => {
  const store = memoryStorage();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  try {
    writeGithubAccountCache(SCOPE_A, { status: SAMPLE_STATUS_A, installs: SAMPLE_INSTALLS, updatedAt: 456 });
    store.setItem("danil.web.github-account.v1.legacy_ws", "{}");
    store.setItem("unrelated.key", "keep");
    const keyA = `${GITHUB_ACCOUNT_CACHE_PREFIX}${githubAccountCacheKey(SCOPE_A)}`;
    assert.ok(store.entries.has(keyA));
    assert.equal(readGithubAccountCache(SCOPE_A)?.status.login, "corp-dev");

    clearSessionCopies();

    assert.equal(store.entries.has(keyA), false);
    assert.equal(store.entries.has("danil.web.github-account.v1.legacy_ws"), false);
    assert.equal(store.entries.get("unrelated.key"), "keep");
    assert.equal(readGithubAccountCache(SCOPE_A), null, "in-memory cache is cleared alongside localStorage");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
