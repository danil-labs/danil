import type { TreeFolder } from "@terminus/protocol";

/** Lo que hay dentro de una carpeta de un árbol: sus subcarpetas y sus archivos, ordenados por nombre. */
export type DirListing = { dirs: string[]; files: string[] };

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/**
 * `dir` es la ruta de la carpeta sin barra final (`""` es la raíz). Las carpetas
 * salen de las rutas de los archivos y de `folders`, para no perder las vacías;
 * las ignoradas (`node_modules`, `.git`) no se enseñan.
 */
export function listDir(paths: readonly string[], folders: readonly TreeFolder[], dir: string): DirListing {
  const prefix = dir ? `${dir}/` : "";
  const ignored = folders.filter((folder) => folder.ignored).map((folder) => folder.path);
  const hidden = (path: string) => ignored.some((skip) => path === skip || path.startsWith(`${skip}/`));
  const dirs = new Set<string>();
  const files: string[] = [];
  for (const path of paths) {
    if (!path.startsWith(prefix) || hidden(path)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) files.push(rest);
    else dirs.add(rest.slice(0, slash));
  }
  for (const folder of folders) {
    if (folder.ignored || !folder.path.startsWith(prefix)) continue;
    const rest = folder.path.slice(prefix.length);
    if (!rest) continue;
    dirs.add(rest.split("/")[0]!);
  }
  return { dirs: [...dirs].sort(byName), files: files.sort(byName) };
}

/** `a/b/c.ts` → `c.ts`. */
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** `a/b` → `a`; `a` → `""`. */
export const parentOf = (dir: string) => dir.slice(0, Math.max(0, dir.lastIndexOf("/")));

/** Lo que trae `preview_file` o `tree_show`: el cuerpo, si cupo, en una de sus formas. */
export type PreviewBody = { kind?: string; truncated?: boolean; pdf?: string | null; data_url?: string | null; text?: string | null };

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Un `data:` a bytes y su tipo; `null` si no lo es. */
export function bytesOfDataUrl(url: string): { bytes: Uint8Array; mime: string } | null {
  const data = url.match(/^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/s);
  if (!data) return null;
  try {
    return { bytes: data[3] ? decode(data[4]) : new TextEncoder().encode(decodeURIComponent(data[4])), mime: data[1] || "application/octet-stream" };
  } catch {
    return null;
  }
}

/** Los bytes de lo que llegó entero por `preview_file`; truncado o sin cuerpo no hay. */
export function bytesOf(content: PreviewBody): { bytes: Uint8Array; mime: string } | null {
  if (content.truncated) return null;
  if (content.pdf) return { bytes: decode(content.pdf), mime: "application/pdf" };
  const data = content.data_url ? bytesOfDataUrl(content.data_url) : null;
  if (data) return data;
  if ((content.kind === "text" || content.kind === "html") && typeof content.text === "string") {
    return { bytes: new TextEncoder().encode(content.text), mime: content.kind === "html" ? "text/html" : "text/plain" };
  }
  return null;
}

/** Un nombre de archivo para una imagen que solo trae su `data:`: el texto alternativo y la extensión del tipo. */
export function imageFileName(alt: string | undefined, mime: string, fallback: string): string {
  const base = (alt?.trim() || fallback).replace(/[\\/:*?"<>|]+/g, " ").trim() || fallback;
  const ext = (mime.split("/")[1] ?? "png").replace("jpeg", "jpg").replace(/\+.*$/, "");
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.${ext}`;
}
