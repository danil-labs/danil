/**
 * Pure zero-dependency OOXML (.docx, .xlsx, .pptx) ZIP reader/editor using
 * Node.js built-in `node:zlib` and `node:fs`.
 *
 * Security limits:
 * - Max archive size: 50 MiB
 * - Max uncompressed total bytes: 120 MiB (zip-bomb guard)
 * - Max entries: 4,096
 * - Rejects path traversal (`..`, leading `/`, NUL) in ZIP entry names
 */
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 120 * 1024 * 1024;
const MAX_ENTRIES = 4096;

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function validateEntryName(name) {
  if (!name || name.includes("\0") || name.startsWith("/") || name.startsWith("\\")) {
    throw new Error(`Invalid ZIP entry name: ${name}`);
  }
  const parts = name.split(/[\\/]+/);
  if (parts.some((p) => p === "..")) {
    throw new Error(`Path traversal in ZIP entry: ${name}`);
  }
}

/**
 * Reads a ZIP archive into an ordered list of `{ name, data, method }`.
 * @param {Buffer} buf
 */
export function readZip(buf) {
  if (buf.length > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive exceeds max size (${MAX_ARCHIVE_BYTES} bytes)`);
  }
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid OOXML file: missing ZIP end-of-central-directory");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  if (totalEntries > MAX_ENTRIES) {
    throw new Error(`Archive has too many entries (${totalEntries} > ${MAX_ENTRIES})`);
  }
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buf.length) {
    throw new Error("Corrupted ZIP central directory");
  }

  const entries = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CEN_SIG) {
      throw new Error("Corrupted ZIP central directory entry");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);

    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    validateEntryName(name);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOC_SIG) {
      throw new Error(`Corrupted local header for ${name}`);
    }
    const locNameLen = buf.readUInt16LE(localOffset + 26);
    const locExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + locNameLen + locExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`Truncated ZIP entry data for ${name}`);
    }

    const remaining = MAX_TOTAL_UNCOMPRESSED - totalUncompressed;
    if (remaining <= 0) {
      throw new Error("Archive exceeds uncompressed size limit");
    }

    const compressed = buf.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      if (compressed.length > remaining) {
        throw new Error("Archive exceeds uncompressed size limit");
      }
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: remaining });
      } catch (err) {
        if (err && typeof err === "object" && "code" in err && err.code === "ERR_BUFFER_TOO_LARGE") {
          throw new Error("Archive exceeds uncompressed size limit");
        }
        throw err;
      }
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} in ${name}`);
    }
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
      throw new Error("Archive exceeds uncompressed size limit");
    }
    entries.push({ name, data, method });
  }
  return entries;
}

/**
 * Serializes entries `[{ name, data }]` into a valid ZIP Buffer.
 * @param {Array<{ name: string, data: Buffer }>} entries
 */
export function writeZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    validateEntryName(entry.name);
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const checksum = crc32(raw);
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;

    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(LOC_SIG, 0);
    loc.writeUInt16LE(20, 4); // version needed
    loc.writeUInt16LE(0x0800, 6); // UTF-8 flag
    loc.writeUInt16LE(method, 8);
    loc.writeUInt16LE(0, 10);
    loc.writeUInt16LE(0, 12);
    loc.writeUInt32LE(checksum, 14);
    loc.writeUInt32LE(payload.length, 18);
    loc.writeUInt32LE(raw.length, 22);
    loc.writeUInt16LE(nameBuf.length, 26);
    loc.writeUInt16LE(0, 28);

    localChunks.push(loc, nameBuf, payload);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(CEN_SIG, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(checksum, 16);
    cen.writeUInt32LE(payload.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);

    centralChunks.push(cen, nameBuf);
    offset += loc.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

export function escapeXml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function unescapeXml(text) {
  return String(text)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function extractTagTexts(xml, tagPattern) {
  const out = [];
  const re = new RegExp(`<${tagPattern}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagPattern}>`, "g");
  for (const m of xml.matchAll(re)) {
    out.push(unescapeXml(m[1]));
  }
  return out;
}

function extractDocxParagraphs(xml) {
  const paragraphs = [];
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  for (const pm of xml.matchAll(pRe)) {
    const runs = extractTagTexts(pm[1], "w:t");
    const line = runs.join("");
    if (line.length > 0) paragraphs.push(line);
  }
  return paragraphs;
}

function extractXlsxSharedStrings(xml) {
  const strings = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  for (const m of xml.matchAll(siRe)) {
    strings.push(extractTagTexts(m[1], "t").join(""));
  }
  return strings;
}

function extractXlsxSheet(xml, sharedStrings) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  for (const rm of xml.matchAll(rowRe)) {
    const cells = {};
    const cRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    for (const cm of rm[1].matchAll(cRe)) {
      const attrs = cm[1];
      const refMatch = /\br="([A-Z]+[0-9]+)"/.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const ref = refMatch?.[1] ?? `C${Object.keys(cells).length + 1}`;
      const cellType = typeMatch?.[1] ?? "n";
      const body = cm[2];
      if (cellType === "s") {
        const idxStr = extractTagTexts(body, "v")[0];
        const idx = Number.parseInt(idxStr ?? "", 10);
        cells[ref] = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
      } else if (cellType === "inlineStr") {
        cells[ref] = extractTagTexts(body, "t").join("");
      } else {
        cells[ref] = extractTagTexts(body, "v")[0] ?? "";
      }
    }
    if (Object.keys(cells).length > 0) rows.push(cells);
  }
  return rows;
}

function readBoundedArchive(filePath) {
  const st = statSync(filePath);
  if (st.size > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive exceeds max size (${MAX_ARCHIVE_BYTES} bytes)`);
  }
  return readFileSync(filePath);
}

/**
 * Inspects a `.docx`, `.xlsx`, or `.pptx` file and returns structured content.
 */
export function inspectOoxml(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const buf = readBoundedArchive(filePath);
  const entries = readZip(buf);
  const map = new Map(entries.map((e) => [e.name, e.data]));

  if (ext === ".docx") {
    const docXml = map.get("word/document.xml")?.toString("utf8") ?? "";
    const paragraphs = extractDocxParagraphs(docXml);
    return {
      format: "docx",
      paragraphs_count: paragraphs.length,
      paragraphs,
      text: paragraphs.join("\n"),
    };
  }

  if (ext === ".xlsx") {
    const sharedXml = map.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
    const sharedStrings = sharedXml ? extractXlsxSharedStrings(sharedXml) : [];
    const sheetEntries = entries
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const sheets = sheetEntries.map((entry, idx) => ({
      name: `sheet${idx + 1}`,
      entry: entry.name,
      rows: extractXlsxSheet(entry.data.toString("utf8"), sharedStrings),
    }));
    return {
      format: "xlsx",
      sheets_count: sheets.length,
      sheets,
    };
  }

  if (ext === ".pptx") {
    const slideEntries = entries
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const slides = slideEntries.map((entry, idx) => {
      const texts = extractTagTexts(entry.data.toString("utf8"), "a:t");
      return {
        slide: idx + 1,
        entry: entry.name,
        texts,
        text: texts.join(" "),
      };
    });
    return {
      format: "pptx",
      slides_count: slides.length,
      slides,
      text: slides.map((s) => `[Slide ${s.slide}] ${s.text}`).join("\n"),
    };
  }

  throw new Error(`Unsupported OOXML extension: ${ext}`);
}

function replaceTextInXmlTag(xml, tagName, find, replace) {
  const escapedFind = escapeXml(find);
  const escapedReplace = escapeXml(replace);
  let count = 0;
  const re = new RegExp(`(<${tagName}(?:\\s[^>]*)?>)([\\s\\S]*?)(<\\/${tagName}>)`, "g");
  const updated = xml.replace(re, (full, open, inner, close) => {
    if (!inner.includes(escapedFind)) return full;
    const parts = inner.split(escapedFind);
    count += parts.length - 1;
    return `${open}${parts.join(escapedReplace)}${close}`;
  });
  return { xml: updated, count };
}

function upsertXlsxCell(sheetXml, cellRef, value) {
  const upperRef = cellRef.toUpperCase();
  if (!/^[A-Z]{1,3}[1-9][0-9]{0,5}$/.test(upperRef)) {
    throw new Error(`Invalid cell reference: ${cellRef}`);
  }
  const rowNum = Number.parseInt(upperRef.replace(/^[A-Z]+/, ""), 10);
  const inlineCell = `<c r="${upperRef}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  const existingCellRe = new RegExp(`<c\\b[^>]*\\br="${upperRef}"[^>]*>(?:[\\s\\S]*?<\\/c>)?|<c\\b[^>]*\\br="${upperRef}"[^>]*\\/>`);
  if (existingCellRe.test(sheetXml)) {
    return sheetXml.replace(existingCellRe, inlineCell);
  }
  const existingRowRe = new RegExp(`(<row\\b[^>]*\\br="${rowNum}"[^>]*>)([\\s\\S]*?)(<\\/row>)`);
  if (existingRowRe.test(sheetXml)) {
    return sheetXml.replace(existingRowRe, `$1$2${inlineCell}$3`);
  }
  if (sheetXml.includes("</sheetData>")) {
    return sheetXml.replace("</sheetData>", `<row r="${rowNum}">${inlineCell}</row></sheetData>`);
  }
  throw new Error("Worksheet XML missing </sheetData>");
}

function resolveSheetEntryName(entries, sheetSpec) {
  if (sheetSpec === undefined || sheetSpec === null || sheetSpec === "") {
    return "xl/worksheets/sheet1.xml";
  }
  if (typeof sheetSpec === "number" && Number.isInteger(sheetSpec) && sheetSpec >= 1) {
    return `xl/worksheets/sheet${sheetSpec}.xml`;
  }
  const raw = String(sheetSpec).trim();
  const numMatch = /^(?:sheet)?([1-9][0-9]*)$/i.exec(raw);
  if (numMatch) {
    return `xl/worksheets/sheet${numMatch[1]}.xml`;
  }
  // Resolve workbook sheet name -> rId -> target path
  const wbXml = entries.find((e) => e.name === "xl/workbook.xml")?.data.toString("utf8") ?? "";
  const sheetRe = /<sheet\b([^>]*)\/>/g;
  let idx = 0;
  for (const m of wbXml.matchAll(sheetRe)) {
    idx += 1;
    const nameMatch = /\bname="([^"]+)"/.exec(m[1]);
    if (nameMatch && unescapeXml(nameMatch[1]) === raw) {
      return `xl/worksheets/sheet${idx}.xml`;
    }
  }
  throw new Error(`Worksheet not found: ${raw}`);
}

function appendPptxSlide(entries, title, body) {
  const slideNums = entries
    .map((e) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(e.name))
    .filter(Boolean)
    .map((m) => Number.parseInt(m[1], 10));
  const nextNum = (slideNums.length > 0 ? Math.max(...slideNums) : 0) + 1;
  const slideEntryName = `ppt/slides/slide${nextNum}.xml`;
  const titleText = escapeXml(title ?? "");
  const bodyText = escapeXml(body ?? "");
  const slideXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    "<p:cSld><p:spTree>" +
    "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>" +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${titleText}</a:t></a:r></a:p></p:txBody></p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${bodyText}</a:t></a:r></a:p></p:txBody></p:sp>` +
    "</p:spTree></p:cSld></p:sld>";
  entries.push({ name: slideEntryName, data: Buffer.from(slideXml, "utf8"), method: 8 });

  const ctEntry = entries.find((e) => e.name === "[Content_Types].xml");
  if (ctEntry) {
    const ctXml = ctEntry.data.toString("utf8");
    const override = `<Override PartName="/${slideEntryName}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`;
    if (ctXml.includes("</Types>") && !ctXml.includes(`/${slideEntryName}`)) {
      ctEntry.data = Buffer.from(ctXml.replace("</Types>", `${override}</Types>`), "utf8");
    }
  }
  const relsEntry = entries.find((e) => e.name === "ppt/_rels/presentation.xml.rels");
  const presEntry = entries.find((e) => e.name === "ppt/presentation.xml");
  if (relsEntry && presEntry) {
    const relsXml = relsEntry.data.toString("utf8");
    const existingIds = [...relsXml.matchAll(/\bId="rId(\d+)"/g)].map((m) => Number.parseInt(m[1], 10));
    const nextRId = `rId${(existingIds.length > 0 ? Math.max(...existingIds) : 0) + 1}`;
    const relTag = `<Relationship Id="${nextRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${nextNum}.xml"/>`;
    if (relsXml.includes("</Relationships>")) {
      relsEntry.data = Buffer.from(relsXml.replace("</Relationships>", `${relTag}</Relationships>`), "utf8");
    }
    const presXml = presEntry.data.toString("utf8");
    const existingSldIds = [...presXml.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"/g)].map((m) =>
      Number.parseInt(m[1], 10),
    );
    const nextSldId = (existingSldIds.length > 0 ? Math.max(...existingSldIds) : 255) + 1;
    const sldIdTag = `<p:sldId id="${nextSldId}" r:id="${nextRId}"/>`;
    if (presXml.includes("</p:sldIdLst>")) {
      presEntry.data = Buffer.from(presXml.replace("</p:sldIdLst>", `${sldIdTag}</p:sldIdLst>`), "utf8");
    }
  }
}

/**
 * Applies structured edits to a `.docx`, `.xlsx`, or `.pptx` archive and writes
 * atomically to `outputPath`.
 */
export function editOoxml(inputPath, outputPath, operations) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error("operations must be a non-empty array");
  }
  const ext = path.extname(inputPath).toLowerCase();
  const entries = readZip(readBoundedArchive(inputPath));
  let changesApplied = 0;

  const targetXmlEntries = () => {
    if (ext === ".docx") return entries.filter((e) => e.name === "word/document.xml" || /^word\/(header|footer)\d*\.xml$/.test(e.name));
    if (ext === ".xlsx") return entries.filter((e) => e.name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name));
    if (ext === ".pptx") return entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name));
    throw new Error(`Unsupported OOXML extension for edit: ${ext}`);
  };

  for (const op of operations) {
    if (!op || typeof op !== "object") throw new Error("Invalid operation object");
    const kind = op.kind;
    if (kind === "replace_text") {
      if (typeof op.find !== "string" || op.find.length === 0 || typeof op.replace !== "string") {
        throw new Error("replace_text requires non-empty string 'find' and string 'replace'");
      }
      const tag = ext === ".docx" ? "w:t" : ext === ".pptx" ? "a:t" : "t";
      for (const entry of targetXmlEntries()) {
        const res = replaceTextInXmlTag(entry.data.toString("utf8"), tag, op.find, op.replace);
        if (res.count > 0) {
          entry.data = Buffer.from(res.xml, "utf8");
          changesApplied += res.count;
        }
      }
    } else if (kind === "append_paragraph") {
      if (ext !== ".docx") throw new Error("append_paragraph is only supported for .docx files");
      if (typeof op.text !== "string") throw new Error("append_paragraph requires string 'text'");
      const docEntry = entries.find((e) => e.name === "word/document.xml");
      if (!docEntry) throw new Error("Missing word/document.xml");
      const xml = docEntry.data.toString("utf8");
      const paragraphXml = `<w:p><w:r><w:t xml:space="preserve">${escapeXml(op.text)}</w:t></w:r></w:p>`;
      if (xml.includes("<w:sectPr")) {
        docEntry.data = Buffer.from(xml.replace("<w:sectPr", `${paragraphXml}<w:sectPr`), "utf8");
      } else if (xml.includes("</w:body>")) {
        docEntry.data = Buffer.from(xml.replace("</w:body>", `${paragraphXml}</w:body>`), "utf8");
      } else {
        throw new Error("Malformed word/document.xml: missing </w:body>");
      }
      changesApplied += 1;
    } else if (kind === "set_cell") {
      if (ext !== ".xlsx") throw new Error("set_cell is only supported for .xlsx files");
      if (typeof op.cell !== "string" || typeof op.value !== "string") {
        throw new Error("set_cell requires string 'cell' and string 'value'");
      }
      const sheetName = resolveSheetEntryName(entries, op.sheet);
      const sheetEntry = entries.find((e) => e.name === sheetName);
      if (!sheetEntry) throw new Error(`Worksheet not found: ${sheetName}`);
      const updated = upsertXlsxCell(sheetEntry.data.toString("utf8"), op.cell, op.value);
      sheetEntry.data = Buffer.from(updated, "utf8");
      changesApplied += 1;
    } else if (kind === "append_slide") {
      if (ext !== ".pptx") throw new Error("append_slide is only supported for .pptx files");
      appendPptxSlide(entries, op.title ?? "", op.body ?? "");
      changesApplied += 1;
    } else {
      throw new Error(`Unsupported edit operation: ${String(kind)}`);
    }
  }

  const outBuf = writeZip(entries);
  const resolvedOut = path.resolve(outputPath);
  const tmpOut = `${resolvedOut}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmpOut, outBuf);
    renameSync(tmpOut, resolvedOut);
  } catch (err) {
    try {
      unlinkSync(tmpOut);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  return { output_path: resolvedOut, changes_applied: changesApplied, bytes: outBuf.length };
}
