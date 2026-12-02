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
