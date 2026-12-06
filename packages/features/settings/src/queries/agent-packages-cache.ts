/**
 * La última lectura buena del catálogo `.agents/` de cada (contexto, workspace), guardada en el
 * navegador: al volver, el riel y el chat pintan los agentes y sus caras sin esperar al borde, y la
 * relectura (en reposo, `agent-packages-controller.ts`) no pide ningún archivo si el `commit` no cambió.
 * Sin almacenamiento (Node, un navegador que lo bloquea) no guarda nada: se lee como antes.
 */
import type { CatalogSnapshot } from "./agent-packages.ts";

export type CatalogCache = {
  read(key: string): CatalogSnapshot | null;
  write(key: string, snapshot: CatalogSnapshot): void;
};

const PREFIX = "danil.agents.catalog.v1:";
/** Un árbol enorme no se guarda: el almacenamiento es de toda la página. */
const MAX_CHARS = 200_000;

type Store = Pick<Storage, "getItem" | "setItem">;

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Lo guardado, si tiene la forma de `CatalogSnapshot`; cualquier otra cosa es «no hay». */
export function parseSnapshot(raw: string | null): CatalogSnapshot | null {
  if (!raw) return null;
  try {
    const v = record(JSON.parse(raw));
    if (!v || !(v.commit === null || typeof v.commit === "string") || !Array.isArray(v.files)) return null;
    const files = v.files.flatMap((f) => {
      const row = record(f);
      return row && typeof row.path === "string" && typeof row.oid === "string" ? [{ path: row.path, oid: row.oid }] : [];
    });
    const m = record(v.manifest);
    const manifest = m && typeof m.oid === "string" && typeof m.text === "string" ? { oid: m.oid, text: m.text } : null;
    const icons: CatalogSnapshot["icons"] = {};
    for (const [name, entry] of Object.entries(record(v.icons) ?? {})) {
      const e = record(entry);
      if (e && typeof e.oid === "string" && (e.icon === null || typeof e.icon === "string")) icons[name] = { oid: e.oid, icon: e.icon as string | null };
    }
    return { commit: v.commit as string | null, files, manifest, icons };
  } catch {
    return null;
  }
}

function defaultStore(): Store | null {
  try {
    return (globalThis as { localStorage?: Store }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function storageCatalogCache(store: Store | null = defaultStore()): CatalogCache {
  const slot = (key: string) => `${PREFIX}${key.replace("\u0000", ":")}`;
  return {
    read(key) {
      try {
        return parseSnapshot(store?.getItem(slot(key)) ?? null);
      } catch {
        return null;
      }
    },
    write(key, snapshot) {
      try {
        const text = JSON.stringify(snapshot);
        if (text.length <= MAX_CHARS) store?.setItem(slot(key), text);
      } catch {
        // Cuota llena o almacenamiento bloqueado: la próxima carga lee del borde.
      }
    },
  };
}
