import { destinoAbrible, internalTaskLink, localFilePath, loopbackPort } from "@danil/chat";
import type { TreeFolder } from "@danil/protocol";
import type { FileKind } from "./fileKinds.ts";

/**
 * La ruta de Expo Router codifica las tareas sin carpeta como `"_"` (`openTask`).
 * El motor espera `""` en `project` para una tarea sin carpeta.
 */
export const normalizeTaskFolder = (folder: string | null | undefined): string =>
  !folder || folder === "_" ? "" : folder;

/** Codifica `folder` para parámetros de ruta en Expo Router (`""` → `"_"`). */
export const routeTaskFolder = (folder: string | null | undefined): string =>
  normalizeTaskFolder(folder) || "_";

/** Contexto mínimo de una tarea para resolver enlaces en Markdown. */
export type MarkdownLinkScope = {
  hostId: string;
  hostKind: string;
  workspace: string;
  folder: string;
  session: string;
};

/** Destino resuelto de un enlace dentro del chat móvil. */
export type MarkdownLinkAction =
  | { kind: "task_other_workspace" }
  | { kind: "task"; host: string; workspace: string; folder: string; id: string }
  | { kind: "file"; params: { host: string; workspace: string; folder: string; id: string; path: string; from: "chat" } }
  | { kind: "loopback"; port: number }
  | { kind: "url"; url: string };

/**
 * Resuelve qué acción abre un enlace Markdown del chat móvil, alineado con el
 * escritorio (`packages/ui/src/markdown-components.tsx`): tarea interna, ruta
 * de archivo local en la máquina, puerto `localhost` por túnel o URL externa.
 */
export function resolveMarkdownLink(href: string, scope: MarkdownLinkScope | null): MarkdownLinkAction | null {
  const task = internalTaskLink(href);
  if (task && scope) {
    if (task.workspace !== scope.workspace) return { kind: "task_other_workspace" };
    return { kind: "task", host: scope.hostId, workspace: task.workspace, folder: task.folder, id: task.task };
  }
  const local = localFilePath(href);
  if (local && scope) {
    return {
      kind: "file",
      params: {
        host: scope.hostId,
        workspace: scope.workspace,
        folder: routeTaskFolder(scope.folder),
        id: scope.session,
        path: local,
        from: "chat",
      },
    };
  }
  const target = destinoAbrible(href);
  // En el teléfono, `localhost` nunca es la máquina de la tarea: abierto tal cual no lleva a nada.
  const port = scope && scope.hostKind === "computer" ? loopbackPort(target) : null;
  if (port) return { kind: "loopback", port };
  if (target) return { kind: "url", url: target };
  return null;
}

/**
 * Si un PDF no vino inline entero (`tree_show` / `preview_file` devolvió `binary`,
 * sin `pdf` o truncado), debe leerse por partes (`treeBytes` / `looseFileBytes`).
 */
export function needsPdfFallback(kind: FileKind, content: PreviewBody): boolean {
  if (kind !== "pdf") return false;
  return !(content.kind === "pdf" && typeof content.pdf === "string" && content.pdf.length > 0 && !content.truncated);
}

/** Pasos discretos de zoom para el visor de PDF en móvil. */
export const PDF_ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;

export function nextPdfZoom(current: number, direction: -1 | 1): number {
  const idx = PDF_ZOOM_STEPS.reduce(
    (best, step, i) => (Math.abs(step - current) < Math.abs(PDF_ZOOM_STEPS[best]! - current) ? i : best),
    0,
  );
  const next = Math.min(PDF_ZOOM_STEPS.length - 1, Math.max(0, idx + direction));
  return PDF_ZOOM_STEPS[next]!;
}

/** Acota la escala de render del lienzo para no exceder la memoria de canvas en Safari móvil. */
export function clampPdfCanvasScale(pageWidth: number, pageHeight: number, desiredScale: number, maxDimension = 4096): number {
  if (pageWidth <= 0 || pageHeight <= 0 || desiredScale <= 0) return 1;
  const maxByDim = maxDimension / Math.max(pageWidth, pageHeight);
  return Math.min(desiredScale, Math.max(0.25, maxByDim));
}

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
