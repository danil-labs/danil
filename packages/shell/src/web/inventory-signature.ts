export type InventorySignatureRow = {
  group: { context: string };
  machine: {
    machine_id: string;
    state?: string | null;
    connection?: string | null;
    name?: string | null;
    organization_id?: string | null;
  };
};

/** Firma determinista ordenada sobre `[context, machine_id, state, connection, name, organization_id]`. */
export function inventorySignature(rows: readonly InventorySignatureRow[]): string {
  return rows
    .map((row) =>
      JSON.stringify([
        row.group.context,
        row.machine.machine_id,
        row.machine.state ?? "",
        row.machine.connection ?? "",
        row.machine.name ?? "",
        row.machine.organization_id ?? "",
      ]),
    )
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .join("\n");
}

/**
 * Si una firma nueva avisa (`harness:service-resync` + `harness:machines`). `previous` es `undefined` hasta la
 * primera lista de la carga: esa se anota sin avisar, porque quien escucha ya leyó al montar y repetirlo era
 * una segunda lectura de atención, material, cuenta y almacenamiento en cada arranque. Tras un fallo la firma
 * vuelve a `null` y la lista que regresa sí avisa (el servicio se repuso).
 */
export function inventoryChanged(previous: string | null | undefined, next: string): boolean {
  return previous !== undefined && previous !== next;
}
