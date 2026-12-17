import assert from "node:assert/strict";
import test from "node:test";
import { looseFileBytes, treeBytes } from "../src/lib/engine.ts";
import {
  PDF_ZOOM_STEPS,
  baseName,
  bytesOf,
  bytesOfDataUrl,
  clampPdfCanvasScale,
  imageFileName,
  listDir,
  needsPdfFallback,
  nextPdfZoom,
  normalizeTaskFolder,
  parentOf,
  resolveMarkdownLink,
  routeTaskFolder,
} from "../src/lib/files.ts";
import type { Host } from "../src/lib/hosts.ts";
import {
  isCrossOriginUrl,
  isIosWeb,
  isStandalonePwa,
  needsFreshGestureAfterAsync,
  saveFile,
  saveUrl,
  type AnchorLike,
  type SaveEnv,
} from "../src/ui/files/share.ts";

const paths = ["README.md", "src/main.ts", "src/ui/App.tsx", "src/ui/b.tsx", "docs/guia.md", "node_modules/x/index.js"];
const folders = [{ path: "empty", repo: false }, { path: "node_modules", repo: false, ignored: true }];

test("la raíz junta carpetas y archivos, sin las ignoradas, y con las carpetas vacías", () => {
  assert.deepEqual(listDir(paths, folders, ""), { dirs: ["docs", "empty", "src"], files: ["README.md"] });
});

test("un prefijo parecido no cuenta como carpeta", () => {
  assert.deepEqual(listDir(["srcs/a.ts", "src/b.ts"], [], "src"), { dirs: [], files: ["b.ts"] });
});

test("nombres de ruta", () => {
  assert.equal(baseName("a/b/c.ts"), "c.ts");
  assert.equal(baseName("c.ts"), "c.ts");
  assert.equal(parentOf("a/b"), "a");
  assert.equal(parentOf("a"), "");
});

test("bytesOf da los bytes de lo que llegó entero y nada si vino truncado o sin cuerpo", () => {
  const png = bytesOf({ kind: "image", data_url: "data:image/png;base64,iVBORw==", truncated: false });
  assert.equal(png?.mime, "image/png");
  assert.deepEqual([...png!.bytes], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(bytesOf({ kind: "pdf", pdf: "JVBERg==", truncated: false })?.mime, "application/pdf");
  assert.equal(new TextDecoder().decode(bytesOf({ kind: "text", text: "hola", truncated: false })!.bytes), "hola");
  assert.equal(bytesOf({ kind: "text", text: "hola", truncated: true }), null);
  assert.equal(bytesOf({ kind: "binary", truncated: false }), null);
});

test("bytesOfDataUrl lee base64, parámetros y texto plano", () => {
  assert.equal(bytesOfDataUrl("data:text/plain;charset=utf-8;base64,aG9sYQ==")?.mime, "text/plain");
  assert.equal(new TextDecoder().decode(bytesOfDataUrl("data:text/plain,hola%20mundo")!.bytes), "hola mundo");
  assert.equal(bytesOfDataUrl("https://x/y.png"), null);
});

test("imageFileName pone la extensión del tipo y limpia el nombre", () => {
  assert.equal(imageFileName("Mi gráfica", "image/jpeg", "Imagen"), "Mi gráfica.jpg");
  assert.equal(imageFileName(undefined, "image/svg+xml", "Image"), "Image.svg");
  assert.equal(imageFileName("a/b:c.png", "image/png", "Image"), "a b c.png");
});

test("normalizeTaskFolder y routeTaskFolder convierten el centinela '_' de tareas sin carpeta", () => {
  assert.equal(normalizeTaskFolder("_"), "");
  assert.equal(normalizeTaskFolder(""), "");
  assert.equal(normalizeTaskFolder(undefined), "");
  assert.equal(normalizeTaskFolder(null), "");
  assert.equal(normalizeTaskFolder("proj_abc"), "proj_abc");

  assert.equal(routeTaskFolder(""), "_");
  assert.equal(routeTaskFolder("_"), "_");
  assert.equal(routeTaskFolder(undefined), "_");
  assert.equal(routeTaskFolder("proj_abc"), "proj_abc");
});

test("resolveMarkdownLink abre archivos locales del chat y normaliza tareas sin carpeta", () => {
  const folderlessScope = { hostId: "mch_1", hostKind: "computer", workspace: "ws_1", folder: "", session: "ses_1" };
  assert.deepEqual(resolveMarkdownLink("/workspace/docs/mi%20reporte.pdf", folderlessScope), {
    kind: "file",
    params: {
      host: "mch_1",
      workspace: "ws_1",
      folder: "_",
      id: "ses_1",
      path: "/workspace/docs/mi reporte.pdf",
      from: "chat",
    },
  });

  const folderScope = { ...folderlessScope, folder: "proj_9" };
  assert.deepEqual(resolveMarkdownLink("/C:/docs/spec.pdf", folderScope), {
    kind: "file",
    params: {
      host: "mch_1",
      workspace: "ws_1",
      folder: "proj_9",
      id: "ses_1",
      path: "C:/docs/spec.pdf",
      from: "chat",
    },
  });

  assert.equal(resolveMarkdownLink("/workspace/a.pdf", null), null);
  assert.deepEqual(resolveMarkdownLink("https://example.com/guia", folderlessScope), { kind: "url", url: "https://example.com/guia" });
  assert.deepEqual(resolveMarkdownLink("http://localhost:5173", folderlessScope), { kind: "loopback", port: 5173 });
  assert.deepEqual(
    resolveMarkdownLink("danil://task?workspace=ws_1&folder=proj_9&task=ses_2", folderScope),
    { kind: "task", host: "mch_1", workspace: "ws_1", folder: "proj_9", id: "ses_2" },
  );
  assert.deepEqual(
    resolveMarkdownLink("danil://task?workspace=ws_other&folder=proj_9&task=ses_2", folderScope),
    { kind: "task_other_workspace" },
  );
});

function fakeDom(extra: Partial<SaveEnv> = {}) {
  const anchors: (AnchorLike & { clicked: boolean; removed: boolean })[] = [];
  const revoked: string[] = [];
  const scheduled: (() => void)[] = [];
  let seq = 0;
  const env: SaveEnv = {
    window: { location: { origin: "https://app.danil.ai" }, matchMedia: () => ({ matches: false }) },
    navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0" },
    document: {
      createElement: () => {
        const el: AnchorLike & { clicked: boolean; removed: boolean } = {
          href: "",
          download: "",
          rel: "",
          target: "",
          clicked: false,
          removed: false,
          click() {
            this.clicked = true;
          },
          remove() {
            this.removed = true;
          },
        };
        anchors.push(el);
        return el;
      },
      body: { append: () => {} },
    },
    URL: {
      createObjectURL: () => `blob:https://app.danil.ai/${++seq}`,
      revokeObjectURL: (url) => {
        revoked.push(url);
      },
    },
    scheduleRevoke: (fn) => {
      scheduled.push(fn);
    },
    ...extra,
  };
  return { env, anchors, revoked, scheduled };
}

test("share.ts: NotAllowedError tras fetch asíncrono pide toque fresco en vez de disparar a.click()", async () => {
  const { env, anchors } = fakeDom({
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      canShare: () => true,
      share: async () => {
        throw new DOMException("user gesture expired", "NotAllowedError");
      },
    },
  });
  const outcome = await saveFile("reporte.pdf", new Uint8Array([1, 2, 3]), "application/pdf", { fromAsync: true, env });
  assert.equal(outcome, "needs_gesture");
  assert.equal(anchors.length, 0);
});

test("share.ts: AbortError al cerrar la hoja nativa devuelve cancelled sin caer a descarga", async () => {
  const { env, anchors } = fakeDom({
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      canShare: () => true,
      share: async () => {
        throw new DOMException("cancelled", "AbortError");
      },
    },
  });
  const outcome = await saveFile("foto.png", new Uint8Array([1, 2]), "image/png", { fromAsync: false, env });
  assert.equal(outcome, "cancelled");
  assert.equal(anchors.length, 0);
});

test("share.ts: iOS PWA standalone exige toque fresco tras async y descarga seguro con target=_blank al tocar", async () => {
  const { env, anchors, revoked, scheduled } = fakeDom({
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      standalone: true,
    },
  });
  assert.equal(isStandalonePwa(env), true);
  assert.equal(isIosWeb(env), true);
  assert.equal(needsFreshGestureAfterAsync(env), true);

  assert.equal(
    await saveFile("archivo.bin", new Uint8Array([9, 8]), "application/octet-stream", { fromAsync: true, env }),
    "needs_gesture",
  );
  assert.equal(anchors.length, 0);

  assert.equal(
    await saveFile("archivo.bin", new Uint8Array([9, 8]), "application/octet-stream", { fromAsync: false, env }),
    "saved",
  );
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0]!.clicked, true);
  assert.equal(anchors[0]!.download, "archivo.bin");
  assert.equal(anchors[0]!.target, "_blank");
  assert.equal(anchors[0]!.rel, "noopener noreferrer");
  for (const fn of scheduled) fn();
  assert.equal(revoked.length, 1);
});

test("share.ts: saveUrl protege URLs cross-origin de S3 en PWA móvil y escritorio", async () => {
  const s3Url = "https://uploads.s3.us-east-1.amazonaws.com/bucket/video.mp4?X-Amz-Signature=abc";
  const androidPwa = fakeDom({
    navigator: { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile" },
    window: { location: { origin: "https://app.danil.ai" }, matchMedia: (q) => ({ matches: q.includes("standalone") }) },
  });
  assert.equal(isCrossOriginUrl(s3Url, androidPwa.env), true);
  assert.equal(await saveUrl(s3Url, "video.mp4", { fromAsync: true, env: androidPwa.env }), "needs_gesture");
  assert.equal(androidPwa.anchors.length, 0);

  // Toque fresco abre en target=_blank con rel=noopener noreferrer para no secuestrar la PWA.
  assert.equal(await saveUrl(s3Url, "video.mp4", { fromAsync: false, env: androidPwa.env }), "saved");
  assert.equal(androidPwa.anchors[0]!.target, "_blank");
  assert.equal(androidPwa.anchors[0]!.rel, "noopener noreferrer");
  assert.equal(androidPwa.anchors[0]!.clicked, true);

  // URL inválida o entorno sin document no se tragan en silencio.
  await assert.rejects(() => saveUrl("javascript:alert(1)", "x.txt", { env: androidPwa.env }), /invalid_download_url/);
  await assert.rejects(
    () => saveFile("x.txt", new Uint8Array([1]), "text/plain", { env: { navigator: {}, document: undefined, URL: undefined } }),
    /download_unavailable/,
  );
});

test("PDF fallback, zoom y límite de escala de lienzo", () => {
  assert.equal(needsPdfFallback("pdf", { kind: "pdf", pdf: "JVBERg==", truncated: false }), false);
  assert.equal(needsPdfFallback("pdf", { kind: "pdf", pdf: "JVBERg==", truncated: true }), true);
  assert.equal(needsPdfFallback("pdf", { kind: "pdf", pdf: null, truncated: false }), true);
  assert.equal(needsPdfFallback("pdf", { kind: "binary", truncated: false }), true);
  assert.equal(needsPdfFallback("text", { kind: "binary", truncated: false }), false);

  assert.equal(nextPdfZoom(1, 1), 1.25);
  assert.equal(nextPdfZoom(1, -1), 0.75);
  assert.equal(nextPdfZoom(PDF_ZOOM_STEPS[0], -1), PDF_ZOOM_STEPS[0]);
  assert.equal(nextPdfZoom(PDF_ZOOM_STEPS[PDF_ZOOM_STEPS.length - 1]!, 1), PDF_ZOOM_STEPS[PDF_ZOOM_STEPS.length - 1]);

  assert.equal(clampPdfCanvasScale(600, 800, 2), 2);
  assert.ok(clampPdfCanvasScale(2000, 3000, 4, 4096) * 3000 <= 4096.01);
});

test("looseFileBytes y treeBytes envían project normalizado ('') y reportan progreso para PDF/media sueltos", async () => {
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  const host = {
    async call(command: string, _workspace: string | null, args: Record<string, unknown>) {
      calls.push({ command, args });
      if (command === "file_read_part" || command === "attachment_read_part" || command === "tree_read_part") {
        const mime = command === "attachment_read_part" ? "audio/mpeg" : "application/pdf";
        return {
          value: { data: btoa("hello"), eof: true, total: 5, revision: "r1", mime },
          cachedAt: null,
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
  } as unknown as Host;

  const looseProgress: [number, number][] = [];
  const folder = normalizeTaskFolder("_");
  const pdf = await looseFileBytes(host, "ws_1", folder, "ses_1", "/tmp/big.pdf", (done, total) => {
    looseProgress.push([done, total]);
  });
  assert.equal(pdf.mime, "application/pdf");
  assert.equal(new TextDecoder().decode(pdf.bytes), "hello");
  assert.deepEqual(looseProgress, [[5, 5]]);
  assert.equal(calls[0]!.command, "file_read_part");
  assert.equal(calls[0]!.args.project, "");

  const audio = await looseFileBytes(host, "ws_1", folder, "ses_1", "entradas/nota.mp3");
  assert.equal(audio.mime, "audio/mpeg");
  assert.equal(calls[1]!.command, "attachment_read_part");
  assert.equal(calls[1]!.args.project, "");

  const treeProgress: [number, number][] = [];
  const treeFile = await treeBytes(host, "ws_1", folder, "ses_1", "worktree", "docs/manual.pdf", (done, total) => {
    treeProgress.push([done, total]);
  });
  assert.equal(new TextDecoder().decode(treeFile.bytes), "hello");
  assert.deepEqual(treeProgress, [[5, 5]]);
  assert.equal(calls[2]!.command, "tree_read_part");
  assert.equal(calls[2]!.args.project, "");
});
