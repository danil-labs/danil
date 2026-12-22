import { writeSessionCopy } from "../../../../packages/ui/src/lib/session-copies.ts";
import type { Frase, ProviderInfo, ProviderModels } from "@danil/protocol";
import type { Surface } from "@danil/tasks";

/**
 * Caché persistente por `(contexto/org, workspace, máquina)` del catálogo del
 * compositor móvil (`providers`, `surfaces` y `models`). Permite hidratar la
 * cuenta real cuando la VM está detenida y evitar bloquear envíos sin evidencia
 * viva del motor. Sin React Native: se prueba en Node.
 */
export type CachedComposerCatalog = {
  providers?: ProviderInfo[];
  surfaces?: Surface<Frase>[];
  models?: Record<string, ProviderModels>;
  savedAt: number;
};

const STORAGE_KEY = "danil.mobile.composer.catalog.v1";
const MAX_ENTRIES = 32;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

let memory: Record<string, CachedComposerCatalog> | null = null;

function readStore(): Record<string, CachedComposerCatalog> {
  if (memory) return memory;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        memory = parsed as Record<string, CachedComposerCatalog>;
        return memory;
      }
    }
  } catch {
    // Sin almacenamiento disponible (modo privado o cuota llena): degradar a memoria.
  }
  memory = {};
  return memory;
}

function writeStore(next: Record<string, CachedComposerCatalog>) {
  const entries = Object.entries(next).sort((a, b) => (b[1]?.savedAt ?? 0) - (a[1]?.savedAt ?? 0));
  const bounded: Record<string, CachedComposerCatalog> = {};
  for (const [key, value] of entries.slice(0, MAX_ENTRIES)) bounded[key] = value;
  memory = bounded;
  try {
    if (typeof localStorage !== "undefined") writeSessionCopy(STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Best-effort en almacenamiento del navegador.
  }
}

export function composerCatalogKey(hostId: string, workspace: string, context?: string | null): string {
  return `${context ?? ""}\0${workspace}\0${hostId}`;
}

export function readComposerCatalog(
  hostId: string,
  workspace: string,
  context?: string | null,
  now = Date.now(),
): CachedComposerCatalog | null {
  if (!hostId || !workspace) return null;
  const store = readStore();
  const key = composerCatalogKey(hostId, workspace, context);
  const entry = store[key];
  if (!entry || typeof entry.savedAt !== "number") return null;
  if (now - entry.savedAt > TTL_MS) return null;
  return entry;
}

function updateEntry(
  hostId: string,
  workspace: string,
  context: string | null | undefined,
  mutate: (prev: CachedComposerCatalog) => CachedComposerCatalog,
  now = Date.now(),
) {
  if (!hostId || !workspace) return;
  const store = { ...readStore() };
  const key = composerCatalogKey(hostId, workspace, context);
  const prev = store[key] ?? { savedAt: now };
  store[key] = mutate({ ...prev, savedAt: now });
  writeStore(store);
}

export function rememberComposerProviders(
  hostId: string,
  workspace: string,
  providers: ProviderInfo[],
  context?: string | null,
  now = Date.now(),
) {
  updateEntry(hostId, workspace, context, (prev) => ({ ...prev, providers }), now);
}

export function rememberComposerSurfaces(
  hostId: string,
  workspace: string,
  surfaces: Surface<Frase>[],
  context?: string | null,
  now = Date.now(),
) {
  updateEntry(hostId, workspace, context, (prev) => ({ ...prev, surfaces }), now);
}

export function rememberComposerModels(
  hostId: string,
  workspace: string,
  provider: string,
  models: ProviderModels,
  context?: string | null,
  now = Date.now(),
) {
  if (!provider) return;
  updateEntry(
    hostId,
    workspace,
    context,
    (prev) => ({ ...prev, models: { ...(prev.models ?? {}), [provider]: models } }),
    now,
  );
}

export function clearComposerCatalogScope(context?: string | null) {
  const prefix = `${context ?? ""}\u0000`;
  const store = { ...readStore() };
  let changed = false;
  for (const key of Object.keys(store)) {
    if (key.startsWith(prefix)) {
      delete store[key];
      changed = true;
    }
  }
  if (changed) writeStore(store);
}

export function clearComposerCatalogCache() {
  memory = {};
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Best-effort.
  }
}
