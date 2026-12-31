import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/attachments-square-fixture.tsx");
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

let dir;
let dom;
let fixture;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-attachments-square-"));
  dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "Element", "SVGElement", "Node", "MutationObserver", "Event", "CustomEvent", "HTMLHeadElement", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "KeyboardEvent", "MouseEvent", "FocusEvent", "NodeFilter", "DocumentFragment", "getComputedStyle"]) {
    Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  }
  dom.window.localStorage.setItem("harness:lengua", "es");
  globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);
  globalThis.cancelAnimationFrame ??= clearTimeout;
  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [solid()],
    resolve: { conditions: ["browser"] },
    build: { outDir: dir, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" } },
  });
  fixture = await import(pathToFileURL(join(dir, "fixture.mjs")));
});

after(async () => {
  dom?.window.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test("all attachment cards, upload placeholders, and skeletons use uniform size-14 square tiles without w-[150px]", async () => {
  const harness = fixture.createAttachmentsHarness();
  const root = document.getElementById("root");
  root.replaceChildren();
  const dispose = harness.mount(root);
  try {
    await tick();
    const cards = [...root.querySelectorAll("[data-attachment-card]")];
    const uploading = [...root.querySelectorAll("[data-attachment-uploading]")];
    const skeletons = [...root.querySelectorAll("[data-attachment-skeleton]")];
    const images = [...root.querySelectorAll("img")];

    assert.equal(cards.length, 2, "HAR and PDF files render square file cards");
    assert.equal(uploading.length, 1, "uploading box renders square uploading card");
    assert.equal(skeletons.length, 3, "standalone imagen/archivo skeletons and pending box render square skeletons");
    assert.equal(images.length, 1, "image attachment renders thumbnail");

    for (const el of [...cards, ...uploading, ...skeletons, ...images]) {
      const cls = el.getAttribute("class") ?? "";
      assert.match(cls, /\bsize-14\b/, `expected square size-14 class on ${el.outerHTML}`);
      assert.doesNotMatch(cls, /w-\[150px\]/, `unexpected wide rectangle class on ${el.outerHTML}`);
    }

    assert.equal(cards[0].getAttribute("title"), "alfa.danil.ai_Archive.har");
    assert.match(cards[0].textContent ?? "", /HAR/i);
    assert.match(cards[1].textContent ?? "", /PDF/i);
    assert.equal(uploading[0].textContent?.includes("45%"), true);
    assert.match(uploading[0].getAttribute("title") ?? "", /^archivo-grande\.zip — Subiendo.*45\s?%$/);
    assert.deepEqual(
      harness.miniaturaCalls,
      ["captura.png"],
      "non-image attachments (.pdf, .har) must never request full-file previews for thumbnails",
    );
  } finally {
    dispose();
  }
});

/** A stored ZIP (no compression) with the parts of a one-sheet workbook. */
function workbook(rows) {
  const enc = new TextEncoder();
  const parts = { "xl/workbook.xml": '<workbook><sheets><sheet name="Hoja1"/></sheets></workbook>', "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>` };
  const local = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = Buffer.from(enc.encode(text)), label = Buffer.from(name);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, label, data); central.push(entry, label); offset += 30 + label.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, directory, end]));
}

async function openOffice(path, options, check) {
  const harness = fixture.createOfficeHarness(options);
  const root = document.getElementById("root");
  root.replaceChildren();
  const dispose = harness.mount(root, path);
  try {
    await tick();
    root.querySelector("button").click();
    await tick();
    await check(() => document.querySelector('[role="dialog"]'), harness);
  } finally {
    dispose();
    await tick();
  }
}
const missing = () => Promise.reject("libreoffice_missing");

test("an Office attachment opens as the PDF its machine converts, with a notice while it does", async () => {
  let ready;
  const convert = () => new Promise((resolve) => { ready = resolve; });
  await openOffice("/vm/attachments/informe.docx", { convert }, async (dialog, harness) => {
    assert.match(dialog().textContent, /Preparando la vista previa/);
    ready({ pdf: "JVBERg==" });
    await tick();
    assert.equal(dialog().querySelector("[data-pdf]").getAttribute("data-pdf"), "JVBERg==");
    assert.deepEqual(harness.calls, [{ command: "office_preview", machine: "vm" }]);
  });
});

test("Pages, Numbers and Keynote open with the preview they carry and say it may be only the first page", async () => {
  for (const name of ["carta.pages", "gastos.numbers", "LAMINAS.KEY"]) {
    await openOffice(`/vm/attachments/${name}`, { convert: async () => ({ pdf: "JVBERg==" }) }, async (dialog) => {
      assert.equal(dialog().querySelector("[data-pdf]").getAttribute("data-pdf"), "JVBERg==");
      assert.match(dialog().textContent, /solo la primera página/);
    });
  }
  await openOffice("/vm/attachments/informe.docx", { convert: async () => ({ pdf: "JVBERg==" }) }, async (dialog) => {
    assert.doesNotMatch(dialog().textContent, /primera página/);
  });
});

test("without a converter a spreadsheet shows its first sheet as a table and says what is left out", async () => {
  const book = workbook('<row r="1"><c r="A1" t="inlineStr"><is><t>Salud</t></is></c><c r="B1"><v>5.0</v></c><c r="C1"><v>7.5</v></c></row>');
  await openOffice("/vm/attachments/metas.xlsx", { convert: missing, book }, async (dialog) => {
    for (let i = 0; i < 20 && !dialog().querySelector("table"); i++) await tick();
    assert.deepEqual([...dialog().querySelectorAll("th")].map((c) => c.textContent), ["A", "B", "C"]);
    assert.deepEqual([...dialog().querySelectorAll("td")].map((c) => c.textContent), ["Salud", "5", "7.5"]);
    assert.match(dialog().textContent, /primera hoja/);
  });
});

test("a file that is there but cannot be drawn never says it is gone; one that is gone does", async () => {
  await openOffice("/vm/attachments/laminas.pptx", { convert: missing }, async (dialog) => {
    assert.match(dialog().textContent, /no tiene vista previa/);
    assert.doesNotMatch(dialog().textContent, /ya no esté/);
  });
  await openOffice("/vm/attachments/laminas.pptx", { convert: missing, gone: true }, async (dialog, harness) => {
    assert.match(dialog().textContent, /ya no esté/);
    assert.equal(harness.calls.some((c) => c.command === "office_preview"), false);
  });
});
