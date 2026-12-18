import "../../src/locales/catalogs";
import { render } from "solid-js/web";
import { aplicarLengua } from "../../src/lib/i18n";
import { EsqueletoDeAdjunto, FilaDeAdjuntos } from "../../../../packages/features/chat/src/screens/Attachments";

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
