import { createResource, createSignal, Show, For, Suspense, useContext, type JSX } from "solid-js";
import { openExternal } from "../queries";
import X from "lucide-solid/icons/x";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import FileText from "lucide-solid/icons/file-text";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { extensionDe, nombreDe } from "../../../../ui/src/lib/steps";
import type { Preview } from "../../../../ui/src/lib/preview.ts";
import { Pressable } from "../../../../ui/src/Pressable";
import { ProgressBar } from "../../../../ui/src/ProgressBar";
import { pareceImagen, type ProgresoDeCaja } from "../model/attachmentSlots";
export { pareceImagen };
import { mayHaveImageThumbnail } from "../../../../ui/src/lib/attachment-mime";
import { DownloadButton } from "../../../../ui/src/DownloadButton";
import { FileBytesSource, useFileMachine } from "../../../../ui/src/fileMachine";
import { bytesFromPreview, readFileForDownload } from "../../../../ui/src/lib/file-download";
import { bytesFromDataUrl } from "../../../../host/src/save-file.ts";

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
export function esperaCuadrada(rel: string) {
  return mayHaveImageThumbnail(rel);
}

/** La caja vacía mientras sube o llega la miniatura: siempre cuadrada (`size-14`) con loader visible. */
export function EsqueletoDeAdjunto(_props?: { forma?: "imagen" | "archivo" }) {
  return (
    <div
      class="relative flex size-14 items-center justify-center overflow-hidden rounded-xl border border-border bg-neutral-100 motion-safe:animate-tile-in"
      aria-busy="true"
      data-attachment-skeleton=""
    >
      <svg
        viewBox="0 0 22 22"
        class="size-5 text-neutral-700 motion-safe:animate-spin"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="8" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="2.2" />
        <path
          d="M11 3a8 8 0 0 1 8 8"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
        />
      </svg>
      <div class="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-border" aria-hidden="true">
        <div class="h-full w-1/3 rounded-full bg-neutral-700 motion-safe:animate-barrido" />
      </div>
    </div>
  );
}

/** Una fila de miniaturas que desborda: la rueda vertical la recorre de lado. */
export function rodarEnHorizontal(e: WheelEvent & { currentTarget: HTMLElement }) {
  const fila = e.currentTarget;
  if (e.deltaX !== 0 || fila.scrollWidth <= fila.clientWidth) return;
  fila.scrollLeft += e.deltaY;
  e.preventDefault();
}
export function Adjunto(props: {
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
  const [fallo, setFallo] = createSignal(false);
  const [documento, setDocumento] = createSignal<Preview | null>(null);
  const pdf = () => {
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
  const abrir = async () => {
    if (imagen()) {
      setFallo(false);
      setAbierta(true);
      return;
    }
    if (props.preview) {
      try {
        const p = await props.preview(props.rel);
        if (p && ((p.kind === "pdf" && p.pdf) || (p.kind === "text" && p.text !== null))) {
          setDocumento(p);
          setFallo(false);
          setAbierta(true);
          return;
        }
      } catch {
        // Se cae al camino del sistema, que es el que ya existía.
      }
    }
    if (/^(\/|[a-z]:[\\/]|\\\\)/i.test(props.rel)) {
      try {
        await openExternal(props.rel);
      } catch {
        setFallo(true);
        setAbierta(true);
      }
    } else {
      setFallo(true);
      setAbierta(true);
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
              class="size-14 rounded-xl border border-border object-cover motion-safe:animate-tile-in"
            />
          )}
        </Show>
      </Pressable>
      <Dialog open={abierta()} onOpenChange={setAbierta}>
        <DialogContent
          class={cn("flex max-h-full w-full max-w-[1100px] flex-col gap-3", pdf() && "h-[85vh]")}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
        >
          <div class="flex items-center justify-between gap-3">
            <DialogTitle class="min-w-0 truncate text-sm">{nombreDe(props.rel)}</DialogTitle>
            <div class="flex shrink-0 items-center gap-1">
              {/* Sin vista previa (un `.zip`, un binario) se baja igual si la tarea tiene lector. */}
              <Show when={!fallo() || delArbol}>
                <DownloadButton name={nombreDe(props.rel)} read={paraBajar} />
              </Show>
              <Dialog.CloseButton class="shrink-0 rounded p-1 hover:bg-surface-muted" aria-label={t("chat.attachments.close")}>
                <X size={18} />
              </Dialog.CloseButton>
            </div>
          </div>
          <Show when={!fallo()} fallback={<p class="text-sm text-error-strong">{t("chat.attachments.open_failed")}</p>}>
            <Show when={pdf()} fallback={
              <Show when={texto()} fallback={
                <img src={imagen() ?? documento()?.data_url ?? undefined} alt={nombreDe(props.rel)} class="min-h-0 max-h-[75vh] w-full object-contain" />
              }>
                {(contenido) => (
                  <pre class="m-0 max-h-[75vh] overflow-auto rounded-md border border-border bg-surface-muted px-3 py-2.5 font-mono text-xs whitespace-pre-wrap">
                    {contenido()}
                  </pre>
                )}
              </Show>
            }>
              {(data) => (
                <div class="min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-surface-muted">
                  <Suspense fallback={null}>
                    {props.renderPdf({ base64: data(), name: props.rel })}
                  </Suspense>
                </div>
              )}
            </Show>
          </Show>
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
 * Un archivo grande en camino: mismo cuadro de `size-14` que los demás adjuntos,
 * con el porcentaje debajo del ícono y una barra fina al pie. Primero sube y
 * después la máquina de la tarea lo trae («Llevando a la máquina…»).
 */
function TarjetaEnCamino(props: { progreso: ProgresoDeCaja }) {
  const pct = () => (props.progreso.total > 0 ? Math.min(100, Math.floor((props.progreso.hecho / props.progreso.total) * 100)) : 0);
  const fase = () => (props.progreso.fase === "llevando" ? t("chat.attachments.fetching", { pct: pct() }) : t("chat.attachments.uploading", { pct: pct() }));
  const radio = 8;
  const circunferencia = 2 * Math.PI * radio;
  const offset = () => circunferencia - (pct() / 100) * circunferencia;
  return (
    <div
      class="relative flex size-14 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-border bg-neutral-100 px-1.5 text-center motion-safe:animate-tile-in"
      title={`${props.progreso.nombre} — ${fase()}`}
      aria-label={`${props.progreso.nombre}: ${fase()}`}
      aria-busy="true"
      data-attachment-uploading=""
    >
      <svg viewBox="0 0 22 22" class="size-5 shrink-0 text-neutral-950" aria-hidden="true">
        <circle cx="11" cy="11" r={radio} fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="2.2" />
        <circle
          cx="11"
          cy="11"
          r={radio}
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-dasharray={circunferencia.toFixed(1)}
          stroke-dashoffset={offset().toFixed(1)}
          transform="rotate(-90 11 11)"
          class="transition-[stroke-dashoffset] duration-200 ease-out"
        />
      </svg>
      <span class="max-w-full truncate text-2xs leading-none font-medium tabular-nums text-neutral-700">
        {`${pct()}%`}
      </span>
      <ProgressBar
        class="absolute inset-x-0 bottom-0 h-0.5 rounded-none"
        value={props.progreso.hecho}
        max={props.progreso.total}
        label={fase()}
      />
    </div>
  );
}

/** El archivo que no se puede enseñar: cuadro compacto con ícono y extensión. */
function Tarjeta(props: { rel: string }) {
  return (
    <div
      class="flex size-14 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-border bg-neutral-100 px-1.5 text-center motion-safe:animate-tile-in"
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
