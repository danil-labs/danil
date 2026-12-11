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
  for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "Element", "SVGElement", "Node", "MutationObserver", "Event", "CustomEvent"]) {
    Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  }
  dom.window.localStorage.setItem("harness:lengua", "es");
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
