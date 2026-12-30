/**
 * Los adjuntos de un turno que corre en otra máquina. Al adjuntar, la copia
 * queda en el motor de la ventana (`prepare_attachments`), y una ruta de esta
 * Mac no le sirve a la VM: el agente de allá no la puede abrir. Antes de
 * mandar, cada archivo viaja: lo que no es imagen, por partes a S3, de cualquier
 * tipo y tamaño (`attachment_url_v1`); una imagen, como bytes al motor de la
 * tarea (`guardar_adjunto`), y si no cabe, también por partes. Solo un motor
 * que consta que no trae archivos por URL recibe PDF y textos como bytes.
 */
import { IMAGE_MIMES, isImageMime, MAX_UPLOAD_BYTES, mimeOfAttachment } from "../../../../engine-client/src/index.ts";

export type AttachmentMover = {
  /** La máquina del turno anuncia `attachment_documents_v1`. */
  documents: boolean;
  /** La miniatura o los bytes del archivo en la máquina de la ventana (`preview_file`). */
  read: (path: string) => Promise<PreviewPayload>;
  /** Guarda los bytes en la máquina de la tarea y devuelve su ruta allá. */
  save: (mime: string, data: string, name: string) => Promise<string>;
  /** `prepare_attachments` en la máquina de la tarea. */
  prepare: (paths: string[]) => Promise<string[]>;
  /**
   * El camino sin tope, salvo que conste que la máquina de la tarea no lo tiene
   * (`attachment_url_v1`): el motor de aquí sube el archivo por partes a S3 (`attachment_upload_part`)
   * y el de la tarea lo trae. Devuelve la ruta allá. Sin ella, `NotMovable`.
   */
  large?: (path: string) => Promise<string>;
};

/** Lo que `preview_file` devuelve y sirve para llevar el archivo. */
type PreviewPayload = { data_url?: string | null; pdf?: string | null; text?: string | null; truncated?: boolean };

/**
 * Los de texto que el motor de la tarea acepta (`DOCUMENT_MIMES`). `preview_file`
 * los devuelve enteros hasta 512 KB, y solo si son UTF-8: entonces el texto es
 * el archivo, byte por byte.
 */
const TEXT_MIMES = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);

/**
 * Lo que no se puede llevar a un motor sin `attachment_url_v1`: no cabe en un
 * mensaje o no es de un tipo que acepte. Un archivo que no se pudo leer no es
 * esto: sale su propio error.
 */
export class NotMovable extends Error {
  readonly names: string[];
  constructor(names: string[]) {
    super(`not_movable: ${names.join(", ")}`);
    this.names = names;
  }
}

const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function payload(preview: PreviewPayload | null | undefined, name: string): { mime: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(preview?.data_url ?? "");
  if (m && (IMAGE_MIMES as readonly string[]).includes(m[1])) return { mime: m[1], data: m[2] };
  if (preview?.pdf) return { mime: "application/pdf", data: preview.pdf };
  const mime = mimeOfAttachment("", name);
  if (mime && TEXT_MIMES.has(mime) && typeof preview?.text === "string" && !preview.truncated) {
    return { mime, data: base64Utf8(preview.text) };
  }
  return null;
}

/** Una imagen puede ir como bytes; sin extensión, puede ser una pegada y lo dice su contenido. */
function mayTravelAsImage(name: string): boolean {
  const mime = mimeOfAttachment("", name);
  return mime ? isImageMime(mime) : !name.includes(".");
}

/**
 * Las rutas de `paths` en la máquina de la tarea, en el mismo orden. Lee todas
 * antes de subir ninguna: si una no se puede llevar, no deja copias a medias
 * en la otra máquina y el mensaje no sale.
 */
export async function moveAttachments(paths: string[], c: AttachmentMover): Promise<string[]> {
  if (paths.length === 0) return [];
  const read = await Promise.all(paths.map(async (path) => {
    const name = nameOf(path);
    if (c.large && !mayTravelAsImage(name)) return { path, file: null };
    try {
      return { path, file: payload(await c.read(path), name) };
    } catch (error) {
      // Por partes no hace falta la vista previa, y si el archivo ya no está, ese camino dice su propio error.
      if (c.large) return { path, file: null };
      throw error;
    }
  }));
  const bytes = (r: (typeof read)[number]) => !!r.file
    && (c.documents || isImageMime(r.file.mime))
    && r.file.data.length * 0.75 <= MAX_UPLOAD_BYTES;
  const refused = read.filter((r) => !bytes(r)).map((r) => nameOf(r.path));
  if (refused.length && !c.large) throw new NotMovable(refused);
  const saved: string[] = [];
  for (const r of read) saved.push(bytes(r) ? await c.save(r.file!.mime, r.file!.data, nameOf(r.path)) : await c.large!(r.path));
  return c.prepare(saved);
}

/**
 * Como `moveAttachments`, pero solo lleva las que no están ya en la máquina
 * del turno (`here`); las demás conservan su ruta y su lugar.
 */
export async function attachmentsOn(paths: string[], here: (path: string) => boolean, c: AttachmentMover): Promise<string[]> {
  const moving = paths.filter((p) => !here(p));
  if (moving.length === 0) return paths;
  const moved = await moveAttachments(moving, c);
  return paths.map((p) => (here(p) ? p : moved.shift()!));
}
