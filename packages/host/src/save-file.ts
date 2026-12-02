/** Los bytes de un archivo y su tipo, listos para bajarse. */
export type FileBytes = { bytes: Uint8Array; mime: string };

/** El nombre sin la carpeta: lo que el navegador propone al guardar. */
export const fileNameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) || path;

/** Base64 sin cabecera a bytes. */
export function bytesFromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Un `data:` a bytes, sin `fetch`: la política de la ventana no deja pedir `data:` por red. */
export function bytesFromDataUrl(url: string): FileBytes | null {
  const match = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/is.exec(url);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  try {
    const bytes = match[3] ? bytesFromBase64(match[4]) : new TextEncoder().encode(decodeURIComponent(match[4]));
    return { bytes, mime };
  } catch {
    return null;
  }
}

/**
 * Lo guarda en el equipo de quien mira, como descarga del navegador. Es el
 * mismo camino en la web y en la ventana: la ventana no tiene una orden que
 * escriba bytes en una ruta elegida, y un archivo de otra máquina no se puede
 * «abrir afuera» aquí.
 */
export function saveFile(name: string, file: FileBytes) {
  const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileNameOf(name);
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
