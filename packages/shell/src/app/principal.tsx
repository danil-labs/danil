import { t } from "../../../ui/src/lib/i18n";
import { type Agent } from "../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos, type OpcionDeModelo } from "../../../ui/src/lib/models.ts";
import { type Superficie } from "../../../ui/src/lib/surfaces.ts";
import { handoverProviderLabel, type createSendGates as T_createSendGates, type createThreadSide as T_createThreadSide } from "../../../features/chat/src";
import { type CarryCheck } from "../../../features/machines/src/queries/carry.ts";
import { machineName, machines, runOn } from "../../../features/machines/src/queries/store";
import { type createWorkspaceSession as T_createWorkspaceSession } from "../../../features/projects/src";
import { type DeleteTarget } from "../../../features/projects/src/queries/deleteTask.ts";
import { type ClonEnCurso } from "../../../features/projects/src/screens/AddWorkdir.tsx";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { type AttentionStore } from "../../../features/projects/src/screens/workspace-session.ts";
import McpSignInNotice from "../../../features/settings/src/screens/McpSignInNotice";
import { type ActivityEvent } from "../../../engine-client/src/activity.ts";
import { capabilities } from "../../../host/src/platform";
import { hasNativeComputerUse } from "../../../host/src/computerUse";
import { openOrganizationSelector, openUpgradePlan } from "../../../host/src/channels-upgrade";
import { getComputerUseStore } from "../../../session/src/computer-use";
import { Button } from "../../../ui/src/Button";
import { ChannelsUpgradeDialog } from "../../../ui/src/ChannelsUpgradeNotice";
import { Toast, ToastStack } from "../../../ui/src/Toast";
import { formatCuaErrorToast } from "../shell/cua-error-toast";
import AvisoDeCarpeta from "../shell/FolderNotice";
import AvisoDeDisco from "../shell/StorageNotice";
import AvisoDeMaterial from "../shell/MaterialNotice";
import TaskNotifier from "../shell/TaskNotifier";
import { AnadirCarpeta, AvisoDeVersion, CarrySheet, CloseGuard, DeleteTaskDialog, HandoverDialog, Integraciones, onceTrue, Settings, WelcomeTour } from "./lazy-screens";
import { Show, Suspense, batch, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import { afterIdle } from "../../../ui/src/lib/idle";
import { retryableLazy } from "../../../ui/src/LazyPart";

const CuaLiveBanner = retryableLazy(() => import("../shell/CuaLiveBanner"));


/** Lo que el bloque usaba del cuerpo de App. */
export type PrincipalDeps = {
  ColumnasDePrincipal: () => JSX.Element;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  activityNotice: Accessor<ActivityEvent | null>;
  agentesEnUso: () => string[];
  agents: Accessor<Agent[]>;
  anadiendoCarpeta: Accessor<boolean>;
  archivos: () => string[];
  attention: AttentionStore;
  aviso: Accessor<{ texto: string; boton?: string; ir?: () => void } | null>;
  carryModule: ReturnType<typeof T_createSendGates>["carryModule"];
  cerrarAjustes: () => void;
  claveAbierta: () => string;
  confirmarTraspaso: () => void;
  connectionError: Accessor<string | null>;
  deleteTarget: Accessor<DeleteTarget | null>;
  deletedTaskMembers: (members: { project: string; id: string }[]) => void;
  despuesDeTraer: Map<string, "continue" | "branch">;
  dirtyTaskFiles: (id: string) => string[];
  draftProjectError: Accessor<string | null>;
  errorVisible: () => string | null;
  filaDe: (id: string) => SessionRow | undefined;
  hojaDeLlevar: Accessor<{ key: string; check: CarryCheck; busy?: boolean } | null>;
  imagenDeVentana: () => string | null;
  inicioDeCarpeta: ReturnType<typeof T_createThreadSide>["inicioDeCarpeta"];
  mandar: (attachments: string[]) => Promise<boolean>;
  modelosParaAgentes: Accessor<{ superficies: Superficie[]; catalogos: CatalogosDeModelos }>;
  nuevaSesion: (enProyecto?: string) => void;
  openAgentProfile: (enProyecto: string, name: string) => void;
  project: Accessor<string>;
  projectCatalog: ReturnType<typeof T_createWorkspaceSession>["projectCatalog"];
  projectReadError: Accessor<string | null>;
  proyectoAbierto: Accessor<string | null>;
  recargarMaterial: () => Promise<void>;
  retryStartupRead: () => Promise<void>;
  sessionId: Accessor<string | null>;
  setActivityNotice: Setter<ActivityEvent | null>;
  setAnadiendoCarpeta: Setter<boolean>;
  setAviso: Setter<{ texto: string; boton?: string; ir?: () => void } | null>;
  setClonEnCurso: Setter<ClonEnCurso | null>;
  setDeleteTarget: Setter<DeleteTarget | null>;
  setDeletingEditors: Setter<{ workspace: string | null; ids: string[] } | null>;
  setDraftProjectError: Setter<string | null>;
  setError: Setter<string | null>;
  setHojaDeLlevar: Setter<{ key: string; check: CarryCheck; busy?: boolean } | null>;
  setInicioDeCarpeta: ReturnType<typeof T_createThreadSide>["setInicioDeCarpeta"];
  setProjectReadError: Setter<string | null>;
  setReadRevision: Setter<number>;
  setStartupReadError: Setter<string | null>;
  setTraspasoPendiente: Setter<{ clave: string; sesion: string; desde: string; desdeModelo: string | null; opcion: OpcionDeModelo } | null>;
  settings: Accessor<string | null>;
  startupReadError: Accessor<string | null>;
  traer: (key: string) => Promise<void>;
  traspasoPendiente: Accessor<{ clave: string; sesion: string; desde: string; desdeModelo: string | null; opcion: OpcionDeModelo } | null>;
  veloDeVentana: () => number;
  workspaceActivo: Accessor<string | null>;
  channelsUpgradeOpen: Accessor<boolean>;
  channelsUpgradeOrgId: Accessor<string | null>;
  channelsUpgradeRequired: Accessor<boolean>;
  closeChannelsUpgrade: () => void;
  onChannelsUpgradeRequired: () => void;
  openMessagingChannels?: () => void;
  openMessagingConnectors?: () => void;
};

export function createPrincipal(deps: PrincipalDeps) {
  const { ColumnasDePrincipal, abrirSesion, activityNotice, agentesEnUso, agents, anadiendoCarpeta, archivos, attention, aviso, carryModule, cerrarAjustes, channelsUpgradeOpen, channelsUpgradeOrgId, channelsUpgradeRequired, claveAbierta, closeChannelsUpgrade, confirmarTraspaso, connectionError, deleteTarget, deletedTaskMembers, despuesDeTraer, dirtyTaskFiles, draftProjectError, errorVisible, filaDe, hojaDeLlevar, imagenDeVentana, inicioDeCarpeta, mandar, modelosParaAgentes, nuevaSesion, onChannelsUpgradeRequired, openAgentProfile, openMessagingChannels, openMessagingConnectors, project, projectCatalog, projectReadError, proyectoAbierto, recargarMaterial, retryStartupRead, sessionId, setActivityNotice, setAnadiendoCarpeta, setAviso, setClonEnCurso, setDeleteTarget, setDeletingEditors, setDraftProjectError, setError, setHojaDeLlevar, setInicioDeCarpeta, setProjectReadError, setReadRevision, setStartupReadError, setTraspasoPendiente, settings, startupReadError, traer, traspasoPendiente, veloDeVentana, workspaceActivo } = deps;
  const anadioAlgunaVez = onceTrue(anadiendoCarpeta);
  // La bienvenida (su trozo y su lectura de identity) no sale con el arranque: espera al reposo tras el primer pintado.
  const [trasElArranque, setTrasElArranque] = createSignal(false);
  void afterIdle().then(() => setTrasElArranque(true));
  const Principal = () => (
    // UNA superficie continua, no tres tarjetas flotando: las columnas
    // pegan con el chat y se separan con hairline y divisor arrastrable
    // (shells → surfaces → components).

    // Continua no quiere decir de un solo tono: los rieles llevan `bg`
    // y el chat `surface` (`ColumnaLateral`), y lo que la regla prohíbe
    // —hueco, sombra, esquina redondeada— sigue prohibido.

    // Sin cabecera y sin título de app, como Claude: la ventana ya se
    // llama Danil.
    <div
      class="relative isolate flex h-full flex-col overflow-hidden bg-surface"
      // `.tab-active` repite este fondo dentro de la pestaña para fundirse con su panel.
      style={{
        "--window-image": imagenDeVentana() ? `url("${imagenDeVentana()}")` : "none",
        "--window-veil": String(veloDeVentana()),
      }}
    >
      <Show when={capabilities().nativeWindow}>
        <Suspense fallback={null}><CloseGuard title={(id) => filaDe(id)?.title} /></Suspense>
      </Show>
      <ToastStack>
        {/* Aquí y no en Configuración: ahí no entra nadie a buscar
            actualizaciones. El panel de «Estado del entorno» dice lo
            mismo para quien va a mirar; esto es para quien no va a ir. */}
        <Show when={capabilities().updater}>
          <Suspense fallback={null}><AvisoDeVersion /></Suspense>
        </Show>
        {/* Debajo del de versión y con la misma forma: los dos son avisos
            que no interrumpen. Si coinciden, el de versión queda arriba:
            reiniciar afecta a lo que estés haciendo, y traer material no. */}
        <AvisoDeMaterial />
        {/* El disco de la máquina: `warn` se cierra, `critical` y `full` se quedan. */}
        <AvisoDeDisco />
        <Show when={hasNativeComputerUse() ? getComputerUseStore().error() : null}>
          {(cuaError) => (
            <Toast
              data-cua-error-toast=""
              tone="error"
              onDismiss={() => getComputerUseStore().clearError()}
            >
              <p class="m-0 break-words text-xs text-error-strong">
                {formatCuaErrorToast(getComputerUseStore().errorCode(), cuaError())}
              </p>
            </Toast>
          )}
        </Show>
        <AvisoDeCarpeta project={project()} session={sessionId()} />
        <McpSignInNotice session={sessionId()} />
        <Show when={activityNotice()}>{notice => <Toast onDismiss={() => setActivityNotice(null)}>
          <div class="grid min-w-0 flex-1 gap-2">
          <p class="m-0 text-sm font-medium">{notice().title}</p>
          <p class="m-0 text-xs text-neutral-500">{t(`activity.state.${notice().state}`)} · {notice().machine ? machineName(notice().machine!) : t("activity.this_machine")}</p>
          </div>
        </Toast>}</Show>
        <Show when={capabilities().nativeWindow}>
          <TaskNotifier
            attention={attention.list()}
            workspace={workspaceActivo()}
            inView={(id) => !proyectoAbierto() && id === sessionId()}
            title={(id) => filaDe(id)?.title}
            open={(project, id) => void abrirSesion(project, id)}
          />
        </Show>
        {/* Una lectura que falló va a la pila y no al riel: encima de «Nueva
            tarea» se quedaba fija tras un gesto fallido. La conexión no tiene
            cruz: se quita sola al volver el motor. Mientras una VM administrada
            despierta en segundo plano, no se alarma con errores de lectura. */}
        <Show when={(startupReadError() ?? draftProjectError() ?? projectReadError()) ?? connectionError()}>{failure => {
          const lectura = () => !!(startupReadError() || draftProjectError() || projectReadError());
          return <Toast data-read-status="" onDismiss={lectura() ? () => { setStartupReadError(null); setDraftProjectError(null); setProjectReadError(null); } : undefined}>
            <Show when={lectura()}><p class="m-0 text-xs font-medium text-neutral-950">{t("shell.read.failed")}</p></Show>
            <Show when={!lectura() || failure() !== t("shell.service.failed")}><p class="m-0 break-words text-xs text-neutral-500">{failure()}</p></Show>
            <Show when={lectura()}><div><Button variant="outline" size="compact" onClick={() => {
              setReadRevision(n => n + 1);
              if (startupReadError()) void retryStartupRead();
              else if (!draftProjectError()) void recargarMaterial();
            }}>{t("common.part.retry")}</Button></div></Show>
          </Toast>;
        }}</Show>
        {/* El error del último gesto, y no caduca solo: uno que se va a los
            segundos no se llega a leer. Lo quita su cruz o el cambio de
            workspace. */}
        <Show when={errorVisible()}>
          {(e) => (
            <Toast data-toast-error="" tone="error" onDismiss={() => setError(null)}>
              <p class="m-0 break-words text-xs text-error-strong">{e()}</p>
            </Toast>
          )}
        </Show>
        <Show when={aviso()}>
          {(a) => (
            <Toast data-space-toast="" onDismiss={() => setAviso(null)}>
              <p class="m-0 break-words text-xs text-neutral-950">{a().texto}</p>
              <Show when={a().ir}>
                {(ir) => (
                  <div>
                    <Button variant="outline" size="compact" onClick={() => { setAviso(null); ir()(); }}>
                      {a().boton}
                    </Button>
                  </div>
                )}
              </Show>
            </Toast>
          )}
        </Show>
      </ToastStack>

      <Show when={deleteTarget()}>{target => (
        <DeleteTaskDialog target={target()} dirty={dirtyTaskFiles}
          isCurrent={() => target().workspace === workspaceActivo()}
          lock={ids => setDeletingEditors(ids.length ? { workspace: target().workspace, ids } : null)}
          onDeleted={members => { if (target().workspace === workspaceActivo()) deletedTaskMembers(members); }}
          onClose={() => setDeleteTarget(null)} />
      )}</Show>

      {/* Una vez por persona (identity), en web, `/m` y Desk: con un workspace abierto, tras el primer pintado y en reposo. */}
      <Show when={workspaceActivo() && trasElArranque()}>
        <Suspense fallback={null}><WelcomeTour /></Suspense>
      </Show>

      {/* El traspaso de proveedor se confirma una vez y se guarda como
          intento: viaja en el turno siguiente, no al elegir el modelo. */}
      <Show when={traspasoPendiente()}>{(pedido) => (
        <HandoverDialog
          from={handoverProviderLabel(pedido().desde, pedido().desdeModelo, agents(), t("chat.credits.label"))}
          to={handoverProviderLabel(pedido().opcion.agent, pedido().opcion.model.id, agents(), t("chat.credits.label"))}
          onCancel={() => setTraspasoPendiente(null)}
          onConfirm={confirmarTraspaso}
        />
      )}</Show>

      {/* Sin workspace no hay carpeta donde escribir: aquí sí se tapa
          todo, riel incluido. Es la única pantalla que lo hace —el
          estado vacío de contexto se puede usar; esto no tiene dónde
          guardar nada. */}
      <Show when={hasNativeComputerUse()}>
        <Suspense fallback={null}><CuaLiveBanner /></Suspense>
      </Show>
      <ColumnasDePrincipal />


      {/* Perezoso: se pide la primera vez que se abre «Añadir carpeta» y luego sigue montado (el clon en curso es suyo). */}
      <Show when={anadioAlgunaVez()}>
        <AnadirCarpeta machines={machines} runOn={runOn} machineName={machineName}
          abierto={anadiendoCarpeta()}
          workspace={workspaceActivo()}
          inicio={inicioDeCarpeta()}
          onClon={setClonEnCurso}
          onCerrar={() => batch(() => {
            setAnadiendoCarpeta(false);
            setInicioDeCarpeta(null);
          })}
          onHecho={async (p, activate) => {
            await projectCatalog.changed();
            // Se sigue en «Nueva tarea» dentro de ella; su página queda a un clic en su nombre.
            if (activate) nuevaSesion(p.id);
          }}
        />
      </Show>

      <Show when={hojaDeLlevar()} keyed>
        {(hoja) => (
          <Suspense fallback={null}>
            <CarrySheet
              check={hoja.check}
              busy={hoja.busy}
              onCancel={() => setHojaDeLlevar(null)}
              onConfirm={(choice, state) => {
                const { key, check } = hoja;
                const mod = carryModule();
                mod?.planCarry(key, check, mod.jobFor(check, choice), state);
                setHojaDeLlevar(null);
                if (check.task) {
                  despuesDeTraer.set(key, choice.next);
                  void traer(key);
                } else if (claveAbierta() === key) void mandar(archivos());
              }}
            />
          </Suspense>
        )}
      </Show>

      {/* El nombre del workspace ya no se deduce de la ruta: lo lee el propio
          menú de la cabecera, que es quien sabe cuál está activo. */}

      <Show when={settings() !== null}>
        <Suspense fallback={null}>
          <Settings
            workspace={workspaceActivo()}
            panel={settings() || undefined}
            modelos={modelosParaAgentes()}
            proyecto={proyectoAbierto() ?? project()}
            agentesEnUso={agentesEnUso()}
            onClose={cerrarAjustes}
            integraciones={(p) => <Suspense fallback={null}><Integraciones {...p} /></Suspense>}
            onAgentProfile={(enProyecto, name) => {
              cerrarAjustes();
              openAgentProfile(enProyecto, name);
            }}
            onOpenChannels={openMessagingChannels ? () => {
              cerrarAjustes();
              openMessagingChannels();
            } : undefined}
            onOpenConnectors={openMessagingConnectors ? () => {
              cerrarAjustes();
              openMessagingConnectors();
            } : undefined}
            channelsUpgradeRequired={channelsUpgradeRequired()}
            onChannelsUpgradeRequired={() => {
              cerrarAjustes();
              onChannelsUpgradeRequired();
            }}
          />
        </Suspense>
      </Show>

      <ChannelsUpgradeDialog
        open={channelsUpgradeOpen()}
        onClose={closeChannelsUpgrade}
        onSwitchOrganization={() => {
          cerrarAjustes();
          openOrganizationSelector();
        }}
        onUpgradePlan={() => {
          void openUpgradePlan(channelsUpgradeOrgId()).catch(() => undefined);
        }}
      />
    </div>
  );
  return { Principal };
}
