import { createEffect, createMemo, createSignal, For, Show, Suspense, lazy } from "solid-js";
import { Portal } from "solid-js/web";
import Navegador from "lucide-solid/icons/external-link";
import IconoDescarga from "lucide-solid/icons/download";
import IconoCodigo from "lucide-solid/icons/code";
import IconoLado from "lucide-solid/icons/columns-2";
import IconoPrevia from "lucide-solid/icons/eye";
import IconoCambios from "lucide-solid/icons/git-compare";
import { Button } from "../../../../ui/src/Button";
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { cn } from "../../../../ui/src/lib/utils";
import { HEADER_HEIGHT } from "../../../../host/src/window";
import { t } from "../../../../ui/src/lib/i18n";
import { ariaDeAtajo, textoDeAtajo } from "../../../../ui/src/lib/shortcuts";
import { comoDiff } from "../model/diff";
import { CuerpoDeArchivo, SelectorDeDisposicion } from "../components/Changes";
import { cargarEditor } from "../model/editorLoad";
import { alternarAjuste, esAtajoDeAjuste } from "../../../../ui/src/lib/wrap";
import PaginaEnVivo from "../components/PagePreview";
import { type VisorProps, reparto, extension } from "./file-viewer-model";
import { Divisor, Migas, Previa, BarraDeEstado } from "./file-viewer-parts";
import { BarButton } from "../../../../ui/src/BarButton";
import { CON_SU_APP, Cuerpo } from "./file-viewer-body";
import { etiquetaDeDescarga } from "./file-viewer-download";
import { type EstadoDelVisor } from "./file-viewer-state";
import { type DisposicionDelVisor } from "./file-viewer-layout";
import { type MarcasDelVisor } from "./file-viewer-marks";
import { type LecturaDelVisor } from "./file-viewer-io";

const EditorDeCodigo = lazy(cargarEditor);

/** Lo que pinta el visor de archivos con su estado: la barra, los avisos, el código y la vista previa. */
export function vistaDelVisor(props: VisorProps, deps: EstadoDelVisor & DisposicionDelVisor & MarcasDelVisor & LecturaDelVisor) {
  const {
    previa, contenido, diff, leyendo, comparando, fallo, borrador, setBorrador, guardando, desincronizado,
    borrado, falloAfuera, hayCambios, deCodigo, editable, esTexto, sucio, textoActual,
    conPrevia, disposicion, ladoCodigo, ladoPrevia, elegir,
    partida, pagina, verCambios, mostrarCambios, alternarCambios, cursor, setCursor,
    lenguaje, guardar, conDescarga, puedeBajar, canOpenExternal, bajando, bajar, openExternal, conEditor, leerParte, avance, archivoDelArbol,
    pedirOffice, descartar, conGuardadoManual, textoDeLaPrevia,
  } = deps;
  let fila: HTMLDivElement | undefined;
  const pluginViewerOptions = createMemo(() => props.visores.pluginViewers?.(props.ruta) ?? []);
  const extKey = () => extension(props.ruta);
  const readSavedViewer = (ext: string): string => {
    if (!ext || typeof localStorage === "undefined") return "default";
    try {
      return localStorage.getItem(`danil.file.viewer.${ext}`) || "default";
    } catch {
      return "default";
    }
  };
  const [selectedViewer, setSelectedViewer] = createSignal<string>(readSavedViewer(extKey()));
  createEffect(() => {
    const saved = readSavedViewer(extKey());
    const valid = saved === "default" || pluginViewerOptions().some((o) => o.key === saved);
    setSelectedViewer(valid ? saved : "default");
  });
  const chooseViewer = (next: string) => {
    setSelectedViewer(next);
    const ext = extKey();
    if (ext && typeof localStorage !== "undefined") {
      try {
        if (next === "default") localStorage.removeItem(`danil.file.viewer.${ext}`);
        else localStorage.setItem(`danil.file.viewer.${ext}`, next);
      } catch {
        // Sin acceso a storage.
      }
    }
  };
  const activePluginViewerKey = createMemo(() => {
    const sel = selectedViewer();
    if (sel === "default") return null;
    return pluginViewerOptions().some((o) => o.key === sel) ? sel : null;
  });

  const controles = () => (
    <div data-file-controls class={cn("flex shrink-0 items-center gap-2", !props.toolbarMount && "border-b border-border pr-1.5 pl-2.5", !props.toolbarMount && HEADER_HEIGHT)}>
      <Show when={!props.toolbarMount}>
        <Migas ruta={props.ruta}>
          <Show when={sucio() || guardando()}>
            <span
              title={
                desincronizado()
                  ? t("code.file.save.over_agent")
                  : t("code.file.save.title")
              }
              class="shrink-0 text-caption text-warning-strong"
            >
              ●
            </span>
          </Show>
        </Migas>
      </Show>

      <span aria-live="polite" class="sr-only">
        {guardando() ? t("code.file.saving") : ""}
      </span>

      <Show when={conGuardadoManual()}>
        <Button
          variant="ghost"
          size="compact"
          class="shrink-0"
          disabled={guardando() || props.readOnly}
          onClick={descartar}
          title={desincronizado() ? t("code.file.discard.keep_agent") : t("code.file.discard.leave")}
        >
          {t("code.file.discard")}
        </Button>
        <Button
          variant="secondary"
          size="compact"
          class="shrink-0"
          disabled={guardando() || props.readOnly}
          onClick={() => void guardar()}
          aria-keyshortcuts={ariaDeAtajo("saveFile")}
          title={
            desincronizado()
              ? t("code.file.save.over_agent")
              : `${t("code.file.save.title")} (${textoDeAtajo("saveFile")})`
          }
        >
          {t("code.file.save")}
        </Button>
      </Show>

      <Show when={hayCambios() && !previa()}>
        <BarButton
          pressed={verCambios()}
          title={t("code.file.changes.title")}
          onClick={alternarCambios}
        >
          <IconoCambios size={13} aria-hidden="true" />
          <span class="sr-only">{t("code.file.view.changes")}</span>
        </BarButton>
      </Show>
      <Show when={mostrarCambios()}>
        <div class="flex @max-[560px]:hidden"><SelectorDeDisposicion /></div>
      </Show>

      <Show when={conPrevia()}>
        <div role="group" aria-label={t("code.file.layout.label")} class="flex shrink-0 gap-0.5">
          <BarButton pressed={disposicion() === "codigo"} onClick={() => elegir("codigo")} title={t("code.file.layout.code")}>
            <IconoCodigo size={13} aria-hidden="true" />
            <span class="sr-only">{t("code.file.layout.code")}</span>
          </BarButton>
          <BarButton pressed={disposicion() === "lado"} onClick={() => elegir("lado")} title={t("code.file.layout.split.title")} class="@max-[560px]:hidden">
            <IconoLado size={13} aria-hidden="true" />
            <span class="sr-only">{t("code.file.layout.split")}</span>
          </BarButton>
          <BarButton pressed={disposicion() === "previa"} onClick={() => elegir("previa")} title={t("code.file.view.preview")}>
            <IconoPrevia size={13} aria-hidden="true" />
            <span class="sr-only">{t("code.file.view.preview")}</span>
          </BarButton>
        </div>
      </Show>

      <Show when={pluginViewerOptions().length > 0 && props.visores.renderPluginViewer}>
        <label class="flex shrink-0 items-center gap-1 text-caption text-neutral-500">
          <span class="sr-only">{t("code.file.open_with")}</span>
          <select
            data-open-with-select=""
            aria-label={t("code.file.open_with")}
            title={t("code.file.open_with")}
            value={activePluginViewerKey() ?? "default"}
            onChange={(e) => chooseViewer(e.currentTarget.value)}
            class="h-6 max-w-[160px] rounded-md border border-border bg-surface-raised px-1.5 text-caption text-neutral-700 outline-none focus:border-primary"
          >
            <option value="default">{t("code.file.open_with.default")}</option>
            <For each={pluginViewerOptions()}>
              {(opt) => <option value={opt.key}>{opt.label}</option>}
            </For>
          </select>
        </label>
      </Show>

      {/* Los scripts se muestran en su carpeta; no se ejecutan al abrirlos. */}
      <Show when={canOpenExternal()}>
        <Button
          variant="ghost"
          size="compact"
          class="shrink-0 gap-1.5 text-neutral-500"
          title={t("code.file.open_external.title")}
          onClick={() => void openExternal()}
        >
          <Navegador size={13} aria-hidden="true" />
          <span class="sr-only">{CON_SU_APP.includes(extension(props.ruta)) ? t("code.file.open_with_app") : t("code.file.open_external")}</span>
        </Button>
      </Show>
      <Show when={puedeBajar()}>
        <Button
          variant="ghost"
          size="compact"
          class="shrink-0 gap-1.5 text-neutral-500"
          title={bajando() ? etiquetaDeDescarga(avance()) : t("code.file.download")}
          disabled={bajando()}
          onClick={() => void bajar()}
        >
          <IconoDescarga size={13} aria-hidden="true" />
          <span class="sr-only">{bajando() ? etiquetaDeDescarga(avance()) : t("code.file.download")}</span>
        </Button>
      </Show>
    </div>
  );

  return (
    <div
      tabindex="-1"
      classList={{ "outline-none": true }}
      onKeyDown={(e) => {
        // Desde la vista previa el editor está escondido y su Mod-s no oye nada.
        if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && editable()) {
          e.preventDefault();
          void guardar();
          return;
        }
        if (!esAtajoDeAjuste(e)) return;
        e.preventDefault();
        alternarAjuste();
      }}
      class="@container flex h-full min-h-0 flex-col"
    >
      <Show when={props.toolbarMount} fallback={controles()}>
        {(mount) => <Show when={props.visible && mount()()}>
          {(target) => <Portal mount={target()}>{controles()}</Portal>}
        </Show>}
      </Show>

      <Show when={borrado()}>
        <div class="flex shrink-0 items-center gap-2 border-b border-border bg-surface-raised px-3 py-1.5">
          <p class="m-0 min-w-0 flex-1 text-caption text-warning-strong">{t("code.file.deleted")}</p>
          <Button variant="ghost" size="compact" class="shrink-0" disabled={guardando() || props.readOnly} onClick={() => props.onBorrado?.()}>
            {t("code.file.deleted.close")}
          </Button>
          <Button variant="secondary" size="compact" class="shrink-0" disabled={guardando() || props.readOnly} onClick={() => void guardar()}>
            {t("code.file.deleted.save")}
          </Button>
        </div>
      </Show>

      {/* Sin este aviso, guardar pisaba el turno del agente en silencio. */}
      <Show when={desincronizado()}>
        <p class="m-0 border-b border-border bg-surface-raised px-3 py-2 text-caption text-warning-strong">
          {t("code.file.raced")}
        </p>
      </Show>

      <Show when={falloAfuera()}>
        {(f) => (
          <div class="border-b border-border p-3">
            <StatusNote status={statusFromFailure(f())} />
          </div>
        )}
      </Show>

      <Show when={fallo()}>
        {(f) => (
          <div class="p-3">
            <StatusNote status={statusFromFailure(f())} />
          </div>
        )}
      </Show>

      {/* Visor declarado o iframe provisto por un plugin (`ui.viewers[]`) cuando se eligió en «Abrir con…». */}
      <Show
        when={activePluginViewerKey() && props.visores.renderPluginViewer ? activePluginViewerKey() : null}
        fallback={
          <>
            {/* Solo el lado del código espera al archivo: el panel de la vista existe desde que se abre la pestaña. */}
            <div ref={fila} class="flex min-h-0 min-w-0 flex-1">
        <div
          class={cn("min-h-0 min-w-0 flex-col", ladoCodigo() ? "flex" : "hidden", !partida() && "flex-1")}
          style={partida() ? { flex: `0 0 ${reparto() * 100}%` } : undefined}
        >
          <Show
            when={contenido()}
            fallback={
              <Show when={!fallo()}>
                <p class="m-0 p-3 text-xs text-neutral-500">
                  {leyendo() ? t("code.file.opening") : t("code.file.unreadable")}
                </p>
              </Show>
            }
          >
            {(c) => (
              <>
                <Show when={mostrarCambios()}>
                  <Show
                    when={diff()}
                    fallback={
                      <p class="m-0 p-3 text-xs text-neutral-500">
                        {comparando() ? t("code.comparing") : t("code.file.gone_from_diff")}
                      </p>
                    }
                  >
                    {(d) => (
                      <div data-select-scope class="min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-muted">
                        {/* Ya llega con el archivo entero de contexto: no hay tramo que traer. */}
                        <CuerpoDeArchivo archivo={d()} onDesplegar={() => {}} llena />
                      </div>
                    )}
                  </Show>
                </Show>

                <Show when={!mostrarCambios() && !editable()}>
                  <div data-select-scope class="min-h-0 min-w-0 flex-1 overflow-y-auto bg-surface-muted">
                    <Cuerpo contenido={c()} ruta={props.ruta} onOpenExternal={() => void openExternal()} pedirOffice={pedirOffice} leerParte={leerParte()} archivo={archivoDelArbol()} conDescarga={conDescarga()} visores={props.visores} />
                  </div>
                </Show>

                {/* Montado mientras se pueda escribir, también escondido o con un fallo encima. */}
                <Show when={conEditor() && editable()}>
                  <div class={cn("min-h-0 min-w-0 flex-1 flex-col", mostrarCambios() ? "hidden" : "flex")}>
                    <Suspense
                      fallback={<CuerpoDeArchivo archivo={comoDiff(props.ruta, c().text)} onDesplegar={() => {}} />}
                    >
                      <EditorDeCodigo
                        ruta={props.ruta}
                        texto={borrador() ?? c().text}
                        readOnly={props.readOnly}
                        onEscribir={text => { if (!props.readOnly) setBorrador(text); }}
                        onGuardar={() => void guardar()}
                        onCursor={(linea, columna) => setCursor({ linea, columna })}
                      />
                    </Suspense>
                  </div>
                </Show>
              </>
            )}
          </Show>
        </div>

        <Show when={partida()}>
          <Divisor fila={() => fila} />
        </Show>

        <Show when={ladoPrevia()}>
          <div
            data-select-scope
            class={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
              ladoCodigo() && "border-l border-border",
            )}
          >
            <Show
              when={pagina()}
              fallback={<Previa texto={textoDeLaPrevia()} ruta={props.ruta} aSangre={deCodigo() !== false} visores={props.visores} />}
            >
              {(url) => <PaginaEnVivo url={url()} nombre={props.ruta} />}
            </Show>
          </div>
        </Show>
      </div>

      <Show when={esTexto()}>
        <BarraDeEstado
          cursor={ladoCodigo() && !mostrarCambios() && editable() ? cursor() : null}
          texto={textoActual()}
          lenguaje={lenguaje()}
        />
      </Show>
          </>
        }
      >
        {(viewerKey) => (
          <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-plugin-file-viewer={viewerKey()}>
            <Suspense fallback={<p class="m-0 p-3 text-xs text-neutral-500">{t("code.file.opening")}</p>}>
              {props.visores.renderPluginViewer!({
                viewerKey: viewerKey(),
                ruta: props.ruta,
                text: contenido()?.kind === "text" ? textoActual() : null,
                leerParte: leerParte(),
              })}
            </Suspense>
          </div>
        )}
      </Show>
    </div>
  );
}
