import { DataTable } from "../../../../ui/src/DataTable";
import { t } from "../../../../ui/src/lib/i18n";
import { columnLetters, type XlsxTable } from "../../../../ui/src/lib/xlsx";

/** La primera hoja de un `.xlsx` como tabla, cuando la máquina no puede convertirlo a PDF. */
export default function SheetPreview(props: { table: XlsxTable }) {
  const headers = () => {
    const width = props.table.rows.reduce((most, row) => Math.max(most, row.length), 0);
    return Array.from({ length: width }, (_, column) => columnLetters(column));
  };
  return (
    <DataTable
      class="h-full"
      headers={headers()}
      rows={props.table.rows}
      cell={(row, column) => row[column] ?? ""}
      truncatedNote={t(props.table.truncated ? "chat.file.sheet_only_truncated" : "chat.file.sheet_only")}
    />
  );
}
