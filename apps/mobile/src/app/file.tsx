import { envolver, parseTable, delimiterFor } from "@danil/chat";
import { RADIUS, TEXT } from "@danil/design";
import { TreeFileError, type FilePreview, type TreeContent } from "@danil/protocol";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccountMaybe } from "../lib/account";
import type { EdgeWorkspace } from "../lib/edge";
import { looseFileBytes, previewFile, taskTrees, treeBytes, treeFile, treeOfficePdf } from "../lib/engine";
import { baseName, bytesOf, needsPdfFallback, normalizeTaskFolder, parentOf } from "../lib/files";
import { fileKindOf, hasTwoSides, type FileKind } from "../lib/fileKinds";
import { type Host } from "../lib/hosts";
import { t } from "../lib/i18n";
import { uploadLargeTreeFile } from "../lib/largeAttachments";
import { useMachines, useMachinesMaybe } from "../lib/machines";
import { Markdown } from "../ui/chat/Markdown";
import { SandboxedPage } from "../ui/chat/Page";
import { MediaView, type LoadBytes } from "../ui/files/MediaView";
import { PdfView } from "../ui/files/PdfView";
import { CAN_SAVE, saveFile, saveUrl } from "../ui/files/share";
import { Icon, type IconName } from "../ui/Icon";
import { NavBar, Tap, pageColor } from "../ui/list";
import { SlideIn } from "../ui/SlideIn";
import { MEDIA, ON_COLOR, RADIUS_FULL, useTheme } from "../ui/theme";

type PreparedDownload =
  | { kind: "bytes"; name: string; bytes: Uint8Array; mime: string }
  | { kind: "url"; name: string; url: string };

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * Un archivo a pantalla completa: la tercera pantalla de Chat → Archivos → Visor.
 * Se abre con `tree` (un archivo de la lista de la tarea, `tree_show`) o sin él
 * (una ruta que nombró el chat, `preview_file`). `from` dice a dónde vuelve
 * «‹»: al chat si se abrió desde el chat, a Archivos si desde la lista; la pila
 * ya vuelve a la pantalla de antes, el rótulo lo dice.
 * Solo lee: la máquina apagada no se enciende por mirar.
 */
export default function FileScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ host: string; workspace: string; folder: string; id: string; path: string; tree?: string; from?: string }>();
  const folder = normalizeTaskFolder(params.folder);
  const { ready: machinesReady, contextReady, hostOf, holdTask, resolving } = useMachines();
  useEffect(() => holdTask(params.host, params.workspace), [holdTask, params.host, params.workspace]);
  const host = hostOf(params.host, params.workspace);
  const power = host?.power();
  const on = power === "on";
  const waitingHost = (!host && (!machinesReady || !contextReady || resolving.has(params.host))) || power === "starting";
  const activeHost = host && on ? host : undefined;
  const where = useWhere(activeHost, { workspace: params.workspace, folder, id: params.id, path: params.path, tree: params.tree });
  const path = where?.path ?? params.path ?? "";
  const tree = where?.tree ?? null;
  const kind = fileKindOf(path);
  const twoSides = hasTwoSides(kind);
  const [side, setSide] = useState<"view" | "code">("view");
  const [page, setPage] = useState<{ page: number; pages: number } | null>(null);
  const [content, setContent] = useState<TreeContent | FilePreview | null | "error">(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState<string | false>(false);
  // Progreso 0..100 al traer bytes por partes o subir a S3 (`download_url_v1`).
  const [saveProgress, setSaveProgress] = useState<number | null>(null);
  // Descarga preparada lista para un toque fresco cuando el fetch asíncrono vence la activación en móvil/PWA.
  const [prepared, setPrepared] = useState<PreparedDownload | null>(null);
  const fileIdentity = `${params.host}|${params.workspace}|${folder}|${params.id}|${tree ?? ""}|${path}`;
  const fileGenRef = useRef(0);
  const shareAbortRef = useRef<AbortController | null>(null);
  const preparedUrlRef = useRef<string | null>(null);
  const cachedBytesRef = useRef<{ key: string; bytes: Uint8Array; mime: string } | null>(null);
  const uploadSend = useAccountMaybe()?.plane.uploadSend;
  const registry = useMachinesMaybe()?.registry ?? null;
  const accountWorkspace = (registry?.find((row) => row.id === params.workspace) as EdgeWorkspace | undefined)?.account_id ?? null;
  const dark = kind === "image" || kind === "video";

  // Limpiar estado preparado, abortar descargas en curso y revocar object URLs al cambiar de archivo o desmontar.
  useEffect(() => {
    fileGenRef.current += 1;
    shareAbortRef.current?.abort();
    shareAbortRef.current = null;
    if (preparedUrlRef.current?.startsWith("blob:")) {
      URL.revokeObjectURL(preparedUrlRef.current);
      preparedUrlRef.current = null;
    }
    setPrepared(null);
    setSaving(false);
    setSaveFailed(false);
    setSaveProgress(null);
    setPage(null);
    cachedBytesRef.current = null;
    return () => {
      fileGenRef.current += 1;
      shareAbortRef.current?.abort();
      shareAbortRef.current = null;
      if (preparedUrlRef.current?.startsWith("blob:")) {
        URL.revokeObjectURL(preparedUrlRef.current);
        preparedUrlRef.current = null;
      }
      cachedBytesRef.current = null;
    };
  }, [fileIdentity]);

  useEffect(() => {
    if (!activeHost || !where) return;
    let live = true;
    setContent(null);
    // El video y el audio se cargan por partes (`treeBytes` / `looseFileBytes`), sin pasar por `tree_show` / `preview_file`.
    if (kind === "video" || kind === "audio") return;
    const read = tree
      ? treeFile(activeHost, params.workspace, folder, params.id, tree, path)
      : previewFile(activeHost, params.workspace, path, { folder, session: params.id });
    read.then((value) => live && setContent(value), () => live && setContent("error"));
    return () => {
      live = false;
    };
  }, [activeHost, where, params.workspace, folder, params.id, tree, path, kind]);

  const loadBytes: LoadBytes = useCallback(
    (onProgress, signal) =>
      (tree
        ? treeBytes(activeHost!, params.workspace, folder, params.id, tree, path, onProgress, signal)
        : looseFileBytes(activeHost!, params.workspace, folder, params.id, path, onProgress, signal)
      ).then((result) => {
        cachedBytesRef.current = { key: fileIdentity, ...result };
        return result;
      }),
    [activeHost, params.workspace, folder, params.id, tree, path, fileIdentity],
  );

  // Bytes ya en memoria: fuera del árbol lo que `preview_file` trajo entero; en un árbol, imágenes y PDFs inline.
  const previewBytes = useMemo(() => {
    if (!content || content === "error") return null;
    if (!tree) return bytesOf(content);
    if (!content.truncated && (content.kind === "pdf" || content.kind === "image")) return bytesOf(content);
    return null;
  }, [tree, content]);
  const isMedia = kind === "video" || kind === "audio";
  const canSave = CAN_SAVE && !!activeHost && !!where && (!!tree || isMedia || content !== null);

  async function savePreparedBytes(item: Extract<PreparedDownload, { kind: "bytes" }>) {
    if (saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const outcome = await saveFile(item.name, item.bytes, item.mime, { fromAsync: false });
      if (outcome !== "needs_gesture") setPrepared(null);
    } catch {
      setSaveFailed(t("task.files.share_failed"));
    } finally {
      setSaving(false);
    }
  }

  async function savePreparedUrl(item: Extract<PreparedDownload, { kind: "url" }>) {
    if (saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const outcome = await saveUrl(item.url, item.name, { fromAsync: false });
      if (outcome !== "needs_gesture") setPrepared(null);
    } catch {
      setSaveFailed(t("task.files.share_failed"));
    } finally {
      setSaving(false);
    }
  }

  async function share() {
    if (!activeHost || !where || saving || (!tree && !isMedia && content === null)) return;
    const name = baseName(path);
    const cached = cachedBytesRef.current?.key === fileIdentity ? cachedBytesRef.current : previewBytes;

    // Si los bytes ya están en memoria, guardar en el mismo toque sin `await` previo de red.
    if (cached) {
      setSaving(true);
      setSaveFailed(false);
      try {
        const outcome = await saveFile(name, cached.bytes, cached.mime, { fromAsync: false });
        if (outcome === "needs_gesture") {
          setPrepared({ kind: "bytes", name, bytes: cached.bytes, mime: cached.mime });
        } else {
          setPrepared(null);
        }
      } catch {
        setSaveFailed(t("task.files.share_failed"));
      } finally {
        setSaving(false);
      }
      return;
    }

    const gen = fileGenRef.current;
    const controller = new AbortController();
    shareAbortRef.current?.abort();
    shareAbortRef.current = controller;
    const onProgress = (done: number, total: number) => {
      if (fileGenRef.current === gen) {
        setSaveProgress(Math.min(100, Math.floor((done / Math.max(1, total)) * 100)));
      }
    };

    setSaving(true);
    setSaveFailed(false);
    setPrepared(null);
    setSaveProgress(0);
    try {
      const { bytes, mime } = tree
        ? await treeBytes(activeHost, params.workspace, folder, params.id, tree, path, onProgress, controller.signal)
        : await looseFileBytes(activeHost, params.workspace, folder, params.id, path, onProgress, controller.signal);
      if (fileGenRef.current !== gen || controller.signal.aborted) return;
      cachedBytesRef.current = { key: fileIdentity, bytes, mime };
      const outcome = await saveFile(name, bytes, mime, { fromAsync: true });
      if (fileGenRef.current !== gen || controller.signal.aborted) return;
      if (outcome === "needs_gesture") {
        setPrepared({ kind: "bytes", name, bytes, mime });
      }
    } catch (error) {
      if (fileGenRef.current !== gen || controller.signal.aborted) return;
      const big = tree && error instanceof TreeFileError && error.detail === "tree_file_too_large" ? error.file : undefined;
      if (!big) {
        setSaveFailed(t("task.files.share_failed"));
        return;
      }
      try {
        setSaveProgress(0);
        const url = await uploadLargeTreeFile(
          activeHost,
          params.workspace,
          {
            args: { project: folder, session: params.id, tree: tree!, path },
            name,
            size: big.total,
            mime: big.mime,
            revision: big.revision,
          },
          uploadSend && accountWorkspace ? { workspace: accountWorkspace, send: uploadSend } : null,
          { signal: controller.signal, progress: onProgress },
        );
        if (fileGenRef.current !== gen || controller.signal.aborted) return;
        const outcome = await saveUrl(url, name, { fromAsync: true });
        if (fileGenRef.current !== gen || controller.signal.aborted) return;
        if (outcome === "needs_gesture") {
          preparedUrlRef.current = url;
          setPrepared({ kind: "url", name, url });
        }
      } catch (e) {
        if (fileGenRef.current !== gen || controller.signal.aborted) return;
        const detail = (e as { detail?: unknown } | null)?.detail;
        setSaveFailed(
          t(
            detail === "download_machine_updating"
              ? "task.files.download_updating"
              : detail === "file_changed"
                ? "task.files.download_changed"
                : "task.files.share_failed",
          ),
        );
      }
    } finally {
      if (shareAbortRef.current === controller) shareAbortRef.current = null;
      if (fileGenRef.current === gen) {
        setSaving(false);
        setSaveProgress(null);
      }
    }
  }

  // Vuelve a donde se abrió: el chat, o la carpeta de la lista de la que salió.
  const back = params.from === "chat" ? t("task.tools.chat") : parentOf(path) ? baseName(parentOf(path)) : t("task.files.title");
  const subtitle = page && (kind === "pdf" || kind === "office")
    ? t("task.files.page", { page: page.page, pages: page.pages })
    : parentOf(path) || undefined;
  const right = twoSides ? (
    <View style={styles.sides}>
      <SideButton icon="code" label={t("task.files.code")} on={side === "code"} onPress={() => setSide("code")} />
      <SideButton icon="eye" label={t("task.files.view")} on={side === "view"} onPress={() => setSide("view")} />
    </View>
  ) : undefined;

  return (
    <SlideIn>
      <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
        <NavBar back={back} title={baseName(path)} subtitle={subtitle} right={right} />
        <View style={{ flex: 1, backgroundColor: dark ? MEDIA.black : undefined }}>
          {waitingHost ? (
            <Loading light={dark} />
          ) : !activeHost ? (
            <Note>{t("task.files.off")}</Note>
          ) : !where ? (
            <Loading light={dark} />
          ) : (
            <Body
              host={activeHost}
              params={{ workspace: params.workspace, folder, id: params.id }}
              tree={tree}
              path={path}
              kind={kind}
              side={side}
              content={content}
              loadBytes={loadBytes}
              onPage={(n, total) => setPage({ page: n, pages: total })}
            />
          )}
        </View>
        {canSave ? (
          <View style={[styles.bar, { borderTopColor: theme.border, paddingBottom: insets.bottom + 10 }]}>
            {saveFailed ? <Text style={{ color: theme.error, fontSize: TEXT.label }}>{saveFailed}</Text> : null}
            {prepared?.kind === "url" && Platform.OS === "web" ? (
              <a
                href={prepared.url}
                download={prepared.name}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setSaveFailed(false)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 16px",
                  borderRadius: RADIUS.lg,
                  backgroundColor: theme.primary,
                  color: ON_COLOR,
                  fontSize: TEXT.label,
                  fontWeight: 600,
                  textDecoration: "none",
                }}
              >
                <Icon name="download" size={17} color={ON_COLOR} />
                <span>{t("task.files.save_ready")}</span>
              </a>
            ) : prepared ? (
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => void (prepared.kind === "bytes" ? savePreparedBytes(prepared) : savePreparedUrl(prepared))}
                style={[styles.barButton, styles.readyButton, { backgroundColor: theme.primary }]}
              >
                {saving ? <ActivityIndicator size="small" color={ON_COLOR} /> : <Icon name="download" size={17} color={ON_COLOR} />}
                <Text style={{ color: ON_COLOR, fontSize: TEXT.label, fontWeight: "600" }}>{t("task.files.save_ready")}</Text>
              </Pressable>
            ) : (
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void share()} style={styles.barButton}>
                {saving ? <ActivityIndicator size="small" color={theme.text} /> : <Icon name="download" size={17} color={theme.text} />}
                <Text style={{ color: theme.text, fontSize: TEXT.label }}>
                  {saveProgress === null ? t("task.files.share") : t("task.files.preparing", { percent: saveProgress })}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>
    </SlideIn>
  );
}

/**
 * El árbol y la ruta dentro de él. Una ruta del chat es absoluta en la máquina:
 * si cae en un árbol de la tarea se lee como los de la lista (con video,
 * Office y Compartir); si no, queda suelta y se lee con `preview_file`.
 */
function useWhere(host: Host | undefined, params: { workspace: string; folder: string; id: string; path: string; tree?: string }) {
  const [where, setWhere] = useState<{ tree: string | null; path: string } | null>(params.tree ? { tree: params.tree, path: params.path } : null);
  useEffect(() => {
    if (params.tree) return setWhere({ tree: params.tree, path: params.path });
    if (!host) return setWhere(null);
    if (!params.path.startsWith("/")) return setWhere({ tree: null, path: params.path });
    setWhere(null);
    let live = true;
    taskTrees(host, params.workspace, params.folder, params.id).then(
      (trees) => {
        const found = trees.find((tree) => params.path.startsWith(`${tree.path.replace(/\/+$/, "")}/`));
        if (live) setWhere(found ? { tree: found.key, path: params.path.slice(found.path.replace(/\/+$/, "").length + 1) } : { tree: null, path: params.path });
      },
      () => live && setWhere({ tree: null, path: params.path }),
    );
    return () => {
      live = false;
    };
  }, [host, params.workspace, params.folder, params.id, params.path, params.tree]);
  return where;
}

function SideButton({ icon, label, on, onPress }: { icon: IconName; label: string; on: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.side, on ? { borderColor: theme.border, backgroundColor: theme.muted } : null]}
    >
      <Icon name={icon} size={17} color={on ? theme.text : theme.textMuted} />
    </Tap>
  );
}

function Note({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <Text style={[styles.note, { color: theme.textMuted }]}>{children}</Text>;
}

function Loading({ light }: { light?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={light ? MEDIA.spinner : theme.textMuted} />
    </View>
  );
}

function Body({ host, params, tree, path, kind, side, content, loadBytes, onPage }: {
  host: Host;
  params: { workspace: string; folder: string; id: string };
  tree: string | null;
  path: string;
  kind: FileKind;
  side: "view" | "code";
  content: TreeContent | FilePreview | null | "error";
  loadBytes: LoadBytes;
  onPage: (page: number, pages: number) => void;
}) {
  if (kind === "video" || kind === "audio") {
    return (
      <View style={styles.media}>
        <MediaView kind={kind} load={loadBytes} />
      </View>
    );
  }
  if (content === "error") return <Note>{t("task.files.error")}</Note>;
  if (content === null) return <Loading light={kind === "image"} />;
  const text = typeof content.text === "string" ? content.text : "";
  if (kind === "office" && tree) return <OfficeView host={host} params={params} tree={tree} path={path} onPage={onPage} />;
  if (content.kind === "image" && content.data_url) return <ZoomImage uri={content.data_url} label={baseName(path)} />;
  if (kind === "pdf") {
    if (!needsPdfFallback(kind, content) && content.pdf) {
      return <PdfView base64={content.pdf} onPage={onPage} />;
    }
    return <StreamedPdfView load={loadBytes} onPage={onPage} />;
  }
  if (content.kind === "html" || content.kind === "text") {
    if (kind === "markdown" && side === "view") {
      return (
        <ScrollView contentContainerStyle={styles.page}>
          <Markdown text={text} />
        </ScrollView>
      );
    }
    if (kind === "html" && side === "view") return <SandboxedPage html={envolver(text)} />;
    if (kind === "table") return <Table text={text} path={path} />;
    return <Code text={text} truncated={!!content.truncated} />;
  }
  return <Opaque path={path} bytes={"bytes" in content ? content.bytes : null} />;
}

/** Carga PDFs grandes o sueltos por partes (`treeBytes` / `looseFileBytes`) con barra de avance. */
function StreamedPdfView({ load, onPage }: { load: LoadBytes; onPage: (page: number, pages: number) => void }) {
  const theme = useTheme();
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<"too_big" | "failed" | null>(null);

  useEffect(() => {
    let alive = true;
    const signal = { aborted: false };
    setBytes(null);
    setFailed(null);
    setProgress(null);
    load((done, total) => alive && setProgress({ done, total }), signal).then(
      ({ bytes: data }) => {
        if (alive) setBytes(data);
      },
      (error) => {
        if (!alive || signal.aborted) return;
        const detail = error && typeof error === "object" && "detail" in error ? error.detail : null;
        setFailed(detail === "tree_file_too_large" ? "too_big" : "failed");
      },
    );
    return () => {
      alive = false;
      signal.aborted = true;
    };
  }, [load]);

  if (failed) {
    return <Note>{t(failed === "too_big" ? "task.files.pdf_too_big" : "task.files.pdf_failed")}</Note>;
  }
  if (!bytes) {
    const share = progress ? progress.done / Math.max(1, progress.total) : 0;
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.textMuted} />
        <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("task.files.pdf_loading")}</Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(share * 100)}%`, backgroundColor: theme.primary }]} />
        </View>
        {progress ? (
          <Text style={{ color: theme.textMuted, fontSize: TEXT.label, fontVariant: ["tabular-nums"] }}>
            {`${mb(progress.done)} / ${mb(progress.total)}`}
          </Text>
        ) : null}
      </View>
    );
  }
  return <PdfView bytes={bytes} onPage={onPage} />;
}

function Code({ text, truncated }: { text: string; truncated: boolean }) {
  const theme = useTheme();
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
      <ScrollView horizontal contentContainerStyle={{ minWidth: "100%" }}>
        <Text selectable style={[styles.mono, { color: theme.text }]}>{text}</Text>
      </ScrollView>
      {truncated ? <Note>{t("task.files.file_truncated")}</Note> : null}
    </ScrollView>
  );
}

function Table({ text, path }: { text: string; path: string }) {
  const theme = useTheme();
  const table = useMemo(() => parseTable(text, delimiterFor(path) ?? ","), [text, path]);
  // Cada columna al ancho de su celda más larga, con tope: sin eso cada fila se acomoda sola y no alinean.
  const widths = useMemo(() => {
    const out: number[] = [];
    for (const row of table.rows) row.forEach((cell, c) => (out[c] = Math.max(out[c] ?? 64, Math.min(220, 18 + cell.length * 7.5))));
    return out;
  }, [table]);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
      <ScrollView horizontal>
        <View style={{ padding: 12 }}>
          {table.rows.map((row, r) => (
            <View key={r} style={{ flexDirection: "row" }}>
              {row.map((cell, c) => (
                <Text
                  key={c}
                  numberOfLines={1}
                  style={[styles.cell, { width: widths[c], color: theme.text, borderColor: theme.border, backgroundColor: r === 0 ? theme.muted : "transparent", fontWeight: r === 0 ? "600" : "400" }]}
                >
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {table.truncated ? <Note>{t("task.files.table_truncated")}</Note> : null}
    </ScrollView>
  );
}

/** Doble toque acerca y aleja; en iOS además se pellizca (`maximumZoomScale`). */
function ZoomImage({ uri, label }: { uri: string; label: string }) {
  const [ratio, setRatio] = useState(16 / 9);
  const [zoomed, setZoomed] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    Image.getSize(uri, (w, h) => h && setRatio(w / h), () => undefined);
  }, [uri]);
  let last = 0;
  const tap = () => {
    const now = Date.now();
    if (now - last < 300) setZoomed((z) => !z);
    last = now;
  };
  const fit = box.width / Math.max(1, box.height) > ratio
    ? { width: box.height * ratio, height: box.height }
    : { width: box.width, height: box.width / ratio };
  const scale = zoomed ? 2.5 : 1;
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      <ScrollView horizontal={zoomed} maximumZoomScale={4} minimumZoomScale={1} centerContent contentContainerStyle={zoomed ? null : styles.centerFill}>
        <ScrollView contentContainerStyle={zoomed ? null : styles.centerFill} scrollEnabled={zoomed}>
          <Pressable onPress={tap} accessibilityLabel={label}>
            <Image source={{ uri }} resizeMode="contain" style={{ width: fit.width * scale, height: fit.height * scale }} />
          </Pressable>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

function Compiling() {
  const theme = useTheme();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={theme.textMuted} />
      <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("task.files.compiling")}</Text>
    </View>
  );
}

function OfficeView({ host, params, tree, path, onPage }: {
  host: Host;
  params: { workspace: string; folder: string; id: string };
  tree: string;
  path: string;
  onPage: (page: number, pages: number) => void;
}) {
  const [pdf, setPdf] = useState<string | null | "none" | "error">(null);
  useEffect(() => {
    let live = true;
    setPdf(null);
    treeOfficePdf(host, params.workspace, params.folder, params.id, tree, path).then(
      (value) => live && setPdf(value ?? "none"),
      () => live && setPdf("error"),
    );
    return () => {
      live = false;
    };
  }, [host, params.workspace, params.folder, params.id, tree, path]);
  if (pdf === null) return <Compiling />;
  if (pdf === "none" || pdf === "error") return <Opaque path={path} bytes={null} note={t("task.files.office_missing")} />;
  return <PdfView base64={pdf} onPage={onPage} />;
}

function Opaque({ path, bytes, note }: { path: string; bytes: number | null; note?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.center, { paddingHorizontal: 32 }]}>
      <View style={[styles.big, { backgroundColor: theme.muted }]}>
        <Icon name="file" size={34} color={theme.textMuted} />
      </View>
      <Text style={{ color: theme.text, fontWeight: "600", fontSize: TEXT.body, textAlign: "center" }}>{baseName(path)}</Text>
      <Text style={{ color: theme.textMuted, fontSize: TEXT.label, textAlign: "center" }}>
        {note ?? (bytes !== null ? t("task.files.opaque", { size: `${Math.max(1, Math.round(bytes / 1024))} KB` }) : t("task.files.no_preview"))}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", gap: 12, paddingVertical: 32 },
  media: { flex: 1, justifyContent: "center", alignItems: "stretch" },
  centerFill: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  note: { fontSize: TEXT.body, paddingHorizontal: 24, paddingVertical: 16, textAlign: "center" },
  page: { padding: 16, paddingBottom: 40 },
  sides: { flexDirection: "row", gap: 2 },
  side: { width: 34, height: 30, borderRadius: RADIUS.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent", alignItems: "center", justifyContent: "center" },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  barButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 6 },
  readyButton: { borderRadius: RADIUS.lg },
  progressTrack: { width: 200, height: 4, borderRadius: RADIUS_FULL, backgroundColor: MEDIA.track, overflow: "hidden" },
  progressFill: { height: 4 },
  mono: { fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }), fontSize: TEXT.label, lineHeight: 18, padding: 12 },
  cell: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8, paddingVertical: 5, fontSize: TEXT.label },
  big: { width: 76, height: 88, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", marginBottom: 4 },
});
