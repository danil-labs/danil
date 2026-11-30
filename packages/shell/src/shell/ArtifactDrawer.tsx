import Maximize2 from "lucide-solid/icons/maximize-2";
import Minimize2 from "lucide-solid/icons/minimize-2";
import X from "lucide-solid/icons/x";
import { Show, Suspense } from "solid-js";
import VisorDeArtefacto from "../../../features/artifacts/src/screens/ArtifactViewer";
import { HEADER_HEIGHT } from "../../../host/src/window";
import { Button } from "../../../ui/src/Button";
import { IconoDeArchivo } from "../../../ui/src/FileIcon";
import { t } from "../../../ui/src/lib/i18n";
import type { TaskArtifact } from "../../../ui/src/lib/taskFiles";
import { cn } from "../../../ui/src/lib/utils";
import { renderImage, renderPdf, renderTable } from "../app/chatSlots";
import { VisorDeArchivo } from "../app/lazy-screens";
import { visoresDeCodigo } from "../featureSlots";

const nameOf = (path: string) => {
  const normalized = path.replaceAll("\\", "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1) || path;
};

/** Artifact or loose external file viewer hosted inside TaskSideShell. */
export default function ArtifactDrawer(props: {
  artifact: TaskArtifact;
  visible: boolean;
  expanded: boolean;
  expandedOnly: boolean;
  onExpand: (expanded: boolean) => void;
  onClose: () => void;
}) {
  const name = () => nameOf(props.artifact.rel);
  const closeLabel = () => t("projects.tabs.close_named", { title: name() });
  const tool = "size-6 shrink-0 p-0 text-neutral-500";

  return (
    <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-artifact-drawer="">
      <div
        class={cn("relative flex shrink-0 items-center gap-1.5 border-b border-border bg-surface-muted px-2", HEADER_HEIGHT)}
        data-artifact-header=""
      >
        <IconoDeArchivo ruta={props.artifact.rel} class="shrink-0 text-neutral-500" />
        <span
          data-artifact-title=""
          title={props.artifact.rel}
          class="min-w-0 flex-1 truncate font-mono text-label font-semibold text-neutral-950"
        >
          {name()}
        </span>
        <Show when={!props.expandedOnly}>
          <Button
            variant="ghost"
            size="iconCompact"
            class={tool}
            title={props.expanded ? t("code.panel.collapse") : t("code.panel.expand")}
            aria-label={props.expanded ? t("code.panel.collapse") : t("code.panel.expand")}
            onClick={() => props.onExpand(!props.expanded)}
          >
            <Show when={props.expanded} fallback={<Maximize2 size={15} />}>
              <Minimize2 size={15} />
            </Show>
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="iconCompact"
          class={tool}
          title={closeLabel()}
          aria-label={closeLabel()}
          onClick={() => props.onClose()}
        >
          <X size={15} />
        </Button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto bg-surface">
        <Show
          when={props.artifact.codigo}
          fallback={
            <VisorDeArtefacto
              path={props.artifact.path}
              rel={props.artifact.rel}
              kind={props.artifact.kind}
              session={props.artifact.session}
              renderPdf={renderPdf}
              renderImage={renderImage}
              renderTable={renderTable}
            />
          }
        >
          <Show when={props.artifact.path} keyed>
            {(path) => (
              <Suspense fallback={null}>
                <VisorDeArchivo
                  visores={visoresDeCodigo}
                  project={props.artifact.project}
                  session={props.artifact.session}
                  arbol=""
                  ruta={path}
                  suelto
                  cambiado={false}
                  visible={props.visible}
                  onSucio={() => {}}
                  onGuardador={() => {}}
                  onGuardado={() => {}}
                />
              </Suspense>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}
