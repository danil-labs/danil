import { COPY_LIMITS, copyKey, copyText, type CopyLimits, type CopyMeta, type CopyScope, findCopy, overflow, replacedBy, type StoredCopy } from "../model/offline-copy.ts";
import type { Session } from "../model/transcript-types.ts";
import { OFFLINE_COPIES_DB } from "../../../../session/src/session-storage.ts";
import { sessionCopiesSealed } from "../../../../ui/src/lib/session-copies.ts";

/** Dónde viven las copias: IndexedDB en la ventana y en la web, memoria si no hay. */
export type CopyBackend = {
  all(): Promise<StoredCopy[]>;
  get(key: string): Promise<StoredCopy | null>;
  put(copy: StoredCopy): Promise<void>;
  remove(keys: readonly string[]): Promise<void>;
};

export function memoryBackend(): CopyBackend {
  const rows = new Map<string, StoredCopy>();
  return {
    all: async () => [...rows.values()],
    get: async (key) => rows.get(key) ?? null,
    put: async (copy) => { rows.set(copy.key, copy); },
    remove: async (keys) => { for (const key of keys) rows.delete(key); },
  };
}

const STORE = "copies";

function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** `null` donde no hay IndexedDB (Node, un navegador que lo bloquea). */
export function indexedDbBackend(factory: IDBFactory | undefined = globalThis.indexedDB): CopyBackend | null {
  if (!factory) return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = () => {
    db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(OFFLINE_COPIES_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "key" });
      };
      request.onsuccess = () => {
        // Cerrar sesión, aquí o en otra pestaña, borra la base: soltarla lo deja terminar; si la sesión sigue, se reabre.
        request.result.onversionchange = () => { request.result.close(); db = null; };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
    return db;
  };
  const store = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);
  return {
    all: async () => (await done((await store("readonly")).getAll())) as StoredCopy[],
    get: async (key) => ((await done((await store("readonly")).get(key))) as StoredCopy | undefined) ?? null,
    put: async (copy) => { if (sessionCopiesSealed()) return; await done((await store("readwrite")).put(copy)); },
    remove: async (keys) => {
      if (!keys.length) return;
      const target = await store("readwrite");
      await Promise.all(keys.map((key) => done(target.delete(key))));
    },
  };
}

let shared: CopyBackend | null = null;
const defaultBackend = () => (shared ??= indexedDbBackend() ?? memoryBackend());

const metaOf = ({ session: _session, ...meta }: StoredCopy): CopyMeta => meta;

export type OfflineCopies = ReturnType<typeof createOfflineCopies>;

/**
 * Las copias recientes, acotadas: 12 por workspace y contexto, 5 MB en total y
 * las más usadas primero. Guardar o leer nunca falla hacia quien llama: una
 * copia que no se pudo escribir solo es una copia menos.
 */
export function createOfflineCopies(options: { backend?: CopyBackend; now?: () => number; limits?: CopyLimits } = {}) {
  const backend = options.backend ?? defaultBackend();
  const now = options.now ?? Date.now;
  const limits = options.limits ?? COPY_LIMITS;
  let index: Promise<Map<string, CopyMeta>> | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const ready = () => (index ??= backend.all().then(
    (rows) => new Map(rows.map((row) => [row.key, metaOf(row)])),
    () => new Map<string, CopyMeta>(),
  ));
  const serial = <T>(work: () => Promise<T>) => {
    const next = writes.then(work, work);
    writes = next.catch(() => {});
    return next;
  };
  const drop = async (metas: Map<string, CopyMeta>, keys: string[]) => {
    if (!keys.length) return;
    for (const key of keys) metas.delete(key);
    await backend.remove(keys).catch(() => {});
  };

  async function save(scope: CopyScope, machine: string, project: string, session: Session): Promise<boolean> {
    const text = copyText(session, limits);
    if (text === null) return false;
    return serial(async () => {
      const metas = await ready();
      const at = now();
      const copy: StoredCopy = { ...scope, key: copyKey(scope, machine), machine, project, savedAt: at, usedAt: at, bytes: text.length, session: text };
      if (copy.bytes > limits.totalBytes) return false;
      try {
        await backend.put(copy);
      } catch {
        return false;
      }
      metas.set(copy.key, metaOf(copy));
      await drop(metas, [...replacedBy(metas.values(), copy), ...overflow(metas.values(), limits)]);
      return metas.has(copy.key);
    });
  }

  /** La copia de esa tarea, marcada como usada ahora. */
  async function load(scope: CopyScope, machine: string | null): Promise<StoredCopy | null> {
    const metas = await ready();
    const meta = findCopy(metas.values(), scope, machine);
    if (!meta) return null;
    const copy = await backend.get(meta.key).catch(() => null);
    if (!copy) {
      metas.delete(meta.key);
      return null;
    }
    const used = { ...copy, usedAt: now() };
    metas.set(used.key, metaOf(used));
    // Una copia más nueva guardada mientras tanto gana: solo se toca la hora de uso de esta.
    void serial(async () => { if (metas.get(used.key)?.savedAt === used.savedAt) await backend.put(used); }).catch(() => {});
    return used;
  }

  return { ready: () => ready().then(() => {}), save, load, settled: () => writes.then(() => {}),
    list: async () => [...(await ready()).values()] };
}
