/**
 * Adjuntar desde el navegador, que no tiene rutas: el `File` viaja como bytes.
 * Solo lo carga la web (`capabilities().browserFiles`); el escritorio no lo baja.
 */
import type { Accessor } from "solid-js";
import {
  attachmentAccept,
  isImageMime,
  mimeOfAttachment,
} from "../../../../engine-client/src/index.ts";
import { base64De } from "../../../../host/src/clipboard";
import { lista } from "../../../../ui/src/lib/format";
import { t } from "../../../../ui/src/lib/i18n";
import { asFailure, type Failure } from "../../../../ui/src/Failure";
import { resolveAttachmentRoute } from "./attachmentRoute";
import type { FormaDeCaja, ProgresoDeCaja } from "./attachmentSlots";

/** Sube un archivo grande y devuelve su ruta en la máquina de la tarea. */
export type UploadLargeAttachment = (file: File, progreso: (p: Omit<ProgresoDeCaja, "nombre">) => void, signal: AbortSignal) => Promise<string>;

type Conversacion = {
  puede: () => boolean;
  /** Falso si consta que la máquina del turno no tiene `attachment_documents_v1`: entonces, solo imágenes. */
  documentos: () => boolean;
  /** Falso si consta que la máquina del turno no tiene `attachment_url_v1`; si no, lo grande y cualquier tipo van por partes. */
  grandes: () => boolean;
  marcar: (caja: DOMRect | null) => void;
  conversacion: Accessor<unknown>;
  pegar: (mime: string, datos: string, nombre?: string) => Promise<string>;
  /** Sin ella (Desk sin la ruta) lo grande se avisa como «la máquina se está actualizando». */
  uploadLargeAttachment?: UploadLargeAttachment;
  agregar: (rutas: string[], contar?: boolean) => Promise<boolean>;
  fallo: (f: Failure | null) => void;
  reservar: (formas: FormaDeCaja[]) => { ordenesCanceladas: () => number[]; cerrar: (noLlegaron: number) => void };
  reservarGrande: (forma: FormaDeCaja, nombre: string, total: number, cancelar: () => void) => {
    progreso: (p: Omit<ProgresoDeCaja, "nombre">) => void;
    cerrar: () => void;
  };
  descartar: (ordenes: number[]) => void;
};

const esAbort = (e: unknown) => (e as { name?: unknown } | null)?.name === "AbortError";

// Mantener vivo el `<input>` montado en el DOM hasta que dispare `change` o `cancel`:
// en iOS/iPadOS Safari un input huérfano fuera del DOM puede recolectarse antes de que
// Fotos termine de preparar/exportar un video (.mov/HEVC), perdiendo `onchange` en silencio.
let selectorActivo: HTMLInputElement | null = null;
function soltarSelector(input: HTMLInputElement) {
  input.remove();
  if (selectorActivo === input) selectorActivo = null;
}

export function adjuntador(c: Conversacion) {
  /** Un archivo grande va solo: su caja al final, su progreso y su «×». No frena a los demás. */
  function uploadOneLargeFile(f: File, uploadLargeAttachment: UploadLargeAttachment) {
    const conversation = c.conversacion();
    const control = new AbortController();
    const mime = mimeOfAttachment(f.type, f.name);
    const caja = c.reservarGrande(mime && isImageMime(mime) ? "imagen" : "archivo", f.name, f.size, () => control.abort());
    void (async () => {
      try {
        const ruta = await uploadLargeAttachment(f, caja.progreso, control.signal);
        // La subida fue a la máquina de esta conversación: si la persona ya está en otra, no se mezcla.
        if (!control.signal.aborted && conversation === c.conversacion()) {
          caja.cerrar();
          await c.agregar([ruta], false);
        }
      } catch (err) {
        if (!control.signal.aborted && !esAbort(err) && conversation === c.conversacion()) c.fallo(asFailure(err));
      } finally {
        caja.cerrar();
      }
    })();
  }

  async function subir(files: File[]) {
    if (!c.puede() || files.length === 0) return;
    const conversation = c.conversacion();
    const machine = { documents: c.documentos(), large: c.grandes() && !!c.uploadLargeAttachment };
    const admitidos: File[] = [];
    const grandes: File[] = [];
    const actualizando: string[] = [];
    for (const f of files) {
      const route = resolveAttachmentRoute(f, machine);
      if (route === "bytes") admitidos.push(f);
      else if (route === "parts") grandes.push(f);
      else actualizando.push(f.name);
    }
    c.fallo(null);
    for (const f of grandes) uploadOneLargeFile(f, c.uploadLargeAttachment!);
    // Una caja por archivo desde el primer byte: `agregar` no vuelve a contarlas.
    const reserva = admitidos.length
      ? c.reservar(admitidos.map((f) => (isImageMime(mimeOfAttachment(f.type, f.name)!) ? "imagen" : "archivo")))
      : null;
    let ok = false;
    try {
      const rutas: string[] = [];
      for (const f of admitidos) {
        const mime = mimeOfAttachment(f.type, f.name)!;
        rutas.push(await c.pegar(mime, await base64De(f), f.name));
      }
      ok = rutas.length ? await c.agregar(rutas, false) : true;
      if (ok && reserva && conversation === c.conversacion()) c.descartar(reserva.ordenesCanceladas());
      if (actualizando.length && conversation === c.conversacion()) {
        c.fallo({
          what: t("chat.attachments.machine_updating", { names: lista(actualizando) }),
          detail: "machine_updating",
        });
      }
    } catch (err) {
      if (conversation === c.conversacion()) c.fallo(asFailure(err));
    } finally {
      if (reserva) reserva.cerrar(ok ? reserva.ordenesCanceladas().length : admitidos.length);
    }
  }

  return {
    elegir() {
      if (selectorActivo) soltarSelector(selectorActivo);
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.tabIndex = -1;
      input.setAttribute("aria-hidden", "true");
      input.style.position = "fixed";
      input.style.top = "-1px";
      input.style.left = "-1px";
      input.style.width = "1px";
      input.style.height = "1px";
      input.style.opacity = "0";
      input.style.pointerEvents = "none";
      // Con `attachment_url_v1` se adjunta cualquier archivo: sin filtro de tipo.
      if (!(c.grandes() && c.uploadLargeAttachment)) input.accept = attachmentAccept(c.documentos());
      input.addEventListener("change", () => {
        const elegidos = [...(input.files ?? [])];
        soltarSelector(input);
        void subir(elegidos);
      }, { once: true });
      input.addEventListener("cancel", () => soltarSelector(input), { once: true });
      selectorActivo = input;
      document.body.appendChild(input);
      input.click();
    },
    /** El `drop` de HTML5 sobre la conversación; devuelve cómo quitarlo. */
    escuchar(zona: HTMLElement): () => void {
      const conArchivos = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
      const encima = (e: DragEvent) => {
        if (!conArchivos(e)) return;
        e.preventDefault();
        c.marcar(c.puede() ? zona.getBoundingClientRect() : null);
      };
      const fuera = (e: DragEvent) => {
        if (!zona.contains(e.relatedTarget as Node | null)) c.marcar(null);
      };
      const soltar = (e: DragEvent) => {
        if (!conArchivos(e)) return;
        e.preventDefault();
        c.marcar(null);
        void subir([...(e.dataTransfer?.files ?? [])]);
      };
      const eventos = [["dragenter", encima], ["dragover", encima], ["dragleave", fuera], ["drop", soltar]] as const;
      for (const [tipo, f] of eventos) zona.addEventListener(tipo, f);
      return () => {
        for (const [tipo, f] of eventos) zona.removeEventListener(tipo, f);
      };
    },
  };
}
