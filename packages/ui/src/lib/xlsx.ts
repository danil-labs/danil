/**
 * Lector ligero de hojas `.xlsx` (OOXML) para el visor de archivos de plugins (`ui.viewers[]`).
 * Sin dependencias externas: lee el directorio central ZIP, descomprime concurrentemente
 * `xl/sharedStrings.xml` y la primera hoja con `DecompressionStream("deflate-raw")`
 * bajo límites estrictos por entrada y acumulados (anti zip-bomb), y extrae celdas con
 * un escáner XML lineal O(N) sin regex con backtracking.
 */

export type XlsxTable = {
  sheetName?: string;
  rows: string[][];
  truncated: boolean;
};

const MAX_ROWS = 500;
const MAX_TOTAL_ROWS_SCANNED = 2000;
const MAX_COLS = 64;
const MAX_SHARED_STRINGS = 100_000;
const MAX_ZIP_ENTRIES = 256;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (readU32(bytes, i) === 0x06054b50) return i;
  }
  return -1;
}

function parseZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) return entries;
  const count = Math.min(readU16(bytes, eocd + 10), MAX_ZIP_ENTRIES);
  let offset = readU32(bytes, eocd + 16);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let i = 0; i < count && offset + 46 <= bytes.length; i++) {
    if (readU32(bytes, offset) !== 0x02014b50) break;
    const method = readU16(bytes, offset + 10);
    const compressedSize = readU32(bytes, offset + 20);
    const uncompressedSize = readU32(bytes, offset + 24);
    const nameLen = readU16(bytes, offset + 28);
    const extraLen = readU16(bytes, offset + 30);
    const commentLen = readU16(bytes, offset + 32);
    const localHeaderOffset = readU32(bytes, offset + 42);
    if (offset + 46 + nameLen > bytes.length) break;
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRawBounded(
  compressed: Uint8Array,
  maxBytes: number,
  budget: { remaining: number },
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new Error("xlsx_deflate_unsupported");
  }
  const limit = Math.min(maxBytes, budget.remaining);
  if (limit <= 0) throw new Error("xlsx_entry_too_large");

  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  let aborted = false;
  let total = 0;
  const chunks: Uint8Array[] = [];

  const writePromise = (async () => {
    try {
      const CHUNK_SIZE = 32 * 1024;
      for (let off = 0; off < compressed.byteLength; off += CHUNK_SIZE) {
        if (aborted) return;
        const slice = compressed.subarray(off, Math.min(off + CHUNK_SIZE, compressed.byteLength));
        await writer.write(new Uint8Array(slice));
      }
      if (!aborted) await writer.close();
    } catch {
      // Cancelado por límite excedido o error de lectura.
    }
  })();

  const readPromise = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > limit) {
          aborted = true;
          await reader.cancel("xlsx_entry_too_large").catch(() => {});
          await writer.abort("xlsx_entry_too_large").catch(() => {});
          throw new Error("xlsx_entry_too_large");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  })();

  await Promise.all([readPromise, writePromise]);
  budget.remaining -= total;
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return merged;
}

async function readZipEntryText(
  bytes: Uint8Array,
  entry: ZipEntry,
  budget: { remaining: number },
): Promise<string | null> {
  if (entry.uncompressedSize > MAX_ENTRY_BYTES || entry.uncompressedSize > budget.remaining) {
    throw new Error("xlsx_entry_too_large");
  }
  const lh = entry.localHeaderOffset;
  if (lh + 30 > bytes.length || readU32(bytes, lh) !== 0x04034b50) return null;
  const nameLen = readU16(bytes, lh + 26);
  const extraLen = readU16(bytes, lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) return null;
  const slice = bytes.subarray(dataStart, dataEnd);
  let raw: Uint8Array;
  if (entry.method === 0) {
    if (slice.byteLength > MAX_ENTRY_BYTES || slice.byteLength > budget.remaining) {
      throw new Error("xlsx_entry_too_large");
    }
    budget.remaining -= slice.byteLength;
    raw = slice;
  } else if (entry.method === 8) {
    raw = await inflateRawBounded(slice, MAX_ENTRY_BYTES, budget);
  } else {
    return null;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(raw);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, "&");
}

/** El nombre de una columna por su posición: 0 es A, 26 es AA. */
export function columnLetters(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnLettersToIndex(ref: string): number {
  let col = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      col = col * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      col = col * 26 + (code - 96);
    } else {
      break;
    }
  }
  return Math.max(0, col - 1);
}

/**
 * Escáner lineal O(N) de etiquetas XML (sin regex lazy ni backtracking).
 * Devuelve el siguiente bloque `<tag ...>inner</tag>` o `<tag .../>` a partir de `from`.
 */
function nextElement(
  xml: string,
  tagName: string,
  from: number,
): { attrs: string; inner: string; nextPos: number } | null {
  const openPrefix = `<${tagName}`;
  const closeTag = `</${tagName}>`;
  let idx = from;
  while (idx < xml.length) {
    const start = xml.indexOf(openPrefix, idx);
    if (start < 0) return null;
    const afterName = start + openPrefix.length;
    const ch = xml.charCodeAt(afterName);
    // Verificar límite de nombre de etiqueta (`>`, `/`, espacio, tab, CR, LF).
    if (ch !== 62 && ch !== 47 && ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13) {
      idx = afterName;
      continue;
    }
    const openEnd = xml.indexOf(">", afterName);
    if (openEnd < 0) return null;
    if (xml.charCodeAt(openEnd - 1) === 47) {
      const attrs = xml.slice(afterName, openEnd - 1);
      return { attrs, inner: "", nextPos: openEnd + 1 };
    }
    const attrs = xml.slice(afterName, openEnd);
    const closeIdx = xml.indexOf(closeTag, openEnd + 1);
    if (closeIdx < 0) return null;
    return {
      attrs,
      inner: xml.slice(openEnd + 1, closeIdx),
      nextPos: closeIdx + closeTag.length,
    };
  }
  return null;
}

function readXmlAttr(attrs: string, name: string): string | null {
  const needle = `${name}=`;
  let pos = 0;
  while (pos < attrs.length) {
    const idx = attrs.indexOf(needle, pos);
    if (idx < 0) return null;
    if (idx > 0 && attrs.charCodeAt(idx - 1) > 32) {
      pos = idx + needle.length;
      continue;
    }
    const qPos = idx + needle.length;
    const quote = attrs.charAt(qPos);
    if (quote !== '"' && quote !== "'") return null;
    const end = attrs.indexOf(quote, qPos + 1);
    if (end < 0) return null;
    return attrs.slice(qPos + 1, end);
  }
  return null;
}

function collectTText(xml: string): string {
  let out = "";
  let pos = 0;
  while (pos < xml.length) {
    const el = nextElement(xml, "t", pos);
    if (!el) break;
    out += decodeXmlEntities(el.inner);
    pos = el.nextPos;
  }
  return out;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let pos = 0;
  while (pos < xml.length && strings.length < MAX_SHARED_STRINGS) {
    const si = nextElement(xml, "si", pos);
    if (!si) break;
    strings.push(collectTText(si.inner));
    pos = si.nextPos;
  }
  return strings;
}

function parseWorksheetRows(xml: string, sharedStrings: readonly string[]): XlsxTable {
  const rows: string[][] = [];
  let truncated = false;
  let scanned = 0;
  let pos = 0;

  while (pos < xml.length) {
    const rowEl = nextElement(xml, "row", pos);
    if (!rowEl) break;
    pos = rowEl.nextPos;
    scanned += 1;
    if (scanned > MAX_TOTAL_ROWS_SCANNED) {
      truncated = true;
      break;
    }
    if (rows.length >= MAX_ROWS) {
      truncated = true;
      break;
    }

    const rowCells: string[] = [];
    let cPos = 0;
    let implicitCol = 0;
    while (cPos < rowEl.inner.length) {
      const cell = nextElement(rowEl.inner, "c", cPos);
      if (!cell) break;
      cPos = cell.nextPos;
      const refAttr = readXmlAttr(cell.attrs, "r");
      const typeAttr = readXmlAttr(cell.attrs, "t") ?? "";
      const colIdx = refAttr ? columnLettersToIndex(refAttr) : implicitCol;
      implicitCol = colIdx + 1;
      if (colIdx >= MAX_COLS) {
        truncated = true;
        continue;
      }

      let value = "";
      if (typeAttr === "inlineStr") {
        value = collectTText(cell.inner);
      } else {
        const vEl = nextElement(cell.inner, "v", 0);
        if (vEl) {
          const rawVal = decodeXmlEntities(vEl.inner);
          if (typeAttr === "s") {
            const idx = Number(rawVal);
            value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
          } else if (typeAttr === "b") {
            value = rawVal === "1" ? "TRUE" : "FALSE";
          } else {
            // Hay programas que guardan un entero como `5.0`; Excel enseña `5`.
            value = typeAttr === "" || typeAttr === "n" ? rawVal.replace(/^(-?\d+)\.0+$/, "$1") : rawVal;
          }
        }
      }
      while (rowCells.length <= colIdx) rowCells.push("");
      rowCells[colIdx] = value;
    }

    if (rowCells.some((cell) => cell !== "")) {
      rows.push(rowCells);
    }
  }

  return { rows, truncated };
}

/** Parsea los bytes de un archivo `.xlsx` en filas tabulares (primera hoja). */
export async function parseXlsxTable(bytes: Uint8Array): Promise<XlsxTable> {
  const entries = parseZipDirectory(bytes);
  if (entries.size === 0) return { rows: [], truncated: false };

  const budget = { remaining: MAX_TOTAL_DECOMPRESSED_BYTES };

  let sheetName: string | undefined;
  const workbookEntry = entries.get("xl/workbook.xml");
  if (workbookEntry) {
    const wbXml = await readZipEntryText(bytes, workbookEntry, budget);
    if (wbXml) {
      const sheetEl = nextElement(wbXml, "sheet", 0);
      const nameAttr = sheetEl ? readXmlAttr(sheetEl.attrs, "name") : null;
      if (nameAttr) sheetName = decodeXmlEntities(nameAttr);
    }
  }

  let sharedStrings: string[] = [];
  const sharedEntry = entries.get("xl/sharedStrings.xml");
  if (sharedEntry) {
    const sharedXml = await readZipEntryText(bytes, sharedEntry, budget);
    if (sharedXml) sharedStrings = parseSharedStrings(sharedXml);
  }

  const sheetEntry =
    entries.get("xl/worksheets/sheet1.xml") ??
    [...entries.values()].find((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name));
  if (!sheetEntry) return { sheetName, rows: [], truncated: false };

  const sheetXml = await readZipEntryText(bytes, sheetEntry, budget);
  if (!sheetXml) return { sheetName, rows: [], truncated: false };
  return { sheetName, ...parseWorksheetRows(sheetXml, sharedStrings) };
}
