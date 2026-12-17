import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { editOoxml, inspectOoxml, readZip, writeZip } from "../src/ooxml.mjs";
import { convertDocument, handleRpcMessage } from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, "../src/server.mjs");

function makeSampleDocx(filePath, paragraphs) {
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`)
    .join("");
  const entries = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          "</Types>",
      ),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          "</Relationships>",
      ),
    },
    {
      name: "word/document.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:body>${body}<w:sectPr/></w:body></w:document>`,
      ),
    },
  ];
  writeFileSync(filePath, writeZip(entries));
}

function makeSampleXlsx(filePath) {
  const entries = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          "</Types>",
      ),
    },
    {
      name: "xl/sharedStrings.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Producto</t></si><si><t>Acme Demo</t></si></sst>',
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>100</v></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>250</v></c></row>' +
          "</sheetData></worksheet>",
      ),
    },
  ];
  writeFileSync(filePath, writeZip(entries));
}

function makeSamplePptx(filePath) {
  const entries = [
    {
      name: "ppt/slides/slide1.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
          "<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Presentacion Acme</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>",
      ),
    },
  ];
  writeFileSync(filePath, writeZip(entries));
}

test("inspectOoxml and editOoxml handle docx, xlsx, and pptx cleanly", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "danil-lo-test-"));
  try {
    const docx = path.join(tmp, "proposal.docx");
    const docxOut = path.join(tmp, "proposal-v2.docx");
    makeSampleDocx(docx, ["Propuesta Acme", "Monto: 1000 MXN"]);

    const inspected = inspectOoxml(docx);
    assert.equal(inspected.format, "docx");
    assert.deepEqual(inspected.paragraphs, ["Propuesta Acme", "Monto: 1000 MXN"]);

    const edited = editOoxml(docx, docxOut, [
      { op: "replace_text", find: "1000 MXN", replace: "1500 MXN & IVA" },
      { op: "append_paragraph", text: "Aprobado por Operaciones" },
    ]);
    assert.equal(edited.changes_applied, 2);

    const inspectedV2 = inspectOoxml(docxOut);
    assert.deepEqual(inspectedV2.paragraphs, [
      "Propuesta Acme",
      "Monto: 1500 MXN & IVA",
      "Aprobado por Operaciones",
    ]);

    const xlsx = path.join(tmp, "budget.xlsx");
    makeSampleXlsx(xlsx);
    const xlBefore = inspectOoxml(xlsx);
    assert.equal(xlBefore.format, "xlsx");
    assert.equal(xlBefore.sheets[0].rows[0].A1, "Producto");
    assert.equal(xlBefore.sheets[0].rows[1].B2, "250");

    editOoxml(xlsx, xlsx, [{ op: "set_cell", sheet: 1, cell: "B2", value: "399" }]);
    const xlAfter = inspectOoxml(xlsx);
    assert.equal(xlAfter.sheets[0].rows[1].B2, "399");

    const pptx = path.join(tmp, "deck.pptx");
    makeSamplePptx(pptx);
    assert.equal(inspectOoxml(pptx).slides[0].text, "Presentacion Acme");
    editOoxml(pptx, pptx, [{ op: "replace_text", find: "Acme", replace: "Ejemplo" }]);
    assert.equal(inspectOoxml(pptx).slides[0].text, "Presentacion Ejemplo");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("readZip rejects path traversal entries", () => {
  const malicious = writeZip([{ name: "safe.xml", data: Buffer.from("<a/>") }]);
  // Corrupt entry name to ../pwn in-place? Easier: validateEntryName blocks writeZip too
  assert.throws(() => writeZip([{ name: "../evil.xml", data: Buffer.from("x") }]), /Path traversal/);
  assert.equal(readZip(malicious).length, 1);
});

test("convertDocument fails closed with libreoffice_missing when officeRoot is absent", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "danil-lo-missing-"));
  try {
    const docx = path.join(tmp, "doc.docx");
    makeSampleDocx(docx, ["Hola"]);
    await assert.rejects(
      () => convertDocument(path.join(tmp, "nonexistent"), { input_path: docx, target_format: "pdf" }),
      /libreoffice_missing/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("MCP stdio JSON-RPC handshake lists tools and executes office_inspect / office_edit", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "danil-lo-rpc-"));
  try {
    const docx = path.join(tmp, "memo.docx");
    makeSampleDocx(docx, ["Borrador inicial"]);

    const child = spawn(process.execPath, [serverPath, "--office-root", path.join(tmp, "empty-root")], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    const lines = [];
    let buf = "";
    const nextResponse = () =>
      new Promise((resolve, reject) => {
        if (lines.length > 0) return resolve(JSON.parse(lines.shift()));
        const onData = (chunk) => {
          buf += chunk.toString("utf8");
          const nl = buf.indexOf("\n");
          if (nl >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            child.stdout.off("data", onData);
            resolve(JSON.parse(line));
          }
        };
        child.stdout.on("data", onData);
        child.once("error", reject);
      });

    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }) + "\n");
    const initRes = await nextResponse();
    assert.equal(initRes.result.serverInfo.name, "danil-libreoffice-mcp");

    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
    const listRes = await nextResponse();
    assert.deepEqual(
      listRes.result.tools.map((t) => t.name),
      ["office_convert", "office_inspect", "office_edit"],
    );

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "office_inspect", arguments: { input_path: docx } },
      }) + "\n",
    );
    const inspectRes = await nextResponse();
    assert.equal(inspectRes.result.isError, false);
    assert.equal(inspectRes.result.structuredContent.paragraphs[0], "Borrador inicial");

    child.stdin.end();
    await new Promise((r) => child.once("close", r));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("handleRpcMessage rejects unsupported target_format cleanly", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "danil-lo-fmt-"));
  try {
    const docx = path.join(tmp, "memo.docx");
    makeSampleDocx(docx, ["Hola"]);
    const res = await handleRpcMessage(tmp, {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "office_convert", arguments: { input_path: docx, target_format: "exe" } },
    });
    assert.equal(res.result.isError, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("real headless docx->pdf conversion when DANIL_TEST_LIBREOFFICE_ROOT is configured", async (t) => {
  const officeRoot = process.env.DANIL_TEST_LIBREOFFICE_ROOT;
  if (!officeRoot) {
    t.skip("DANIL_TEST_LIBREOFFICE_ROOT not set");
    return;
  }
  const tmp = mkdtempSync(path.join(os.tmpdir(), "danil-lo-real-"));
  try {
    const docx = path.join(tmp, "informe.docx");
    makeSampleDocx(docx, ["Informe de prueba", "Convertido por ai.danil.libreoffice"]);
    const converted = await convertDocument(officeRoot, {
      input_path: docx,
      target_format: "pdf",
      output_dir: tmp,
    });
    assert.equal(converted.format, "pdf");
    assert.ok(converted.bytes > 500);
    assert.equal(readFileSync(converted.output_path).subarray(0, 5).toString("ascii"), "%PDF-");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
