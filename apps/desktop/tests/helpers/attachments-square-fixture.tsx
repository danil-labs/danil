import "../../src/locales/catalogs";
import { render } from "solid-js/web";
import { aplicarLengua } from "../../src/lib/i18n";
import Adjuntos, { EsqueletoDeAdjunto, FilaDeAdjuntos } from "../../../../packages/features/chat/src/screens/Attachments";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { FileBytesSource, FileMachine } from "../../../../packages/ui/src/fileMachine";

/** Monta adjuntos reales (`Adjunto`, `Tarjeta`, `TarjetaEnCamino`, `EsqueletoDeAdjunto`) en jsdom. */
export function createAttachmentsHarness() {
  aplicarLengua();
  const miniaturaCalls: string[] = [];
  return {
    miniaturaCalls,
    mount: (root: HTMLElement) =>
      render(
        () => (
          <div>
            <EsqueletoDeAdjunto forma="archivo" />
            <EsqueletoDeAdjunto forma="imagen" />
            <FilaDeAdjuntos
              rels={["alfa.danil.ai_Archive.har", "reporte.pdf", "captura.png"]}
              ocultas={[]}
              cajas={[
                { id: 1, forma: "archivo", progreso: { fase: "subiendo", hecho: 45, total: 100, nombre: "archivo-grande.zip" } },
                { id: 2, forma: "archivo" },
              ]}
              miniatura={async (rel) => {
                miniaturaCalls.push(rel);
                return rel.endsWith(".png") ? "data:image/png;base64,AA==" : null;
              }}
              renderPdf={() => null}
              onQuitar={() => {}}
              onCancelar={() => {}}
            />
          </div>
        ),
        root,
      ),
  };
}

/** Un adjunto de Office ya enviado a la VM: `convert` es lo que contesta `office_preview` y `book` los bytes que lee la tarea. */
export function createOfficeHarness(options: { convert: () => Promise<{ pdf: string }>; book?: Uint8Array; gone?: boolean }) {
  aplicarLengua();
  const calls: { command: string; machine?: string }[] = [];
  setMachineRoute((async (command: string, _args: unknown, opts?: { headers?: Record<string, string> }) => {
    calls.push({ command, machine: opts?.headers?.["x-danil-machine"] });
    if (command === "office_preview") return options.convert();
    throw { what: "unsupported", detail: "io" };
  }) as never);
  return {
    calls,
    mount: (root: HTMLElement, path: string) =>
      render(
        () => (
          <FileMachine.Provider value={() => "vm"}>
            <FileBytesSource.Provider value={async () => (options.book ? { bytes: options.book, mime: "" } : null)}>
              <Adjuntos
                rels={[path]}
                miniatura={async () => null}
                preview={async (rel) => (options.gone ? null : { rel, kind: "binary", text: null, data_url: null, pdf: null, bytes: 10, truncated: false })}
                renderPdf={(p) => <div data-pdf={p.base64} />}
              />
            </FileBytesSource.Provider>
          </FileMachine.Provider>
        ),
        root,
      ),
  };
}
