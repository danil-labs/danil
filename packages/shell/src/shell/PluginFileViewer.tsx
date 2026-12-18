/**
 * Renderizador de visores de archivo declarados por plugins (`ui.viewers[]`) en el panel derecho.
 * - Nivel declarado (`render: "declared"`): usa `DeclaredPluginView` con los estilos de Danil
 *   (parsea `.csv`/`.tsv` vía `parseTable` y `.xlsx` vía `parseXlsxTable`).
 * - Nivel con código (`render: "iframe"`): reutiliza el único `PluginFrame` + `danil:file`.
 */
import { createMemo, createResource, Show } from "solid-js";
import { readTreeFile } from "../../../engine-client/src/index.ts";
import type { LeerParte } from "../../../host/src/tree-download";
import {
  getActiveExtensionUiSnapshot,
  invokeExtensionTool,
  resolveLocalizedRailLabel,
  type PluginViewerItem,
} from "../../../platform-client/src/extensions.ts";
import { DeclaredPluginView } from "../../../ui/src/DeclaredPluginView";
import { parseTable } from "../../../ui/src/lib/csv";
import { manifiesto, t } from "../../../ui/src/lib/i18n";
import { parseXlsxTable } from "../../../ui/src/lib/xlsx";
import PluginFrame from "./PluginFrame";

const MAX_BINARY_VIEWER_BYTES = 10 * 1024 * 1024;

async function readBinaryFile(leerParte: LeerParte): Promise<Uint8Array | null> {
  try {
    const { bytes } = await readTreeFile(leerParte, { max: MAX_BINARY_VIEWER_BYTES });
    return bytes;
  } catch {
    return null;
  }
}

function fileExtension(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot > 0 ? path.slice(dot + 1).toLowerCase() : "";
}

function fileName(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash >= 0 ? path.slice(slash + 1) : path;
}

export default function PluginFileViewer(props: {
  viewerKey: string;
  ruta: string;
  text: string | null;
  leerParte: LeerParte | null;
}) {
  const snap = () => getActiveExtensionUiSnapshot();
  const viewer = createMemo<PluginViewerItem | null>(
    () => snap().viewers.find((v) => v.key === props.viewerKey) ?? null,
  );
  const ext = () => fileExtension(props.ruta);

  const sheetKey = createMemo<string | null>(() => {
    const v = viewer();
    if (!v || v.render !== "declared" || v.view?.component !== "table") return null;
    const textLen = props.text === null ? -1 : props.text.length;
    return `${v.key}\0${props.ruta}\0${ext()}\0${textLen}\0${props.leerParte ? "1" : "0"}`;
  });

  const [sheet] = createResource(sheetKey, async () => {
    const currentExt = ext();
    const text = props.text;
    const leerParte = props.leerParte;
    if (currentExt === "csv" || currentExt === "tsv") {
      const delim = currentExt === "tsv" ? "\t" : ",";
      if (text !== null) {
        return parseTable(text, delim);
      }
      if (leerParte) {
        const bytes = await readBinaryFile(leerParte);
        if (bytes) {
          return parseTable(new TextDecoder("utf-8", { fatal: false }).decode(bytes), delim);
        }
      }
      return { rows: [], truncated: false };
    }
    if (currentExt === "xlsx" && leerParte) {
      const bytes = await readBinaryFile(leerParte);
      if (!bytes) return { rows: [], truncated: false };
      return parseXlsxTable(bytes);
    }
    return { rows: [], truncated: false };
  });

  return (
    <Show
      when={viewer()}
      fallback={<p class="m-0 p-4 text-xs text-neutral-500">{t("code.file.unreadable")}</p>}
    >
      {(v) => (
        <Show
          when={v().render === "declared" && v().view}
          fallback={
            <Show when={v().entry ? v().key : null} keyed>
              {(_viewerKey) => (
                <PluginFrame
                  pluginId={v().extensionSlug}
                  extensionId={v().extensionId}
                  title={resolveLocalizedRailLabel(v().title, manifiesto().codigo)}
                  url={v().entry!}
                  contextId={snap().contextId}
                  workspaceId={snap().workspaceId}
                  orgId={snap().orgId}
                  filePayload={{
                    path: props.ruta,
                    name: fileName(props.ruta),
                    extension: `.${ext()}`,
                    text: props.text,
                    readOnly: v().readOnly,
                  }}
                />
              )}
            </Show>
          }
        >
          {(declaredView) => (
            <Show
              when={!sheet.loading}
              fallback={<p class="m-0 p-4 text-xs text-neutral-500">{t("code.file.opening")}</p>}
            >
              <DeclaredPluginView
                view={declaredView()}
                title={resolveLocalizedRailLabel(v().title, manifiesto().codigo)}
                locale={manifiesto().codigo}
                sheetRows={sheet()?.rows}
                truncated={sheet()?.truncated}
                onInvokeTool={(tool, args) =>
                  invokeExtensionTool(v().extensionId, tool, args, {
                    context: snap().contextId,
                    workspaceId: snap().workspaceId,
                    orgId: snap().orgId,
                  })
                }
              />
            </Show>
          )}
        </Show>
      )}
    </Show>
  );
}
