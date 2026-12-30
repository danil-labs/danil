import assert from "node:assert/strict";
import test from "node:test";
import { attachmentsOn, moveAttachments, NotMovable, type AttachmentMover } from "../../src/lib/remoteAttachments.ts";
import { remoteHost, remotePathLabel } from "../../src/lib/remote-path.ts";
import { BACKGROUND_MAX, fitWithin, SHRINK_STEPS, ShrinkError, shrinkLadder } from "../../src/lib/shrink-image.ts";
import { createRoot } from "solid-js";
import { createWorkspaceStore } from "../../../../packages/features/workspace/src/index.ts";
import { createWorkspaceLoading } from "../../../../packages/features/chat/src/queries/workspace-loading.ts";
import { mayHaveImageThumbnail } from "../../../../packages/ui/src/lib/attachment-mime.ts";
import { AUTO_PAGE_PREVIEW_MAX_BYTES, shouldAutoPreviewPage } from "../../../../packages/ui/src/lib/preview.ts";

{
{
{
/** Dos motores: la Mac de la ventana tiene los archivos; la VM, lo que se le sube. */
function motores(mac: Record<string, { data_url?: string | null; pdf?: string | null; text?: string | null; truncated?: boolean }>, documents = true) {
  const vm: Record<string, string> = {};
  const llamadas: string[] = [];
  const c: AttachmentMover = {
    documents,
    async read(ruta) {
      llamadas.push(`mac:preview_file ${ruta}`);
      if (!(ruta in mac)) throw new Error("No se pudo leer");
      return mac[ruta];
    },
    async save(mime, datos, nombre) {
      const ruta = `/tmp/adjunto-${Object.keys(vm).length}-${nombre}`;
      vm[ruta] = datos;
      llamadas.push(`vm:guardar_adjunto ${mime} ${nombre}`);
      return ruta;
    },
    async prepare(rutas) {
      llamadas.push(`vm:prepare_attachments ${rutas.join(",")}`);
      return rutas.map((r) => `/home/alberto/.danil/attachments/x/${r.split("/").pop()}`);
    },
  };
  return { c, vm, llamadas };
}

test("a un motor sin subidas por URL, un archivo que no es imagen ni PDF no sale", async () => {
  const { c, vm } = motores({
    "/Users/alberto/a.png": { data_url: "data:image/png;base64,AAAA" },
    "/Users/alberto/informe.docx": { data_url: null },
    "/Users/alberto/logo.svg": { data_url: "data:image/svg+xml;base64,PHN2Zz4=" },
  });
  await assert.rejects(
    moveAttachments(["/Users/alberto/a.png", "/Users/alberto/informe.docx", "/Users/alberto/logo.svg"], c),
    (e: unknown) => e instanceof NotMovable && e.names.join() === "informe.docx,logo.svg",
  );
  assert.deepEqual(vm, {});
});

test("un archivo que no se pudo leer dice su propio error y no sube nada", async () => {
  const { c, vm } = motores({ "/Users/alberto/a.png": { data_url: "data:image/png;base64,AAAA" } });
  await assert.rejects(moveAttachments(["/Users/alberto/a.png", "/Users/alberto/borrada.png"], c), (e: unknown) => !(e instanceof NotMovable) && (e as Error).message === "No se pudo leer");
  assert.deepEqual(vm, {});
});

test("una imagen pegada que ya está en la VM no viaja otra vez; las de la Mac sí, y el orden se conserva", async () => {
  const { c, llamadas } = motores({ "/Users/alberto/b.png": { data_url: "data:image/png;base64,BBBB" } });
  const enLaVm = "/home/alberto/.danil/attachments/y/pegada.png";
  const rutas = await attachmentsOn([enLaVm, "/Users/alberto/b.png"], (ruta) => ruta === enLaVm, c);
  assert.deepEqual(rutas, [enLaVm, "/home/alberto/.danil/attachments/x/adjunto-0-b.png"]);
  assert.equal(llamadas.some((l) => l.includes(enLaVm)), false);
  assert.deepEqual(await attachmentsOn([enLaVm], () => true, c), [enLaVm]);
  assert.equal(llamadas.length, 3);
});

test("un texto que pasa del tope, uno sin extensión de texto, o sin la extensión de documentos, no sale", async () => {
  const { c, vm } = motores({
    "/Users/alberto/grande.csv": { text: null, truncated: true },
    "/Users/alberto/script.sh": { text: "echo hola" },
  });
  await assert.rejects(
    moveAttachments(["/Users/alberto/grande.csv", "/Users/alberto/script.sh"], c),
    (e: unknown) => e instanceof NotMovable && e.names.join() === "grande.csv,script.sh",
  );
  const sin = motores({ "/Users/alberto/notas.md": { text: "hola" } }, false);
  await assert.rejects(moveAttachments(["/Users/alberto/notas.md"], sin.c), (e: unknown) => e instanceof NotMovable);
  assert.deepEqual(vm, {});
  assert.deepEqual(sin.vm, {});
});
}

// Merged from remote-path.test.ts
{
/** Rutas de otra máquina: `/home/<usuario>` se ve como `~`. */

test("labels the path with its machine", () => {
  assert.equal(remotePathLabel("/home/alberto/Documents/Danil", "Nube IA"), "Nube IA · ~/Documents/Danil");
  assert.equal(remotePathLabel("/home/alberto/Documents/Danil", " "), "~/Documents/Danil");
  assert.equal(remotePathLabel("/home/alberto/Documents/Danil", null), "~/Documents/Danil");
});

test("the remote host is the one serving a workspace this computer does not have", () => {
  const nube = { id: "cmp_nube", local: false, hosts: true };
  assert.equal(remoteHost([{ id: "local", local: true, hosts: false }, nube]), "cmp_nube");
  assert.equal(remoteHost([nube]), "cmp_nube", "on the web there is no local machine");
  assert.equal(remoteHost([{ id: "local", local: true, hosts: true }, nube]), null, "here wins");
  assert.equal(remoteHost([{ id: "local", local: true, hosts: false }, { id: "cmp_off", local: false, hosts: null }]), null);
  assert.equal(remoteHost([]), null);
});
}
}

// Merged from shrink-image.test.ts
{
/**
 * El fondo del chat se reduce por pasos: primero la calidad, luego el lado,
 * hasta 1,5 MB; si ninguno llega, el más liviano mientras no pase de 6 MiB.
 */

const of = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: "image/webp" });

test("baja la calidad 0,82 → 0,7 → 0,6 en 2560 px y después pasa a 1920 px", () => {
  assert.deepEqual(
    SHRINK_STEPS.map(({ side, quality }) => `${side}@${quality}`),
    ["2560@0.82", "2560@0.7", "2560@0.6", "1920@0.82", "1920@0.7", "1920@0.6"],
  );
});

test("más de 6 MiB en todos los pasos no se puede reducir; ningún paso codificado no se puede leer", async () => {
  await assert.rejects(shrinkLadder(async () => of(BACKGROUND_MAX + 1)), (e: unknown) => e instanceof ShrinkError && e.code === "too_big");
  await assert.rejects(shrinkLadder(async () => null), (e: unknown) => e instanceof ShrinkError && e.code === "unreadable");
});

test("el lado largo baja hasta el paso sin deformar ni agrandar", () => {
  assert.deepEqual(fitWithin(4000, 3000, 2560), { width: 2560, height: 1920 });
  assert.deepEqual(fitWithin(3000, 6000, 1920), { width: 960, height: 1920 });
  assert.deepEqual(fitWithin(800, 600, 2560), { width: 800, height: 600 });
});

}
}

// Merged from workspace-loading-attachments.test.ts
{
const startup = (active: string | null) => ({
  active,
  workspaces: active ? [{ id: active, context_root: null, default_permission_mode: null }] : [],
});

test("stale generation cannot clear loadingWorkspace of a newer workspace switch", () => {
  createRoot((dispose) => {
    const store = createWorkspaceStore();
    const loading = createWorkspaceLoading(() => store.generation());

    const t1 = store.beginTransition(startup("ws-1"));
    const gen1 = store.generation();
    store.activate(t1);
    loading.begin(false, "ws-1");
    assert.equal(loading.loadingWorkspace(), true);

    const t2 = store.beginTransition(startup("ws-2"));
    const gen2 = store.generation();
    store.activate(t2);
    loading.begin(false, "ws-2");
    assert.equal(loading.loadingWorkspace(), true);

    // Stale transition finishes first: must not clear loading for ws-2.
    loading.finish(gen1);
    assert.equal(loading.loadingWorkspace(), true);

    // Current transition finishes: clears loading.
    loading.finish(gen2);
    assert.equal(loading.loadingWorkspace(), false);

    store.dispose();
    dispose();
  });
});

test("mayHaveImageThumbnail rejects PDFs and non-image extensions while keeping images and extensionless names", () => {
  for (const img of ["/tmp/a.png", "foto.JPEG", "logo.svg", "icono.ico", "captura.webp", "entradas/sin-extension"]) {
    assert.equal(mayHaveImageThumbnail(img), true, `expected ${img} to allow thumbnail`);
  }
  for (const doc of ["/tmp/Proyecto_Identificacion_Lenguas.pdf", "informe.PDF", "datos.xlsx", "archivo.har", "backup.zip", "notas.md"]) {
    assert.equal(mayHaveImageThumbnail(doc), false, `expected ${doc} to skip thumbnail fetch`);
  }
});

test("shouldAutoPreviewPage defers large PDF/Office files until explicitly clicked", () => {
  assert.equal(shouldAutoPreviewPage(undefined, true, false), false, "waits for file_size before auto-fetching");
  assert.equal(shouldAutoPreviewPage(AUTO_PAGE_PREVIEW_MAX_BYTES, false, false), true, "allows auto-preview at threshold");
  assert.equal(shouldAutoPreviewPage(AUTO_PAGE_PREVIEW_MAX_BYTES + 1, false, false), false, "defers files above threshold");
  assert.equal(shouldAutoPreviewPage(9_216_445, false, true), true, "loads on explicit click");
  assert.equal(shouldAutoPreviewPage(null, false, false), true, "falls back when file_size is unavailable");
});
}
