import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import { routerAvailable } from "../../../../ui/src/lib/tasks/index.ts";
import { createSignal, lazy, onCleanup, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { listModels, setProviderConsent, workspacesStartup } from "../queries/engine-consent";
import { acceptedFreeModelPolicy, freeModelPolicyAvailable, freeModelScope, sameFreeModelPolicy, type FreeModelConsent, type FreeModelPolicy, type FreeModelStartup } from "../../../../session/src/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../../../session/src/free-model-policy-load.ts";
import type { Consentimiento } from "../../../../ui/src/lib/freeRouterConsent.ts";
import { prosaDe } from "../../../../ui/src/Failure";
import { activatePlatform, isPlatformPolicy, needsPlatform, syncPlatformFreeRouter, withdrawPlatform } from "../queries/free-router-session.ts";
import type { MaquinasDeAjustes } from "../model/machines-port";
import { isCalmMachineFailure, isCalmMachinePhase } from "../model/settings-machine-state";
import { ensureMachineReady, onMachineReady, useSettingsMachinePhase } from "../queries/machine-ready";

const cargarDialogo = () => import("./FreeRouterConsentDialog");
const DialogoDeConsentimiento = lazy(cargarDialogo);
const INTENTOS = 3;
const ESPERA_MS = 1000;

/** Extrae el código cerrado de un rechazo del cliente de plataforma. */
export function platformRefusalCode(error: unknown): string | null {
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return null;
}

/** Traduce un rechazo cerrado de la plataforma sin convertir fallos transitorios o de permiso en «motor sin Router». */
export function platformErrorMessage(error: unknown): string {
  switch (platformRefusalCode(error)) {
    case "policy_changed":
    case "revision_conflict":
    case "engine_workspace_mismatch":
      return t("settings.accounts.free.policy_changed");
    case "rate_limited":
      return t("danil.error.rate_limited");
    case "temporarily_unavailable":
    case "unavailable":
    case "binding_proof_invalid":
    case "binding_required":
    case "assignment_conflict":
      return t("danil.error.unavailable");
    case "no_session":
    case "not_connected":
      return t("danil.error.not_connected");
    case "no_access":
      return t("danil.error.workspace_not_found");
    case "not_offered":
      return t("danil.error.unsupported");
    case "consent_required":
    case "consent_revoked":
      return t("settings.accounts.free.error_save");
    default:
      return t("settings.accounts.free.unavailable");
  }
}

/** El motor con consentimiento central publica `acceptance_ref` tras un refresco en segundo plano. */
async function politicaConReintento(): Promise<FreeModelPolicy | null> {
  for (let intento = 1; ; intento++) {
    const policy = await loadFreeModelPolicy();
    if (policy || intento >= INTENTOS) return policy;
    await new Promise((resolve) => setTimeout(resolve, ESPERA_MS));
  }
}

export type { Consentimiento };

/** El consentimiento de Router IA gratis: lo comparten Configuración y el selector de modelos. */
export function createFreeRouterConsent(opts: { agente: () => string; despues?: () => Promise<void> | void; maquinas?: () => MaquinasDeAjustes | undefined }) {
  let catalogGeneration = 0;
  onCleanup(() => { catalogGeneration++; });
  const machinePhase = useSettingsMachinePhase(() => opts.maquinas?.());
  const [routeAvailable, setRouteAvailable] = createSignal<boolean | null>(null);
  const [aceptado, setAceptado] = createSignal(false);
  const [platformOffered, setPlatformOffered] = createSignal(true);
  const [guardando, setGuardando] = createSignal(false);
  const [fallo, setFallo] = createSignal<string | null>(null);
  const [texto, setTexto] = createSignal<Consentimiento | null>(null);
  const [cargado, setCargado] = createSignal(false);
  const [machineBlocked, setMachineBlocked] = createSignal(false);
  const [preguntando, setPreguntando] = createSignal(false);
  const [leyendo, setLeyendo] = createSignal(false);

  const disponible = () => {
    const policy = texto()?.policy;
    return !!policy && (policy.enabled || (isPlatformPolicy(policy) && platformOffered()));
  };

  async function refreshRoute(policy: FreeModelPolicy) {
    const generation = ++catalogGeneration;
    const catalog = await listModels<{ models: { id: string; gratis?: boolean }[] }>({ provider: opts.agente() }, freeModelScope(policy)).catch(() => null);
    if (generation === catalogGeneration) setRouteAvailable(catalog ? routerAvailable(catalog.models) : false);
  }

  async function cargar() {
    const generation = catalogGeneration;
    const phase = machinePhase();
    if (isCalmMachinePhase(phase) && !texto()) {
      setMachineBlocked(true);
      setCargado(true);
      return;
    }
    if (!texto()) setCargado(false);
    try {
      // El estado no necesita la referencia: el diálogo la espera al abrirse.
      const policy = await loadFreeModelPolicy(undefined, true);
      if (generation !== catalogGeneration) return;
      setMachineBlocked(false);
      setTexto(policy ? { lineas: policy.lines, version: policy.version, policy } : null);
      setPlatformOffered(true);
      setAceptado(!!policy?.accepted);
      setCargado(true);
      if (policy && isPlatformPolicy(policy)) {
        const wasAccepted = policy.accepted;
        const synced = await syncPlatformFreeRouter(policy);
        if (generation !== catalogGeneration) return;
        if (synced === "accepted") {
          setPlatformOffered(true);
          setAceptado(true);
          await refreshRoute(policy);
          if (!wasAccepted) window.dispatchEvent(new CustomEvent("harness:consentimiento"));
          return;
        }
        if (synced === "not_offered") {
          setPlatformOffered(false);
        } else if (synced === "unconsented") {
          setPlatformOffered(true);
          setAceptado(false);
        }
      }
      if (policy) void refreshRoute(policy);
    } catch (e) {
      if (generation !== catalogGeneration) return;
      // Una máquina apagada o encendiéndose no significa «motor sin Router»: espera a que encienda.
      if (isCalmMachineFailure(e, machinePhase())) {
        setMachineBlocked(true);
      } else {
        setMachineBlocked(false);
      }
      setCargado(true);
    }
  }

  onMachineReady(() => opts.maquinas?.(), () => {
    // Reiniciar `cargado` antes de quitar `machineBlocked` evita flashear
    // «Router IA gratis no está disponible con este motor.» mientras carga la política.
    if (!texto()) setCargado(false);
    setMachineBlocked(false);
    void cargar();
  });

  // El diálogo abre al instante y muestra dentro su carga y su error.
  async function preguntar() {
    setFallo(null);
    setLeyendo(true);
    setPreguntando(true);
    try {
      await ensureMachineReady(opts.maquinas?.());
      await cargarDialogo();
      // En un workspace de plataforma no hay oferta local: el texto se lee sin referencia y decide `workspaces`.
      const shown = texto()?.policy;
      const policy = shown && isPlatformPolicy(shown) ? shown : await politicaConReintento();
      if (!freeModelPolicyAvailable(policy) || (policy && isPlatformPolicy(policy) && !platformOffered())) {
        throw new Error(platformOffered() ? t("settings.accounts.free.unavailable") : t("danil.error.unsupported"));
      }
      setMachineBlocked(false);
      setTexto({ lineas: policy!.lines, version: policy!.version, policy: policy! });
    } catch (e) {
      // Sin texto vigente el diálogo no ofrece aceptar; el error queda dentro.
      setTexto(null);
      setFallo(prosaDe(e));
    } finally {
      setLeyendo(false);
    }
  }

  async function cambiar(valor: boolean) {
    catalogGeneration++;
    setGuardando(true);
    try {
      await ensureMachineReady(opts.maquinas?.());
      const policy = texto()?.policy;
      if (!policy) throw new Error(t("settings.accounts.free.unavailable"));
      const startup = await workspacesStartup<FreeModelStartup>();
      if (startup.active !== policy.workspace_id) throw new Error(t("settings.accounts.free.policy_changed"));
      if (isPlatformPolicy(policy)) {
        await platform(valor, policy);
        return;
      }
      // La referencia sale siempre de la relectura estricta, nunca de la política mostrada.
      const fresh = valor ? await loadFreeModelPolicy(policy) : null;
      if (valor && (!fresh?.acceptance_ref || !sameFreeModelPolicy(policy, fresh))) {
        throw new Error(t("settings.accounts.free.policy_changed"));
      }
      const w = await setProviderConsent<{ free_model_consent?: FreeModelConsent }>(
        { provider: valor ? fresh!.acceptance_ref : opts.agente(), accepted: valor },
        freeModelScope(policy),
      ).catch((e: unknown) => (needsPlatform(e) ? null : Promise.reject(e)));
      // El motor dice que el workspace no es personal: decide la plataforma y el motor no selló nada.
      if (w === null) {
        await platform(valor, policy);
        return;
      }
      const accepted = acceptedFreeModelPolicy(policy, w.free_model_consent);
      setAceptado(accepted);
      if (valor && !accepted) throw new Error(t("settings.accounts.free.policy_changed"));
      await refreshRoute(policy);
      setPreguntando(false);
      setFallo(null);
      if (valor) await opts.despues?.();
      // La caja de chat no ofrece modelos de un agente sin autorizar: tiene que enterarse ahora.
      window.dispatchEvent(new CustomEvent("harness:consentimiento"));
    } catch (e) {
      setFallo(prosaDe(e));
      // Con la política cambiada se relee y se pide confirmar de nuevo sobre el texto vigente.
      if (valor && preguntando()) {
        const shown = texto()?.policy;
        const policy = shown && isPlatformPolicy(shown)
          ? await loadFreeModelPolicy(undefined, true).catch(() => null)
          : await politicaConReintento().catch(() => null);
        if (freeModelPolicyAvailable(policy)) setTexto({ lineas: policy!.lines, version: policy!.version, policy: policy! });
      }
    } finally {
      setGuardando(false);
    }
  }

  /** El sí o la retirada en `workspaces`; si falla, el Router queda como estaba y sin pase nuevo. */
  async function platform(valor: boolean, policy: FreeModelPolicy) {
    try {
      if (valor) await activatePlatform(policy);
      else await withdrawPlatform(policy);
    } catch (e) {
      if (platformRefusalCode(e) === "not_offered") setPlatformOffered(false);
      throw new Error(platformErrorMessage(e));
    }
    setPlatformOffered(true);
    setAceptado(valor);
    await refreshRoute(policy);
    setPreguntando(false);
    setFallo(null);
    if (valor) await opts.despues?.();
    window.dispatchEvent(new CustomEvent("harness:consentimiento"));
  }

  // Cancelar cierra y no activa nada, por las tres vías; el sí solo existe si se pulsa Activar.
  const dialogo = () => (
    <Show when={preguntando()}>
      <DialogoDeConsentimiento
        texto={leyendo() ? null : texto()}
        cargando={leyendo()}
        guardando={guardando()}
        error={fallo()}
        onAceptar={() => void cambiar(true)}
        onCancelar={() => setPreguntando(false)}
      />
    </Show>
  );

  return { routeAvailable, aceptado, platformOffered, disponible, guardando, fallo, texto, cargado, machineBlocked, preguntando, cargar, preguntar, cambiar, dialogo };
}
