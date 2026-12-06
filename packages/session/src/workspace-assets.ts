/**
 * Logo compartido por workspace servido desde `danil-workspaces` (`/v1/workspaces/:id/logo`,
 * respaldado por R2 + caché). El fondo de chats NO es compartido y sigue siendo personal: cualquier
 * operación para `kind !== "logo"` cae al flujo local sin tocar la cuenta.
 *
 * - Web (`webEdgeWorkspaceAssets`): lee los bytes de imagen con `EdgeTransport` (cookie +
 *   `X-Danil-Session` + caché HTTP del navegador en URLs versionadas `?v=N`) y escribe/borra con
 *   CSRF (`PUT`/`DELETE /v1/workspaces/:id/logo`).
 * - Desk (`deskEdgeWorkspaceAssets`): usa `danil_edge_fetch` (`Accept: application/json`), donde
 *   `workspaces` entrega el sobre JSON con `data_url` respaldado por la misma caché y R2.
 */
import { EdgeError, type EdgeTransport } from "../../platform-client/src/edge.ts";
import { workspaceAssetPath, workspacesPagePath } from "../../platform-client/src/workspaces.ts";
import type { WorkspaceAssetsSource } from "../../platform-client/src/workspace-assets.ts";
import { imagenInerte } from "../../ui/src/lib/chat/links.ts";
import { blobToDataUrl } from "../../ui/src/lib/shrink-image.ts";
import { createDanilQueryClient } from "../../platform-client/src/queries.ts";
import { type WorkspaceDirectory, webWorkspaceDirectory } from "./workspace-directory.ts";

const ALLOWED_LOGO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_LOGO_BYTES = 1_048_576;
export const WORKSPACE_ASSETS_CATALOG_TTL_MS = 5 * 60_000;

export type WebEdgeWorkspaceAssetsOptions = {
  /** El directorio compartido de la ventana (una lectura por persona); sin él, uno propio por contexto. */
  directory?: WorkspaceDirectory;
  /**
   * El contexto de la organización activa: el logo de un workspace de otra organización no se pide (ADR 2026-12-06,
   * ninguna petición con el contexto de una organización no activa); su cuadro queda con sus iniciales.
   */
  viewing?: () => string | null;
  accountOf?: (context: string, workspace: string) => string | null;
  catalogWorkspaces?: (context: string) => readonly { id: string; account: string | null }[] | null;
  waitCatalog?: () => Promise<unknown>;
  now?: () => number;
  catalogTtlMs?: number;
  onMutated?: (target: { context: string; workspace: string }) => void;
};

export type DeskEdgeWorkspaceAssetsOptions = {
  now?: () => number;
  catalogTtlMs?: number;
};

type CatalogEntry = {
  accountId: string;
  logoUrl: string | null;
  logoVersion: number;
};

type CachedCatalog = {
  promise: Promise<Map<string, CatalogEntry> | null>;
  resolvedAt: number | null;
};

type MutatedEntry = {
  entry: CatalogEntry;
  at: number;
};

type RawWorkspaceRow = {
  id?: unknown;
  engine_workspace_id?: unknown;
  logo_url?: unknown;
  logo_version?: unknown;
};

function parseCatalogRows(items: unknown): Map<string, CatalogEntry> {
  const map = new Map<string, CatalogEntry>();
  if (!Array.isArray(items)) return map;
  for (const raw of items as RawWorkspaceRow[]) {
    if (!raw || typeof raw.id !== "string" || !raw.id) continue;
    const logoUrl = typeof raw.logo_url === "string" && raw.logo_url.startsWith("/v1/workspaces/") ? raw.logo_url : null;
    const logoVersion = typeof raw.logo_version === "number" && Number.isInteger(raw.logo_version) ? raw.logo_version : 0;
    const entry: CatalogEntry = { accountId: raw.id, logoUrl, logoVersion };
    map.set(raw.id, entry);
    if (typeof raw.engine_workspace_id === "string" && raw.engine_workspace_id) {
      map.set(raw.engine_workspace_id, entry);
    }
  }
  return map;
}

function relativeV1Path(path: string): string {
  return path.startsWith("/v1/") ? path.slice(4) : path.replace(/^\/+/, "");
}

function versionedCacheKey(context: string, logoUrl: string): string {
  return `${context}:${logoUrl}`;
}

async function collectCatalogPages(
  fetchPage: (cursor: string | null) => Promise<{ items?: unknown; next_cursor?: unknown } | null>,
): Promise<Map<string, CatalogEntry> | null> {
  const merged = new Map<string, CatalogEntry>();
  const cursors = new Set<string>();
  let next: string | null = null;
  while (true) {
    const payload = await fetchPage(next);
    if (!payload || !Array.isArray(payload.items)) return null;
    for (const [key, entry] of parseCatalogRows(payload.items)) merged.set(key, entry);
    const cursor = typeof payload.next_cursor === "string" && payload.next_cursor ? payload.next_cursor : null;
    if (!cursor || cursors.has(cursor)) return merged;
    cursors.add(cursor);
    next = cursor;
  }
}

type CatalogCacheOptions = {
  now: () => number;
  ttlMs: number;
  fetchPage: (context: string, cursor: string | null) => Promise<{ items?: unknown; next_cursor?: unknown } | null>;
  onResolved?: (context: string, merged: Map<string, CatalogEntry>) => void;
};

function createCatalogCache(opts: CatalogCacheOptions) {
  const entries = new Map<string, CachedCatalog>();

  function list(context: string): Promise<Map<string, CatalogEntry> | null> {
    const existing = entries.get(context);
    if (existing && (existing.resolvedAt === null || opts.now() - existing.resolvedAt < opts.ttlMs)) {
      return existing.promise;
    }
    if (existing) entries.delete(context);
    const entry: CachedCatalog = { resolvedAt: null, promise: Promise.resolve(null) };
    entry.promise = (async () => {
      try {
        const merged = await collectCatalogPages((cursor) => opts.fetchPage(context, cursor));
        if (!merged) {
          if (entries.get(context) === entry) entries.delete(context);
          return null;
        }
        opts.onResolved?.(context, merged);
        if (entries.get(context) === entry) entry.resolvedAt = opts.now();
        return merged;
      } catch {
        if (entries.get(context) === entry) entries.delete(context);
        return null;
      }
    })();
    entries.set(context, entry);
    return entry.promise;
  }

  function forget(context?: string): void {
    if (context) entries.delete(context);
    else entries.clear();
  }

  return { list, forget };
}

export function webEdgeWorkspaceAssets(
  transport: EdgeTransport,
  resolveContext: () => string | null,
  options?: WebEdgeWorkspaceAssetsOptions,
): WorkspaceAssetsSource {
  const mutated = new Map<string, Map<string, MutatedEntry>>();
  const images = new Map<string, Promise<string | null>>();
  const now = options?.now ?? Date.now;
  const catalogTtlMs = options?.catalogTtlMs ?? WORKSPACE_ASSETS_CATALOG_TTL_MS;
  const directory = options?.directory ?? webWorkspaceDirectory(transport, createDanilQueryClient(), { personOf: () => null, activeContext: () => null });
  /** El directorio de la persona de `context` con los logos recién escritos (que el directorio aún no trae) encima. */
  function withMutations(context: string, items: unknown[]): Map<string, CatalogEntry> {
    const merged = parseCatalogRows(items);
    const overrides = mutated.get(context);
    if (!overrides) return merged;
    const t = now();
    for (const [k, item] of overrides) {
      if (t - item.at >= catalogTtlMs) {
        overrides.delete(k);
      } else {
        const existing = merged.get(k);
        if (!existing || item.entry.logoVersion >= existing.logoVersion) merged.set(k, item.entry);
        else overrides.delete(k);
      }
    }
    if (overrides.size === 0) mutated.delete(context);
    return merged;
  }
  const catalogCache = {
    list: async (context: string) => {
      const items = await directory.read(context);
      return items ? withMutations(context, items) : null;
    },
    getFresh: (context: string) => {
      const items = directory.peek(context);
      return items ? Promise.resolve(withMutations(context, items)) : null;
    },
    forget: (context?: string) => directory.forget(context),
  };

  function freshMutation(ctx: string, ...keys: (string | null | undefined)[]): CatalogEntry | undefined {
    const overrides = mutated.get(ctx);
    if (!overrides) return undefined;
    for (const key of keys) {
      if (!key) continue;
      const item = overrides.get(key);
      if (!item) continue;
      if (now() - item.at < catalogTtlMs) return item.entry;
      overrides.delete(key);
    }
    if (overrides.size === 0) mutated.delete(ctx);
    return undefined;
  }

  async function resolveKnownAccountId(ctx: string, workspace: string): Promise<string | null> {
    if (!options?.accountOf) return null;
    const known = options.accountOf(ctx, workspace);
    if (known) return known;
    if (!options.waitCatalog) return null;
    await options.waitCatalog().catch(() => {});
    return options.accountOf(ctx, workspace);
  }

  function recordMutation(ctx: string, workspace: string, entry: CatalogEntry, nextUrl: string | null, nextVersion: number): true {
    const updated: CatalogEntry = { accountId: entry.accountId, logoUrl: nextUrl, logoVersion: nextVersion };
    let overrides = mutated.get(ctx);
    if (!overrides) {
      overrides = new Map<string, MutatedEntry>();
      mutated.set(ctx, overrides);
    }
    const record: MutatedEntry = { entry: updated, at: now() };
    overrides.set(updated.accountId, record);
    overrides.set(workspace, record);
    if (updated.logoUrl && (updated.logoUrl === entry.logoUrl || !/[?&]v=[1-9][0-9]*/.test(updated.logoUrl))) {
      images.delete(versionedCacheKey(ctx, updated.logoUrl));
    }
    options?.onMutated?.({ context: ctx, workspace });
    return true;
  }

  async function resolveWritableTarget(ctx: string, workspace: string): Promise<CatalogEntry | null> {
    const directAccount = options?.accountOf?.(ctx, workspace) ?? null;
    const immediate = freshMutation(ctx, workspace, directAccount);
    if (immediate) return immediate;
    const freshPromise = catalogCache.getFresh(ctx);
    if (freshPromise) {
      const cachedMap = await freshPromise;
      const cachedEntry = cachedMap?.get(workspace) ?? (directAccount ? cachedMap?.get(directAccount) : undefined);
      if (cachedEntry) return cachedEntry;
    }
    const knownAccount = directAccount ?? (await resolveKnownAccountId(ctx, workspace));
    if (knownAccount) return freshMutation(ctx, knownAccount) ?? { accountId: knownAccount, logoUrl: null, logoVersion: 0 };
    return (await catalogCache.list(ctx))?.get(workspace) ?? null;
  }

  function fetchLogoImage(context: string, logoUrl: string): Promise<string | null> {
    const key = versionedCacheKey(context, logoUrl);
    let pending = images.get(key);
    if (!pending) {
      pending = transport
        .call(relativeV1Path(logoUrl), {
          headers: { "X-Danil-Session": context, Accept: "image/png,image/jpeg,image/webp" },
          cache: /[?&]v=[1-9][0-9]*/.test(logoUrl) ? "default" : "no-store",
        })
        .then(async (response) => {
          const blob = await response.blob();
          const mime = (blob.type || response.headers.get("content-type") || "").split(";")[0]?.trim().toLowerCase() ?? "";
          if (!ALLOWED_LOGO_TYPES.has(mime) || blob.size <= 0 || blob.size > MAX_LOGO_BYTES) return null;
          return imagenInerte(await blobToDataUrl(blob.type === mime ? blob : new Blob([blob], { type: mime })));
        })
        .catch((error) => {
          if (error instanceof EdgeError && error.status === 404) return null;
          images.delete(key);
          return null;
        });
      images.set(key, pending);
    }
    return pending;
  }

  return {
    async read(workspace, kind, context) {
      if (kind !== "logo") return undefined;
      const ctx = context ?? resolveContext();
      if (!ctx || !workspace) return undefined;
      if (options?.viewing && options.viewing() !== ctx) return undefined;
      const immediateAcc = options?.accountOf?.(ctx, workspace) ?? null;
      const immediateHit = freshMutation(ctx, workspace, immediateAcc);
      if (immediateHit) return immediateHit.logoUrl ? fetchLogoImage(ctx, immediateHit.logoUrl) : null;
      const knownAccount = immediateAcc ?? (await resolveKnownAccountId(ctx, workspace));
      if (knownAccount) {
        const accHit = freshMutation(ctx, knownAccount);
        if (accHit) return accHit.logoUrl ? fetchLogoImage(ctx, accHit.logoUrl) : null;
      } else if (options?.catalogWorkspaces) {
        const railRows = options.catalogWorkspaces(ctx);
        if (railRows !== null && !railRows.some((row) => row.id === workspace || row.account === workspace)) return undefined;
      }
      const map = await catalogCache.list(ctx);
      const entry = map?.get(workspace) ?? (knownAccount ? map?.get(knownAccount) : undefined);
      if (!entry) return undefined;
      return entry.logoUrl ? fetchLogoImage(ctx, entry.logoUrl) : null;
    },
    setting: () => Promise.resolve(null),
    async put(workspace, kind, image, context) {
      if (kind !== "logo") return false;
      const ctx = context ?? resolveContext();
      const entry = ctx && workspace ? await resolveWritableTarget(ctx, workspace) : null;
      if (!ctx || !workspace || !entry) return false;
      const mime = image.type.split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_LOGO_TYPES.has(mime) || image.size <= 0 || image.size > MAX_LOGO_BYTES) throw new Error("invalid_logo_image");
      const response = await transport.mutation(relativeV1Path(workspaceAssetPath(entry.accountId, "logo")), {
        method: "PUT",
        headers: { "X-Danil-Session": ctx, "Content-Type": mime },
        body: image,
      });
      const body = (await response.json().catch(() => null)) as { logo_url?: unknown; logo_version?: unknown } | null;
      const nextUrl = typeof body?.logo_url === "string" ? body.logo_url : null;
      const nextVersion = typeof body?.logo_version === "number" ? body.logo_version : entry.logoVersion + 1;
      return recordMutation(ctx, workspace, entry, nextUrl, nextVersion);
    },
    async remove(workspace, kind, context) {
      if (kind !== "logo") return false;
      const ctx = context ?? resolveContext();
      const entry = ctx && workspace ? await resolveWritableTarget(ctx, workspace) : null;
      if (!ctx || !workspace || !entry) return false;
      await transport.mutation(relativeV1Path(workspaceAssetPath(entry.accountId, "logo")), {
        method: "DELETE",
        headers: { "X-Danil-Session": ctx },
      });
      return recordMutation(ctx, workspace, entry, null, entry.logoVersion + 1);
    },
    forget(context) {
      catalogCache.forget(context);
      if (context) mutated.delete(context);
      else mutated.clear();
    },
  };
}

type DeskSend = (context: string, method: string, path: string, body?: unknown) => Promise<{ status: number; body?: unknown }>;

/**
 * En Desk, `danil_edge_fetch` lleva `desk_bearer` y `Accept: application/json` en Rust.
 * `GET /v1/workspaces/:id/logo?v=N` responde `{ data_url, logo_version, ... }` desde la misma
 * caché y bucket R2 que usa la web.
 */
export function deskEdgeWorkspaceAssets(
  send: DeskSend,
  resolveContext?: () => string | null,
  options?: DeskEdgeWorkspaceAssetsOptions,
): WorkspaceAssetsSource {
  const catalogCache = createCatalogCache({
    now: options?.now ?? Date.now,
    ttlMs: options?.catalogTtlMs ?? WORKSPACE_ASSETS_CATALOG_TTL_MS,
    fetchPage: async (context, cursor) => {
      const reply = await send(context, "GET", workspacesPagePath(cursor));
      const blocked = Boolean((reply as { empty_reason?: unknown }).empty_reason);
      return reply.status === 200 && !blocked ? ((reply.body ?? null) as { items?: unknown; next_cursor?: unknown } | null) : null;
    },
  });
  const images = new Map<string, Promise<string | null>>();

  function fetchLogoDataUrl(context: string, logoUrl: string): Promise<string | null> {
    const key = versionedCacheKey(context, logoUrl);
    let pending = images.get(key);
    if (!pending) {
      pending = send(context, "GET", logoUrl)
        .then((reply) => {
          if (reply.status === 404) return null;
          if (reply.status !== 200) { images.delete(key); return null; }
          const body = reply.body as { data_url?: unknown } | null | undefined;
          const url = typeof body?.data_url === "string" ? imagenInerte(body.data_url) : null;
          if (!url) images.delete(key);
          return url;
        })
        .catch(() => { images.delete(key); return null; });
      images.set(key, pending);
    }
    return pending;
  }

  return {
    async read(workspace, kind, context) {
      if (kind !== "logo") return undefined;
      const ctx = context ?? resolveContext?.() ?? null;
      if (!ctx) return undefined;
      const entry = (await catalogCache.list(ctx))?.get(workspace);
      if (!entry) return undefined;
      return entry.logoUrl ? fetchLogoDataUrl(ctx, entry.logoUrl) : null;
    },
    setting: () => Promise.resolve(null),
    put: () => Promise.resolve(false),
    remove: () => Promise.resolve(false),
    forget: (context) => catalogCache.forget(context),
  };
}
