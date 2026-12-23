// Color estable de una carpeta: FNV-1a de 32 bits sobre su id, sin guardar nada.
export const FOLDER_PALETTE = ["#a78bfa", "#38bdf8", "#f59e0b", "#f472b6", "#34d399", "#fb7185", "#60a5fa", "#facc15"] as const;

export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** El color de la carpeta en la lista plana: el cuadrado que la identifica. */
export const folderColor = (id: string): string => FOLDER_PALETTE[fnv1a(id) % FOLDER_PALETTE.length];
