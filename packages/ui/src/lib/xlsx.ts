/**
 * Lector mínimo sin dependencias externas para archivos `.xlsx` (OOXML ZIP).
 * Usa `DecompressionStream("deflate-raw")` y `DOMParser` nativos del navegador / WebView
 * con límites estrictos de tamaño y filas para evitar zip-bombs o congelar la UI.
 */

export type ParsedSheetTable = {
  rows: string[][];
  truncated: boolean;
  sheetName?: string;
};

const MAX_COMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 2_000;
const MAX_COLS = 100;

type ZipEntry = {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function listZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_COMPRESSED_BYTES) return entries;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minOffset = Math.max(0, bytes.byteLength - 65_557);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (readU32(view, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return entries;

  const totalEntries = readU16(view, eocd + 10);
  const centralOffset = readU32(view, eocd + 16);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let pos = centralOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= bytes.byteLength; i++) {
    if (readU32(view, pos) !== 0x02014b50) break;
    const compressionMethod = readU16(view, pos + 10);
    const compressedSize = readU32(view, pos + 20);
    const uncompressedSize = readU32(view, pos + 24);
    const nameLen = readU16(view, pos + 28);
    const extraLen = readU16(view, pos + 30);
    const commentLen = readU16(view, pos + 32);
    const localHeaderOffset = readU32(view, pos + 42);
    if (pos + 46 + nameLen > bytes.byteLength) break;
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("deflate_raw_unsupported");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength) as unknown as BufferSource);
  await writer.close();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_ENTRY_BYTES) {
        await reader.cancel();
        throw new Error("xlsx_entry_too_large");
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function extractEntryText(bytes: Uint8Array, entry: ZipEntry): Promise<string | null> {
  if (entry.uncompressedSize > MAX_ENTRY_BYTES || entry.compressedSize > MAX_COMPRESSED_BYTES) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.byteLength || readU32(view, off) !== 0x04034b50) return null;
  const nameLen = readU16(view, off + 26);
  const extraLen = readU16(view, off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) return null;
  const slice = bytes.subarray(dataStart, dataEnd);
  let raw: Uint8Array;
  if (entry.compressionMethod === 0) {
    raw = slice;
  } else if (entry.compressionMethod === 8) {
    raw = await inflateRaw(slice);
  } else {
    return null;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(raw);
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    let text = "";
    let tm: RegExpExecArray | null;
    tRe.lastIndex = 0;
    while ((tm = tRe.exec(m[1] ?? "")) !== null) {
      text += decodeXmlEntities(tm[1] ?? "");
    }
    out.push(text);
  }
  return out;
}

function parseWorksheetXml(xml: string, sharedStrings: readonly string[]): ParsedSheetTable {
  const rows: string[][] = [];
  let truncated = false;
  let maxCols = 0;
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let rm: RegExpExecArray | null;

  while ((rm = rowRe.exec(xml)) !== null) {
    if (rows.length >= MAX_ROWS) {
      truncated = true;
      break;
    }
    const rowCells: string[] = [];
    let cm: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(rm[1] ?? "")) !== null) {
      const attrs = cm[1] ?? "";
      const inner = cm[2] ?? "";
      const refMatch = /\br="([A-Za-z]+\d+)"/.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]!) : rowCells.length;
      if (colIdx >= MAX_COLS) {
        truncated = true;
        continue;
      }
      const cellType = typeMatch?.[1] ?? "";
      let value = "";
      if (cellType === "inlineStr") {
        const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);
        value = decodeXmlEntities(tMatch?.[1] ?? "");
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const rawVal = decodeXmlEntities(vMatch?.[1] ?? "");
        if (cellType === "s") {
          const idx = Number(rawVal);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : rawVal;
        } else if (cellType === "b") {
          value = rawVal === "1" ? "true" : "false";
        } else {
          value = rawVal;
        }
      }
      while (rowCells.length < colIdx) rowCells.push("");
      rowCells[colIdx] = value;
      if (colIdx + 1 > maxCols) maxCols = colIdx + 1;
    }
    if (rowCells.some((c) => c !== "")) {
      rows.push(rowCells);
    }
  }

  for (const row of rows) {
    while (row.length < maxCols) row.push("");
  }
  return { rows, truncated };
}

/**
 * Parsea un buffer `.xlsx` y devuelve las filas de la primera hoja.
 * Nunca lanza ante archivos malformados: devuelve tabla vacía si no es un `.xlsx` válido.
 */
export async function parseXlsxTable(bytes: Uint8Array): Promise<ParsedSheetTable> {
  try {
    const entries = listZipEntries(bytes);
    if (entries.size === 0) return { rows: [], truncated: false };
    const sharedEntry = entries.get("xl/sharedStrings.xml");
    const sharedXml = sharedEntry ? await extractEntryText(bytes, sharedEntry) : null;
    const sharedStrings = sharedXml ? parseSharedStrings(sharedXml) : [];

    const sheetEntry =
      entries.get("xl/worksheets/sheet1.xml") ??
      [...entries.entries()].find(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))?.[1];
    if (!sheetEntry) return { rows: [], truncated: false };

    const sheetXml = await extractEntryText(bytes, sheetEntry);
    if (!sheetXml) return { rows: [], truncated: false };

    const workbookEntry = entries.get("xl/workbook.xml");
    const workbookXml = workbookEntry ? await extractEntryText(bytes, workbookEntry) : null;
    const sheetNameMatch = workbookXml ? /<sheet\b[^>]*\bname="([^"]+)"/.exec(workbookXml) : null;

    const parsed = parseWorksheetXml(sheetXml, sharedStrings);
    return {
      ...parsed,
      ...(sheetNameMatch?.[1] ? { sheetName: decodeXmlEntities(sheetNameMatch[1]) } : {}),
    };
  } catch {
    return { rows: [], truncated: false };
  }
}
