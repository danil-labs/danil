import { RADIUS, TEXT } from "@danil/design";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { WEB_BASE } from "../../lib/alpha-mode";
import { BUILD_WEB_BASE } from "../../lib/expoBuildEnv";
import { PDF_ZOOM_STEPS, clampPdfCanvasScale, nextPdfZoom } from "../../lib/files";
import { t } from "../../lib/i18n";
import { useTheme } from "../theme";

/**
 * El worker de pdf.js, servido junto a la app (`scripts/pdf-worker.mjs` lo copia
 * a `public/`): Metro no empaqueta workers, y la política solo deja `'self'`.
 */
const WORKER = BUILD_WEB_BASE ? `${WEB_BASE}m/pdf.worker.min.mjs` : "/pdf.worker.min.mjs";

/** Más que esto no se nota en un teléfono y cada página es un lienzo en memoria. */
const MAX_DENSITY = 2;

const MIN_ZOOM = PDF_ZOOM_STEPS[0];
const MAX_ZOOM = PDF_ZOOM_STEPS[PDF_ZOOM_STEPS.length - 1]!;

type PdfDoc = Awaited<ReturnType<typeof import("pdfjs-dist")["getDocument"]>["promise"]>;

type LoadedDoc = {
  doc: PdfDoc;
  numPages: number;
  firstAspect: string;
};

function bytesOf(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Un PDF en el navegador del teléfono, con pdf.js como la ventana: las páginas a
 * lo ancho, una debajo de otra, y cada una se dibuja al acercarse a la vista.
 * Acepta `base64` (inline) o `bytes` (`Uint8Array`, sin transferir el buffer del
 * llamador), reacciona a cambios de ancho (`ResizeObserver`) sin perder la página
 * ni la posición de lectura, y ofrece controles de zoom (`-`, `100%`, `+`) con
 * desplazamiento horizontal al acercar.
 * @layer organism — PDF de una tarea dibujado página a página.
 */
export function PdfView({
  base64,
  bytes,
  onPage,
}: {
  base64?: string;
  bytes?: Uint8Array;
  onPage?: (page: number, pages: number) => void;
}) {
  const theme = useTheme();
  const box = useRef<HTMLDivElement | null>(null);
  const pagesWrap = useRef<HTMLDivElement | null>(null);
  const sheetsRef = useRef<HTMLDivElement[]>([]);
  const currentPageRef = useRef(1);
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  const [loaded, setLoaded] = useState<LoadedDoc | null>(null);
  const [failed, setFailed] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoom, setZoom] = useState(1);

  // 1. Seguir el ancho del contenedor (rotación, teclado, cambio de ventana).
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    const measure = () => {
      const next = Math.floor(host.clientWidth);
      if (next >= 100) setContainerWidth((old) => (old === next ? old : next));
    };
    measure();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => measure());
      ro.observe(host);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [failed]);

  // 2. Cargar el documento una sola vez por fuente (`base64` o `bytes`).
  useEffect(() => {
    let alive = true;
    let destroy = () => {};
    setFailed(false);
    setLoaded(null);
    setZoom(1);
    currentPageRef.current = 1;

    (async () => {
      const raw = bytes ? bytes.slice() : base64 ? bytesOf(base64) : null;
      if (!raw || raw.byteLength === 0) {
        if (alive) setFailed(true);
        return;
      }
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = WORKER;
      // Siempre pasamos una copia propia: pdf.js transfiere el ArrayBuffer al worker.
      const task = pdfjs.getDocument({ data: raw });
      destroy = () => void task.destroy();
      const doc = await task.promise;
      if (!alive) {
        void task.destroy();
        return;
      }
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!alive) return;
      onPageRef.current?.(1, doc.numPages);
      setLoaded({ doc, numPages: doc.numPages, firstAspect: `${first.width} / ${first.height}` });
    })().catch(() => {
      if (alive) setFailed(true);
    });

    return () => {
      alive = false;
      destroy();
    };
  }, [base64, bytes]);

  // 3. Crear los contenedores de página al abrir un documento nuevo.
  useEffect(() => {
    const wrap = pagesWrap.current;
    if (!loaded || !wrap) return;
    wrap.replaceChildren();
    const sheets: HTMLDivElement[] = [];
    for (let n = 1; n <= loaded.numPages; n++) {
      const sheet = document.createElement("div");
      sheet.dataset.page = String(n);
      Object.assign(sheet.style, {
        aspectRatio: loaded.firstAspect,
        margin: "0 auto 8px",
        background: "#fff",
        boxShadow: "0 1px 4px rgba(0,0,0,.25)",
      });
      wrap.append(sheet);
      sheets.push(sheet);
    }
    sheetsRef.current = sheets;
    return () => {
      wrap.replaceChildren();
      sheetsRef.current = [];
    };
  }, [loaded]);

  // 4. Reajustar anchos y redibujar páginas visibles al cambiar ancho o zoom sin perder posición.
  useEffect(() => {
    const host = box.current;
    const sheets = sheetsRef.current;
    if (!loaded || !host || sheets.length === 0) return;

    const measuredWidth = containerWidth || host.clientWidth;
    if (measuredWidth < 100) return;

    const prevScrollTop = host.scrollTop;
    const prevScrollLeft = host.scrollLeft;
    const prevScrollWidth = host.scrollWidth;
    const anchorIndex = Math.min(sheets.length - 1, Math.max(0, currentPageRef.current - 1));
    const anchorSheet = sheets[anchorIndex];
    const anchorHeight = anchorSheet?.offsetHeight ?? 0;
    const anchorFraction = anchorSheet && anchorHeight > 0
      ? (prevScrollTop - anchorSheet.offsetTop) / anchorHeight
      : 0;
    const centerXRatio = prevScrollWidth > 0 ? (prevScrollLeft + host.clientWidth / 2) / prevScrollWidth : 0.5;

    const baseWidth = Math.max(200, measuredWidth - 16);
    const pageWidth = Math.round(baseWidth * zoom);
    const density = Math.min(MAX_DENSITY, window.devicePixelRatio || 1);

    for (const sheet of sheets) {
      sheet.style.width = `${pageWidth}px`;
      sheet.style.margin = zoom > 1 ? "0 8px 8px" : "0 auto 8px";
    }

    if (prevScrollTop > 0 && anchorSheet && anchorSheet.offsetHeight > 0) {
      host.scrollTop = Math.max(0, anchorSheet.offsetTop + anchorFraction * anchorSheet.offsetHeight);
    }
    if (zoom > 1) {
      host.scrollLeft = Math.max(0, centerXRatio * host.scrollWidth - host.clientWidth / 2);
    } else {
      host.scrollLeft = 0;
    }

    let alive = true;
    const drawn = new Set<number>();
    const activeRenders = new Set<{ cancel: () => void }>();

    const draw = async (n: number) => {
      if (!alive || drawn.has(n)) return;
      drawn.add(n);
      try {
        const page = await loaded.doc.getPage(n);
        if (!alive) return;
        const base = page.getViewport({ scale: 1 });
        const desiredScale = (pageWidth / base.width) * density;
        const scale = clampPdfCanvasScale(base.width, base.height, desiredScale);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        Object.assign(canvas.style, { width: "100%", height: "auto", display: "block" });
        const sheet = sheets[n - 1];
        if (!sheet) return;
        sheet.style.aspectRatio = `${base.width} / ${base.height}`;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const renderTask = page.render({ canvas, canvasContext: ctx, viewport });
        activeRenders.add(renderTask);
        try {
          await renderTask.promise;
        } finally {
          activeRenders.delete(renderTask);
        }
        if (alive) sheet.replaceChildren(canvas);
      } catch {
        // Cancelaciones por zoom/resize o fallo puntual de página: si sigue vivo, permitir reintento.
        if (alive) drawn.delete(n);
      }
    };

    const near = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) void draw(Number((entry.target as HTMLElement).dataset.page));
        }
      },
      { root: host, rootMargin: "100% 0px" },
    );

    const visibleHeights = new Map<number, number>();
    const reading = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const n = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) visibleHeights.set(n, entry.intersectionRect.height);
          else visibleHeights.delete(n);
        }
        let bestPage = 0;
        let bestHeight = -1;
        for (const [n, h] of visibleHeights) {
          if (h > bestHeight) {
            bestHeight = h;
            bestPage = n;
          }
        }
        if (bestPage > 0 && bestPage !== currentPageRef.current) {
          currentPageRef.current = bestPage;
          onPageRef.current?.(bestPage, loaded.numPages);
        }
      },
      { root: host, threshold: [0.05, 0.25, 0.5] },
    );

    for (const sheet of sheets) {
      near.observe(sheet);
      reading.observe(sheet);
    }

    return () => {
      alive = false;
      near.disconnect();
      reading.disconnect();
      for (const task of activeRenders) {
        try {
          task.cancel();
        } catch {
          // pdf.js puede haber cerrado ya el render
        }
      }
      activeRenders.clear();
    };
  }, [loaded, containerWidth, zoom]);

  if (failed) {
    return <Text style={{ color: theme.textMuted, padding: 20, textAlign: "center" }}>{t("task.files.pdf_failed")}</Text>;
  }

  const canZoomOut = zoom > MIN_ZOOM;
  const canZoomIn = zoom < MAX_ZOOM;
  const zoomLabel = `${Math.round(zoom * 100)}%`;

  return (
    <View style={{ flex: 1 }}>
      {loaded ? (
        <View style={[styles.toolbar, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("task.files.zoom_out")}
            disabled={!canZoomOut}
            onPress={() => setZoom((z) => nextPdfZoom(z, -1))}
            style={[styles.zoomButton, { borderColor: theme.border, opacity: canZoomOut ? 1 : 0.4 }]}
          >
            <Text style={[styles.zoomGlyph, { color: theme.text }]}>−</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("task.files.zoom_reset")}
            disabled={zoom === 1}
            onPress={() => setZoom(1)}
            style={[styles.zoomReset, { borderColor: theme.border }]}
          >
            <Text style={[styles.zoomPercent, { color: zoom === 1 ? theme.textMuted : theme.text }]}>{zoomLabel}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("task.files.zoom_in")}
            disabled={!canZoomIn}
            onPress={() => setZoom((z) => nextPdfZoom(z, 1))}
            style={[styles.zoomButton, { borderColor: theme.border, opacity: canZoomIn ? 1 : 0.4 }]}
          >
            <Text style={[styles.zoomGlyph, { color: theme.text }]}>+</Text>
          </Pressable>
        </View>
      ) : null}
      <div
        ref={box}
        style={{
          flex: 1,
          overflowY: "auto",
          overflowX: zoom > 1 ? "auto" : "hidden",
          padding: "8px 0",
          WebkitOverflowScrolling: "touch",
        }}
      >
        <div
          ref={pagesWrap}
          style={{
            minWidth: "100%",
            width: zoom > 1 ? "max-content" : "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: zoom > 1 ? "flex-start" : "center",
          }}
        />
      </div>
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  zoomButton: {
    width: 32,
    height: 28,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomReset: {
    minWidth: 58,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  zoomGlyph: {
    fontSize: TEXT.body,
    fontWeight: "600",
    lineHeight: 18,
  },
  zoomPercent: {
    fontSize: TEXT.label,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
