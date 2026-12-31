import { createResource, createSignal, Match, Show, For, Suspense, Switch, useContext, type JSX } from "solid-js";
import { openExternal } from "../queries";
import X from "lucide-solid/icons/x";
import ExternalLink from "lucide-solid/icons/external-link";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import FileText from "lucide-solid/icons/file-text";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { extensionDe, nombreDe } from "../../../../ui/src/lib/steps";
import { isAppleDocument, isOfficeExtension, type Preview } from "../../../../ui/src/lib/preview.ts";
import { Button } from "../../../../ui/src/Button";
import { capabilities } from "../../../../host/src/platform.ts";
import { LazyPart, retryableLazy } from "../../../../ui/src/LazyPart";
import { Pressable } from "../../../../ui/src/Pressable";
import { type ProgresoDeCaja } from "../model/attachmentSlots";
import { loadOfficeView, type OfficeView } from "../model/officeView";
import { mayHaveImageThumbnail } from "../../../../ui/src/lib/attachment-mime";
import { DownloadButton } from "../../../../ui/src/DownloadButton";
import { FileBytesSource, useFileMachine } from "../../../../ui/src/fileMachine";
import { bytesFromPreview, readFileForDownload } from "../../../../ui/src/lib/file-download";
import { bytesFromDataUrl } from "../../../../host/src/save-file.ts";

const SheetPreview = retryableLazy(() => import("./SheetPreview"));

/** `missing` es que el archivo no se pudo leer; `no-preview`, que está y aquí no se sabe pintar. */
type DialogState = "ready" | "loading" | "no-preview" | "missing";

export default function Adjuntos(props: {
  /** Las rutas del archivo, tal como las guarda el turno. */
  rels: string[];
  /**
   * De relativa a `data:` URI, o `null` si no es una imagen o no cabe. Es una
   * función porque este componente no sabe en qué proyecto y tarea está —
   * `Chat.tsx` tampoco, y dárselos acoplaría la conversación a un dato que solo
   * necesita una miniatura.
   */
  miniatura: (rel: string) => Promise<string | null>;
  /** El archivo entero, para pintar un PDF o un texto sin salir de la ventana. */
  preview?: (rel: string) => Promise<Preview | null>;
  renderPdf: (props: { base64: string; name: string }) => JSX.Element;
}) {
  return (
    <div class="mb-2 flex gap-2 overflow-x-auto overflow-y-hidden pb-1" onWheel={rodarEnHorizontal}>
      <For each={props.rels}>
        {(rel) => (
          <div class="shrink-0">
            <Adjunto rel={rel} miniatura={props.miniatura} preview={props.preview} renderPdf={props.renderPdf} />
          </div>
        )}
      </For>
    </div>
  );
}

/**
 * Mientras la miniatura viaja, la caja muestra el esqueleto cuadrado si el
 * archivo puede resolver a imagen; un documento conocido muestra directo su tarjeta.
 */
function esperaCuadrada(rel: string) {
  return mayHaveImageThumbnail(rel);
}

/** La caja vacía mientras se recupera la miniatura: skeleton limpio cuadrado (`size-14`), sin spinners. */
export function EsqueletoDeAdjunto(_props?: { forma?: "imagen" | "archivo" }) {
  return (
    <div
      class="relative size-14 shrink-0 overflow-hidden rounded-[var(--radius-tile)] border border-border bg-surface-muted motion-safe:animate-skeleton"
      aria-busy="true"
      data-attachment-skeleton=""
    />
  );
}

/** Una fila de miniaturas que desborda: la rueda vertical la recorre de lado. */
function rodarEnHorizontal(e: WheelEvent & { currentTarget: HTMLElement }) {
  const fila = e.currentTarget;
  if (e.deltaX !== 0 || fila.scrollWidth <= fila.clientWidth) return;
  fila.scrollLeft += e.deltaY;
  e.preventDefault();
}
function Adjunto(props: {
  rel: string;
  miniatura: (rel: string) => Promise<string | null>;
  preview?: (rel: string) => Promise<Preview | null>;
  renderPdf: (props: { base64: string; name: string }) => JSX.Element;
}) {
  // Solo pide miniatura si el archivo puede ser una imagen: evita descargar PDFs
  // o binarios completos por WebSocket en cada apertura solo para descartarlos.
  const [imagen] = createResource(
    () => (mayHaveImageThumbnail(props.rel) ? props.rel : false),
    (rel) => props.miniatura(rel).catch(() => null),
  );

  const [abierta, setAbierta] = createSignal(false);
  const [estado, setEstado] = createSignal<DialogState>("ready");
  const [oficina, setOficina] = createSignal<OfficeView | null>(null);
  const [documento, setDocumento] = createSignal<Preview | null>(null);
  const tabla = () => {
    const vista = oficina();
    return vista && "table" in vista ? vista.table : null;
  };
  const pdf = () => {
    const vista = oficina();
    if (vista && "pdf" in vista) return vista.pdf;
    const p = documento();
    return p?.kind === "pdf" ? p.pdf : null;
  };
  const texto = () => {
    const p = documento();
    return p?.kind === "text" ? p.text : null;
  };
  const delArbol = useContext(FileBytesSource);
  const enSuMaquina = useFileMachine();
  const absoluta = () => /^(\/|[a-z]:[\\/]|\\\\)/i.test(props.rel);
  // Lo que el diálogo ya enseña, si es el archivo entero; si no, el árbol de la tarea o su motor.
  const paraBajar = async () => {
    const img = imagen();
    const enLinea = (img ? bytesFromDataUrl(img) : null) ?? bytesFromPreview(props.rel, documento());
    if (enLinea) return enLinea;
    if (absoluta()) return readFileForDownload(props.rel, { tree: delArbol, machine: enSuMaquina() });
    // Un adjunto viejo `entradas/…` solo lo lee el lector de la tarea (`attachment_read_part`).
    return (await delArbol?.(props.rel).catch(() => null)) ?? null;
  };
  const mostrar = (nuevo: DialogState) => {
    setEstado(nuevo);
    setAbierta(true);
  };
  const conSuApp = () => void openExternal(props.rel).catch(() => {});
  const abrir = async () => {
    if (imagen() || oficina()) return mostrar("ready");
    let existe = false;
    if (props.preview) {
      try {
        const p = await props.preview(props.rel);
        if (p && ((p.kind === "pdf" && p.pdf) || (p.kind === "text" && p.text !== null))) {
          setDocumento(p);
          return mostrar("ready");
        }
        existe = !!p;
      } catch {
        // Se cae al camino del sistema, que es el que ya existía.
      }
    }
    if (existe && isOfficeExtension(extensionDe(props.rel))) {
      // Convertir tarda unos segundos: el diálogo abre ya, y si la persona lo cierra no vuelve solo.
      mostrar("loading");
      const vista = await loadOfficeView(props.rel, { machine: enSuMaquina(), bytes: delArbol });
      if (vista) {
        setOficina(vista);
        setEstado("ready");
        return;
      }
      if (!abierta()) return;
    }
    const sinVista: DialogState = existe ? "no-preview" : "missing";
    if (!absoluta()) return mostrar(sinVista);
    try {
      await openExternal(props.rel);
      setAbierta(false);
    } catch {
      mostrar(sinVista);
    }
  };

  return (
    <>
      <Pressable
        class="block max-w-full rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
        title={t("chat.attachments.open", { name: nombreDe(props.rel) })}
        aria-label={t("chat.attachments.open", { name: nombreDe(props.rel) })}
        onClick={() => void abrir()}
      >
        <Show
          when={imagen()}
          fallback={imagen.loading && esperaCuadrada(props.rel) ? <EsqueletoDeAdjunto /> : <Tarjeta rel={props.rel} />}
        >
          {(src) => (
            <img
              src={src()}
              alt={nombreDe(props.rel)}
              class="size-14 rounded-[var(--radius-tile)] border border-border object-cover motion-safe:animate-tile-in"
            />
          )}
        </Show>
      </Pressable>
      <Dialog open={abierta()} onOpenChange={setAbierta}>
        <DialogContent
          class={cn("flex max-h-full w-full max-w-[1100px] flex-col gap-3", estado() === "ready" && (pdf() || tabla()) && "h-[85vh]")}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
        >
          <div class="flex items-center justify-between gap-3">
            <DialogTitle class="min-w-0 truncate text-sm">{nombreDe(props.rel)}</DialogTitle>
            <div class="flex shrink-0 items-center gap-1">
              {/* Sin vista previa (un `.zip`, un binario) se baja igual si la tarea tiene lector. */}
              <Show when={estado() === "ready" || delArbol}>
                <DownloadButton name={nombreDe(props.rel)} read={paraBajar} />
              </Show>
              <Show when={oficina() && absoluta() && capabilities().nativeWindow && !enSuMaquina()}>
                <Button variant="ghost" size="compact" class="gap-1.5 text-neutral-500" onClick={conSuApp}>
                  <ExternalLink size={13} aria-hidden="true" />
                  {t("chat.file.open_app")}
                </Button>
              </Show>
              <Dialog.CloseButton class="shrink-0 rounded-sm p-1 hover:bg-surface-muted" aria-label={t("chat.attachments.close")}>
                <X size={18} />
              </Dialog.CloseButton>
            </div>
          </div>
          <Show when={estado() === "ready" && oficina() && isAppleDocument(extensionDe(props.rel))}>
            <p class="text-xs text-neutral-500">{t("chat.file.first_page_only")}</p>
          </Show>
          <Switch
            fallback={
              <img src={imagen() ?? documento()?.data_url ?? undefined} alt={nombreDe(props.rel)} class="min-h-0 max-h-[75vh] w-full object-contain" />
            }
          >
            <Match when={estado() === "loading"}>
              <p class="text-sm text-neutral-500" role="status">{t("chat.file.loading")}</p>
            </Match>
            <Match when={estado() === "no-preview"}>
              <p class="text-sm text-neutral-500">{t("chat.attachments.no_preview")}</p>
            </Match>
            <Match when={estado() === "missing"}>
              <p class="text-sm text-error-strong">{t("chat.attachments.open_failed")}</p>
            </Match>
            <Match when={tabla()}>
              {(table) => (
                <div class="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
                  <LazyPart>
                    <SheetPreview table={table()} />
                  </LazyPart>
                </div>
              )}
            </Match>
            <Match when={pdf()}>
              {(data) => (
                <div class="min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-surface-muted">
                  <Suspense fallback={null}>
                    {props.renderPdf({ base64: data(), name: props.rel })}
                  </Suspense>
                </div>
              )}
            </Match>
            <Match when={texto()}>
              {(contenido) => (
                <pre class="m-0 max-h-[75vh] overflow-auto rounded-md border border-border bg-surface-muted px-3 py-2.5 font-mono text-xs whitespace-pre-wrap">
                  {contenido()}
                </pre>
              )}
            </Match>
          </Switch>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Quitar(props: { label: string; onClick: () => void }) {
  return (
    <Pressable
      class="absolute top-1 right-1 grid size-[1.125rem] place-items-center rounded-full bg-neutral-950 text-neutral-50 opacity-0 ring-2 ring-surface-raised transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
    >
      <X size={11} />
    </Pressable>
  );
}

/** La fila del compositor: los archivos que ya están y las cajas que todavía viajan. */
export function FilaDeAdjuntos(props: {
  rels: string[];
  ocultas: number[];
  cajas: { id: number; forma: "imagen" | "archivo"; progreso?: ProgresoDeCaja }[];
  miniatura: (rel: string) => Promise<string | null>;
  preview?: (rel: string) => Promise<Preview | null>;
  renderPdf: (props: { base64: string; name: string }) => JSX.Element;
  onQuitar: (rel: string) => void;
  onCancelar: (id: number) => void;
}) {
  const visibles = () => props.rels.filter((_, i) => !props.ocultas.includes(i));
  return (
    <Show when={visibles().length > 0 || props.cajas.length > 0}>
      <div
        class="flex gap-2 overflow-x-auto overflow-y-hidden px-1 pt-1 pb-1 select-none"
        onWheel={rodarEnHorizontal}
      >
        <For each={visibles()}>
          {(p) => (
            <div class="group relative shrink-0">
              <Adjunto rel={p} miniatura={props.miniatura} preview={props.preview} renderPdf={props.renderPdf} />
              <Quitar
                label={t("chat.attachments.remove", { name: nombreDe(p) })}
                onClick={() => props.onQuitar(p)}
              />
            </div>
          )}
        </For>
        <For each={props.cajas}>
          {(caja) => (
            <div class="group relative shrink-0">
              <Show when={caja.progreso} fallback={<EsqueletoDeAdjunto forma={caja.forma} />}>
                {(p) => <TarjetaEnCamino progreso={p()} />}
              </Show>
              <Quitar label={t("chat.attachments.remove_pending")} onClick={() => props.onCancelar(caja.id)} />
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

/**
 * Un archivo en subida: mismo cuadro de `size-14` que los demás adjuntos,
 * con un solo anillo circular de progreso que se llena y muestra el porcentaje en el centro.
 */
function TarjetaEnCamino(props: { progreso: ProgresoDeCaja }) {
  const pct = () => (props.progreso.total > 0 ? Math.min(100, Math.floor((props.progreso.hecho / props.progreso.total) * 100)) : 0);
  const fase = () => (props.progreso.fase === "llevando" ? t("chat.attachments.fetching", { pct: pct() }) : t("chat.attachments.uploading", { pct: pct() }));
  const radio = 16;
  const circunferencia = 2 * Math.PI * radio;
  const offset = () => circunferencia - (pct() / 100) * circunferencia;
  return (
    <div
      class="relative flex size-14 items-center justify-center overflow-hidden rounded-[var(--radius-tile)] border border-border bg-surface-muted motion-safe:animate-tile-in"
      title={`${props.progreso.nombre} — ${fase()}`}
      aria-label={`${props.progreso.nombre}: ${fase()}`}
      aria-busy="true"
      data-attachment-uploading=""
    >
      <svg viewBox="0 0 40 40" class="size-10 shrink-0 text-primary" aria-hidden="true">
        <circle cx="20" cy="20" r={radio} fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="2.5" />
        <circle
          cx="20"
          cy="20"
          r={radio}
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-dasharray={circunferencia.toFixed(1)}
          stroke-dashoffset={offset().toFixed(1)}
          transform="rotate(-90 20 20)"
          class="transition-[stroke-dashoffset] duration-200 ease-out"
        />
      </svg>
      <span class="pointer-events-none absolute text-2xs leading-none font-semibold tabular-nums text-neutral-950">
        {`${pct()}%`}
      </span>
    </div>
  );
}

/** El archivo que no se puede enseñar: cuadro compacto con ícono y extensión. */
function Tarjeta(props: { rel: string }) {
  return (
    <div
      class="flex size-14 flex-col items-center justify-center gap-1 overflow-hidden rounded-[var(--radius-tile)] border border-border bg-neutral-100 px-1.5 text-center motion-safe:animate-tile-in"
      title={nombreDe(props.rel)}
      data-attachment-card=""
    >
      <FileText size={18} class="shrink-0 text-neutral-500" aria-hidden="true" />
      <span class="max-w-full truncate text-2xs leading-none font-medium tracking-wide text-neutral-700 uppercase">
        {extensionDe(props.rel) || t("chat.attachments.file_type_unknown")}
      </span>
    </div>
  );
}
