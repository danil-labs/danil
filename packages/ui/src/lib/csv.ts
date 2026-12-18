/** El lector de tablas vive en `./chat/table.ts`: el teléfono pinta los mismos CSV. */
export * from "./chat/table.ts";

/**
 * El encabezado de una tabla irregular: la primera fila rellenada con `""` hasta la fila más ancha.
 * Sin esto, `DataTable` (que recorre las columnas del encabezado) escondería las celdas sobrantes.
 */
export function paddedHeader(rows: readonly (readonly string[])[]): string[] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const header = [...(rows[0] ?? [])];
  while (header.length < width) header.push("");
  return header;
}
