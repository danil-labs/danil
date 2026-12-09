import {
  createEffect,
  createSignal,
  getOwner,
  lazy,
  Match,
  onCleanup,
  runWithOwner,
  Show,
  Suspense,
  Switch,
} from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { capabilities } from "../../../../host/src/platform";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure, prosaDe } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Toast, ToastPortal } from "../../../../ui/src/Toast";
import type { Conexiones } from "../queries/connect-store";
import { offerAccountWelcome } from "../model/account-welcome";
import { entrarAlWorkspaceFree } from "../queries/onboarding-store";
import { CabeceraDelAlta } from "../components/Phases";
import { SetupPrepareCard } from "../components/SetupPrepareCard";
import { Escenario, QUIETO, TituloCambiante } from "../components/Stage";
import { Esqueleto } from "./SetupSkeleton";
import { crearCorridaDelAlta, type SetupProps } from "./setup-run";
import { crearEstadoDelAlta } from "./setup-state";

export type { SetupProps } from "./setup-run";

/**
 * La preparación del runtime, por etapas y a la vista, y en la primera vez el
 * alta entera: preparar, conectar la IA en la misma pantalla y personalizar.
 * Lo que falte con la app abierta se repara detrás con un aviso.
 */

const RITMO_CONSEJOS = 5000;
const ACTION_PRIMARY =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-primary-dark";

// Conectar la IA y personalizar solo se cargan en el primer arranque: la carga inicial está en su techo.
const MapaDeConexiones = lazy(() => import("./ConnectAI").then((m) => ({ default: m.MapaDeConexiones })));
const PanelDeIA = lazy(() => import("./ConnectAI").then((m) => ({ default: m.PanelDeIA })));
const Comprobacion = lazy(() => import("./ConnectAI").then((m) => ({ default: m.Comprobacion })));
const Personalizar = lazy(() => import("./Personalize"));
const ConectarCuenta = lazy(() => import("./ConnectAccount"));

export default function Setup(props: SetupProps) {
  // En el navegador no hay instalador: cada máquina de la cuenta llega preparada y la app abre sin esperarla.
  if (!capabilities().localSetup) return props.children;
  const estado = crearEstadoDelAlta();
  const {
    mostrar, seguir, setSeguir, hayEspacio, fallo, setFallo, falloDelServicio, corriendo, reparando,
    falloDeReparar, consejo, setConsejo, sinSoporte, sinEspacio, paso, setPaso, entrando, setEntrando,
    workspace, setWorkspace, cuentaRespondida, setCuentaRespondida, conFoto,
  } = estado;
  const {
    empezar, terminado, fin, falloEsencial, fallas, conFallas, nombreAReparar, claveDelAviso, setDescartado,
    aviso, instalacion, reparar,
  } = crearCorridaDelAlta(props, estado);

  const [conexiones, setConexiones] = createSignal<Conexiones | null>(null);
  const dueño = getOwner();

  const consejos = (): [string, string][] => [
    [t("setup.tips.agents.title"), t("setup.tips.agents.body")],
    [t("setup.tips.workspaces.title"), t("setup.tips.workspaces.body")],
    [t("setup.tips.memory.title"), t("setup.tips.memory.body")],
  ];

  const temporizador = setInterval(() => {
    if (!QUIETO() && !seguir() && paso() === "preparar" && !terminado()) {
      setConsejo((c) => (c + 1) % consejos().length);
    }
  }, RITMO_CONSEJOS);
  onCleanup(() => clearInterval(temporizador));

  /**
   * Aquí se entra al workspace de la organización personal Free, de quien
   * cuelgan las cuentas de la IA, y se cargan los proveedores. Nunca nace uno
   * local (plan de cuentas F1.2).
   */
  let preparadas: Promise<void> | null = null;
  function prepararConexiones() {
    preparadas ??= (async () => {
      if (!workspace()) setWorkspace(await entrarAlWorkspaceFree(props.sealFirstFreeWorkspace));
      if (!workspace()) return;
      if (!conexiones()) {
        const [{ crearConexiones }] = await Promise.all([import("../queries/connect-store"), import("./ConnectAI")]);
        runWithOwner(dueño, () => setConexiones(crearConexiones()));
      }
      await conexiones()?.cargar();
    })().catch((e) => {
      preparadas = null;
      throw e;
    });
    return preparadas;
  }

  /** «Siguiente». */
  async function aConectar() {
    if (entrando()) return;
    setEntrando(true);
    setFallo(null);
    try {
      await prepararConexiones();
      if (workspace()) setPaso("ia");
      else setSeguir(true);
    } catch (e) {
      // Sin sesión no hay workspace: la única reacción es volver a la pantalla de inicio de sesión.
      if ((e as { detail?: unknown } | null)?.detail === "no_session") setCuentaRespondida(false);
      else setFallo(prosaDe(e));
    } finally {
      setEntrando(false);
    }
  }

  const alta = () => hayEspacio() === false;
  /** «Conecta tu cuenta de Danil» va antes que todo el alta, y solo una vez por computadora. */
  const pideCuenta = () => offerAccountWelcome(alta(), cuentaRespondida());

  createEffect(() => {
    if (paso() === "preparar" && fin() && alta() && !pideCuenta() && !falloEsencial() && !sinSoporte() && !conFallas() && !fallo() && !falloDelServicio()) {
      void aConectar();
    }
  });
  const ia = () => paso() === "ia";
  const conectadas = () => conexiones()?.conectadas() ?? [];
  const nombres = () => conectadas().map((f) => conexiones()?.nombre(f) ?? f.label);
  const listoLimpio = () => terminado() && !falloEsencial() && !conFallas() && !sinSoporte();
  const conProblema = () => !corriendo() && (falloEsencial() || sinSoporte() || conFallas());

  const titulo = () => {
    if (ia()) return t("onboarding.ai.title");
    if (listoLimpio()) return t("setup.done_title");
    return t("setup.title");
  };

  const izquierdaIA = () => (
    <>
      <TituloCambiante titulo={titulo()} />
      <Show when={fallo() ?? falloDelServicio()}>
        {(f) => (
          <div class="mt-6 w-full">
            <StatusNote status={statusFromFailure(asFailure(f()))} />
          </div>
        )}
      </Show>
      {/* En «Conecta tu IA» el mapa va al centro del alto libre y la comprobación queda abajo. */}
      <div class="flex min-h-0 flex-1 flex-col w-full">
        <Suspense>
          <div class="flex flex-1 flex-col justify-center">
            <Show when={conexiones()}>{(c) => <MapaDeConexiones c={c()} />}</Show>
          </div>
          <div class="mt-4 border-t border-border pt-4">
            <Comprobacion
              filas={[
                { hecho: true, texto: t("onboarding.check.environment") },
                {
                  hecho: conectadas().length > 0,
                  texto: conectadas().length
                    ? t("onboarding.check.ai_connected", {
                        count: conectadas().length,
                        names: nombres().join(", "),
                      })
                    : t("onboarding.check.ai_pending"),
                },
                { hecho: false, texto: t("onboarding.check.personalize") },
              ]}
            />
          </div>
        </Suspense>
      </div>
    </>
  );

  const derechaIA = () => (
    <div class="relative min-h-0 flex-1">
      <div class="absolute inset-0 flex flex-col gap-2.5">
        <Suspense>
          <Show when={conexiones()}>{(c) => <PanelDeIA c={c()} />}</Show>
        </Suspense>
      </div>
    </div>
  );

  const pieIA = () => (
    <footer class="flex flex-wrap items-center gap-2.5 border-t border-border px-5 py-3.5">
      <span class="flex-1" />
      <Button size="sm" class={ACTION_PRIMARY} disabled={conectadas().length === 0} onClick={() => setPaso("personalizar")}>
        {t("onboarding.continue")}
      </Button>
    </footer>
  );

  return (
    <Switch
      fallback={
        <>
          {props.children}
          <Show when={aviso()}>
            <ToastPortal>
              <Toast
                tone={falloEsencial() ? "error" : "status"}
                data-setup-repair=""
                onDismiss={() => setDescartado(claveDelAviso())}
              >
                <p class="m-0 break-words text-xs text-neutral-950">
                  {falloEsencial()
                    ? t("setup.repair.failed", { name: nombreAReparar() })
                    : t("setup.repair.running", { name: nombreAReparar() })}
                </p>
              </Toast>
            </ToastPortal>
          </Show>
        </>
      }
    >
      <Match when={mostrar() === null}>
        <Esqueleto preparando={!conFoto} ControlesDeVentana={props.ControlesDeVentana} />
      </Match>
      <Match when={mostrar() && !seguir()}>
        <main class="flex h-full flex-col overflow-hidden bg-bg">
          <CabeceraDelAlta fase={alta() ? (paso() === "personalizar" ? 1 : 0) : undefined} ControlesDeVentana={props.ControlesDeVentana} />
          <Show
            when={!pideCuenta()}
            fallback={
              <Suspense fallback={<div class="flex min-h-0 flex-1 items-center justify-center bg-bg" />}>
                <ConectarCuenta
                  onListo={() => {
                    setFallo(null);
                    setCuentaRespondida(true);
                  }}
                />
              </Suspense>
            }
          >
            <Switch
              fallback={
                <SetupPrepareCard
                  titulo={titulo()}
                  instalacion={instalacion()}
                  terminado={terminado()}
                  listoLimpio={listoLimpio()}
                  conProblema={conProblema()}
                  corriendo={corriendo()}
                  falloEsencial={falloEsencial()}
                  sinSoporte={sinSoporte()}
                  conFallas={conFallas()}
                  fallas={fallas()}
                  reparando={reparando()}
                  falloDeReparar={falloDeReparar()}
                  falloVisible={fallo() ?? falloDelServicio()}
                  sinEspacio={sinEspacio()}
                  falloDelServicio={falloDelServicio()}
                  fallo={fallo()}
                  alta={alta()}
                  entrando={entrando()}
                  puedeVolverAIa={Boolean(terminado() && alta() && workspace() && conectadas().length > 0)}
                  consejos={consejos()}
                  consejo={consejo()}
                  onSelectConsejo={setConsejo}
                  onRetry={() => void empezar()}
                  onReparar={() => void reparar()}
                  onReiniciar={() => void props.restartApp()}
                  onBackToAi={() => setPaso("ia")}
                  onContinue={() => (alta() ? void aConectar() : setSeguir(true))}
                />
              }
            >
              <Match when={ia()}>
                <Escenario izquierda={izquierdaIA()} derecha={derechaIA()} />
                {pieIA()}
              </Match>
              <Match when={paso() === "personalizar"}>
                <Suspense fallback={<div class="flex min-h-0 flex-1 items-center justify-center bg-bg" />}>
                  <Personalizar
                    workspace={workspace()}
                    ia={nombres()}
                    onAtras={() => setPaso("ia")}
                    onListo={() => setSeguir(true)}
                  />
                </Suspense>
              </Match>
            </Switch>
          </Show>
        </main>
      </Match>
    </Switch>
  );
}
