import { RADIUS, TEXT } from "@danil/design";
import { SendButton, WEB_TAP_GUARD } from "./SendButton";
import {
  ATTACHMENT_DOCUMENTS_FEATURE,
  type Frase,
  isImageMime,
  mimeOfAttachment,
  type MentionList,
  type PermissionModeOption,
  type ProviderInfo,
  type ProviderModels,
  type SlashMenu,
} from "@danil/protocol";
import { replaceSlash, slashAt } from "@danil/chat";
import { canonicalAgentId, creditsBalanceState, DANIL_CREDITS_MODEL, danilServiceOf, FREE_ROUTER_MODEL_PREFIX, isDanilCreditsModel, isDanilCreditsSurface, isDanilFreeRouterModel, isFreeRouterAgent, menuSurfaces, modelName, modelPresentation, previewLabel, supportsLiveTurnSettings, supportsSteer, type CreditsBalanceState, type RouterOfferState, type Surface, surfaceHas, surfaceOf } from "@danil/tasks";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type MutableRefObject, type ReactNode } from "react";
import { ActivityIndicator, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputKeyPressEvent, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ATTACHMENT_MIMES,
  type Draft,
  type FreeModels,
  freeModelsOf,
  IMAGE_MIMES,
  MAX_ATTACHMENT_BYTES,
  mentionsOf,
  modelsOf,
  newClientMessageId,
  subscribeFreeCatalog,
  permissionModesOf,
  slashMenuOf,
  surfacesOf,
  uploadAttachment,
  usableProviders,
} from "../lib/engine";
import type { Host } from "../lib/hosts";
import { useAccountMaybe } from "../lib/account";
import { useMachinesMaybe } from "../lib/machines";
import type { EdgeWorkspace } from "../lib/edge";
import { supportsLargeUpload, base64OfBlob, type BrowserFile, LargeUploadError, routeOf, uploadLargeAttachment } from "../lib/largeAttachments";
import { commitModeSelection, creditsSurfaceOf, effectiveMode, enterAction, hasSomethingToSend, resolveProvider, resolveSurfaceModel } from "../lib/composer";
import { useCreditsAccess } from "../lib/useCreditsAccess";
import { CreditsNotice } from "./CreditsNotice";
import { readComposerCatalog } from "../lib/composer-cache";
import { busyWait, nextQueued, promote, type Queued, queueMemory } from "../lib/steer";
import { EngineQueueList, type EngineQueueProps, QueueAction, QueuedRow } from "./QueuedRow";
import { hasKey, lang, phrase, t, w } from "../lib/i18n";
import { modelLabel, surfacePresentation, selectedModelMark } from "../lib/model-presentation";
import { freeRouterState } from "../lib/free-router";
import { useAwaitsPass } from "../lib/useFreeRouter";
import { BrandMark } from "./BrandMark";
import { FreeConsentSheet, type FreeRouterRow } from "./FreeModels";
import { Icon } from "./Icon";
import { ImageLightbox } from "./ImageLightbox";
import { matches, NoMatch } from "./Search";
import { Sheet, SheetOption, SheetSection } from "./Sheet";
import { RADIUS_FULL, SHADOW_COLOR, TEXT_INPUT, useTheme } from "./theme";

/** Lo que el cuadro manda: un mensaje con sus ajustes, o un comando de terminal (`!`). */
export type Submission = (Draft & { shell: false }) | { shell: true; command: string; provider: string; model: string | null; effort: string | null; permissionMode: string | null };

type Attachment = { key: string; name: string; path: string | null; error: string | null; preview?: string; progress?: { phase: "subiendo" | "llevando"; pct: number } };
/** Lo que el cuadro tiene elegido ahora: «Reintentar» reenvía con el modelo del chip. */
export type ComposerChoice = { provider: string; model: string | null; effort: string | null; permissionMode: string | null };
type Choice = ComposerChoice;

const MENTION = /(?:^|\s)@("?)([^\s"]*)$/;
const EFFORT_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
// Los modos de cada máquina y proveedor que ya se vieron: con la máquina apagada, el cuadro sigue sabiendo cuáles sostiene.
const knownModes = new Map<string, PermissionModeOption[]>();

/** Por qué no se puede usar: la frase del motor si el catálogo la conoce; si no, la de los gratuitos o su marca. */
function whyNot(s: Surface<Frase>) {
  const said = s.porque ? phrase(s.porque) : "";
  const known = said && !(typeof s.porque === "object" && s.porque && said === s.porque.clave);
  if (known) return said;
  return s.catalogo === "gratuitos" ? w("surfaces.free_off") : s.marca;
}

type Service = { ready: boolean; selected: boolean; onUse: () => void };

/**
 * La entrada Danil del selector, como el panel de la ventana (`DanilServices.tsx`):
 * Danil Credits con su saldo y, debajo, el Router IA gratis. Ninguno nombra su modelo.
 */
function DanilServices({ balance, credits, router }: {
  balance: CreditsBalanceState;
  credits: Service;
  router: Service & { state: RouterOfferState; onActivate: () => void };
}) {
  const theme = useTheme();
  const amount = balance.kind === "amount" ? t("services.amount", { count: balance.count }) : t(balance.kind === "loading" ? "services.loading" : "services.unavailable");
  const routerStatus = router.state === "loading" ? t("services.loading") : router.state === "update_engine" ? w("chat.model.router_update_engine") : w("chat.model.router_route_unavailable");
  return (
    <>
      <SheetSection>{t("services.label")}</SheetSection>
      <View testID="service-credits" accessibilityLabel={t("services.credits")} style={styles.service}>
        <View style={styles.serviceHead}>
          <BrandMark id="danil" size={17} color={theme.text} />
          <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "600", flex: 1 }}>{t("services.credits")}</Text>
          <Text accessibilityRole="text" style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("services.balance")}</Text>
          <Text testID="credits-balance" style={{ color: theme.text, fontSize: TEXT.ui, fontVariant: ["tabular-nums"] }}>{amount}</Text>
        </View>
        <ServiceButton testID="credits-use" service={credits} unavailable={t("services.unavailable")} />
      </View>
      <View testID="service-router" accessibilityLabel={t("composer.free_models")} style={styles.service}>
        <View style={styles.serviceHead}>
          <BrandMark id="danil" size={17} color={theme.text} />
          <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "600", flex: 1 }}>{t("composer.free_models")}</Text>
          {router.state === "ready" ? <View accessible accessibilityRole="image" accessibilityLabel={t("services.active")}><Icon name="check" size={14} color={theme.textMuted} /></View> : null}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("services.router_description")}</Text>
        {router.state === "activate" ? (
          <Pressable testID="router-activate" accessibilityRole="button" onPress={router.onActivate} style={[styles.serviceButton, { backgroundColor: theme.primary, borderColor: theme.primary }]}>
            <Text style={{ color: theme.onPrimary, fontSize: TEXT.ui, fontWeight: "600" }}>{w("chat.model.router_activate")}</Text>
          </Pressable>
        ) : router.state === "ready" ? (
          <ServiceButton testID="router-use" service={router} unavailable={w("chat.model.router_route_unavailable")} />
        ) : (
          <View testID={`router-${router.state}`} accessibilityRole="text" style={[styles.serviceButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{routerStatus}</Text>
          </View>
        )}
      </View>
    </>
  );
}

function ServiceButton({ service, unavailable, testID }: { service: Service; unavailable: string; testID: string }) {
  const theme = useTheme();
  const off = !service.ready || service.selected;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, selected: service.selected }}
      accessibilityHint={service.ready ? undefined : unavailable}
      disabled={off}
      onPress={service.onUse}
      style={[styles.serviceButton, { borderColor: theme.border, opacity: service.ready || service.selected ? 1 : 0.5 }]}
    >
      {service.selected ? <Icon name="check" size={14} color={theme.text} /> : null}
      <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "600" }}>
        {service.selected ? t("services.in_use") : service.ready ? t("services.use") : unavailable}
      </Text>
    </Pressable>
  );
}

function effortLabel(effort: string | null) {
  if (!effort) return w("chat.effort.agent_decides");
  return (EFFORT_LEVELS as readonly string[]).includes(effort) ? w(`chat.effort.level.${effort as (typeof EFFORT_LEVELS)[number]}`) : effort;
}

/**
 * El cuadro de escribir del escritorio (`Chat.tsx`), adaptado al teléfono:
 * una sola fila con adjuntar, el texto (crece hasta seis líneas), el logotipo
 * del proveedor y el botón de enviar, que con un turno corriendo es detener. El
 * logotipo abre la hoja de proveedor, modelo, razonamiento y permisos. `/` abre los comandos y las
 * skills del agente; `@`, los archivos y carpetas; `!` lo vuelve terminal
 * («Ejecutar»). Escribir mientras trabaja deja el mensaje en cola, con
 * «Mandar ahora». Los selectores son hojas desde abajo. La tecla de retorno
 * manda; en la web, Shift+Enter hace salto de línea, como en el escritorio.
 * @layer organism — Cuadro de escribir de una tarea con adjuntar, texto, modelo y enviar.
 */
export function Composer({
  host,
  workspace,
  folder,
  session,
  providers,
  provider: initialProvider,
  model: initialModel,
  permissionMode = null,
  savedPermissionMode = null,
  canHandoff = false,
  handoffBlocked = null,
  pendingProvider = null,
  onPendingProvider,
  running = false,
  disabled = false,
  placeholder,
  header,
  onSubmit,
  onInject,
  onStop,
  onModeChange,
  queueKey = null,
  engineQueue,
  steerRefused = false,
  onStopAndSend,
  choice,
  onModelChoice,
  onAccounts,
  bottomInset = true,
  testID = "composer",
}: {
  host: Host | undefined;
  /** El id del workspace en esa máquina. */
  workspace: string | null;
  /** La carpeta (`project`) en esa máquina; `""` es sin carpeta, `null` aún sin elegir. */
  folder: string | null;
  session: string | null;
  providers: ProviderInfo[];
  provider: string | null;
  model: string | null;
  /** El modo de permisos del workspace para las tareas nuevas. Si el proveedor no lo sostiene, el suyo por omisión. */
  permissionMode?: string | null;
  /** El modo que guarda la tarea abierta: manda sobre el del workspace, como al reanudar en la ventana. */
  savedPermissionMode?: string | null;
  /** La tarea abierta puede cambiar de CLI (`provider_handoff_v1`), con confirmación. */
  canHandoff?: boolean;
  /** Por qué no puede: la clave del catálogo que dice la hoja de modelo. */
  handoffBlocked?: string | null;
  /** El CLI que se aplicará al enviar, si la persona ya lo confirmó. */
  pendingProvider?: string | null;
  onPendingProvider?: (provider: string | null) => void;
  running?: boolean;
  disabled?: boolean;
  placeholder: string;
  /** Los selectores de una tarea nueva: máquina, carpeta, rama, agente. */
  header?: ReactNode;
  /** `busy`: la tarea no lo aceptó todavía; sigue en la cola y sale después. */
  onSubmit: (submission: Submission) => Promise<boolean | "busy" | "held">;
  onInject?: (text: string, attachments: string[], id: string) => Promise<boolean>;
  onStop?: () => void;
  /** Elegir modo en una tarea abierta: persiste en el motor y actualiza el turno vivo si corre. */
  onModeChange?: (mode: string) => void | Promise<unknown>;
  /** La cola de esta tarea en memoria (`queueMemory`): salir de la pantalla y volver la encuentra igual. */
  queueKey?: string | null;
  /** Lo que guarda el motor de la tarea: en pausa, en cola o sin saber si salió. */
  engineQueue?: EngineQueueProps;
  /** El agente de la tarea ya negó «Mandar ahora» en esta máquina: no se ofrece otra vez. */
  steerRefused?: boolean;
  /** «Detener y enviar»: detiene el turno; el mensaje elegido sale primero al cerrar. */
  onStopAndSend?: () => void;
  /** Recibe lo elegido en el chip con cada cambio. */
  choice?: MutableRefObject<Choice | null>;
  /**
   * La persona eligió modelo, o el esfuerzo de un modelo que ya eligió, en la
   * hoja. Nunca el que el cuadro pone solo (otra superficie, otro CLI): ese no
   * se guarda en la tarea (`session_model_v1`).
   */
  onModelChoice?: (choice: { provider: string; model: string; effort: string | null }) => void;
  /** Abre Proveedores de IA, donde se activan los modelos gratuitos. */
  onAccounts?: () => void;
  /** Bajo una barra de pestañas, la barra ya deja el hueco del sistema. */
  bottomInset?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  // La selección solo se impone al insertar una mención: controlada siempre, en Android el cursor salta.
  const [forced, setForced] = useState<{ start: number; end: number } | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [provider, setProvider] = useState<string | null>(initialProvider);
  const [model, setModel] = useState<string | null>(initialModel);
  const [effort, setEffort] = useState<string | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const [models, setModels] = useState<ProviderModels | null>(null);
  const [modes, setModes] = useState<PermissionModeOption[]>([]);
  const [slash, setSlash] = useState<SlashMenu | null>(null);
  const [mentions, setMentions] = useState<MentionList | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // Archivos grandes (`attachment_url_v1`): su subida se corta con la «×» de su ficha.
  const largeUploads = useRef(new Map<string, AbortController>());
  const uploadSend = useAccountMaybe()?.plane.uploadSend;
  const registry = useMachinesMaybe()?.registry ?? null;
  const accountWorkspace = workspace ? ((registry?.find((row) => row.id === workspace) as EdgeWorkspace | undefined)?.account_id ?? null) : null;
  const [previewImage, setPreviewImage] = useState<{ uri: string; alt: string } | null>(null);
  const [queue, setQueue] = useState<readonly Queued[]>(() => queueMemory.get(queueKey));
  // La cola vive en memoria por tarea: el cuadro se desmonta al salir y la vuelve a tomar al entrar.
  useEffect(() => queueMemory.set(queueKey, queue), [queueKey, queue]);
  useEffect(() => queueMemory.watch(queueKey, setQueue), [queueKey]);
  // La tarea seguía ocupada: la cola lo intenta otra vez sola.
  const [again, setAgain] = useState(0);
  const refusals = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);
  const [surfaces, setSurfaces] = useState<Surface<Frase>[]>([]);
  const [surface, setSurface] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"model" | "attach" | "handover" | null>(null);
  const [routerRows, setRouterRows] = useState<FreeModels[] | null>(null);
  const [routerAsking, setRouterAsking] = useState<FreeRouterRow | null>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // El CLI elegido que espera la confirmación del traspaso (y su modelo si viene de un servicio de Danil).
  const [candidate, setCandidate] = useState<string | null>(null);
  const [candidateModel, setCandidateModel] = useState<string | null>(null);
  // El último modelo que la persona tocó en la hoja: un esfuerzo solo se guarda con ese.
  const picked = useRef<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const draining = useRef(false);
  const claimedQueue = useRef(new Set<string>());
  const [injecting, setInjecting] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const ids = new Set(queue.map((item) => item.id));
    for (const id of claimedQueue.current) if (!ids.has(id)) claimedQueue.current.delete(id);
  }, [queue]);
  // Dos retornos seguidos llegan antes de que el cuadro se vacíe: el segundo no manda ni encola el mismo texto.
  const sending = useRef(false);
  const taken = useRef<string | null>(null);
  useEffect(() => {
    if (text !== taken.current) taken.current = null;
  }, [text]);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboard(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Lo que llega de afuera (otra tarea, otra máquina, los valores por omisión) manda hasta que la persona elige.
  // Un traspaso confirmado antes de leer la tarea (la máquina dormía) sigue elegido cuando la lectura llega; si otro
  // cliente cambió el CLI, ya no vale.
  const origin = useRef(initialProvider);
  const keepsPending = () => Boolean(pendingProvider) && (origin.current === null || origin.current === initialProvider);
  useEffect(() => { if (!keepsPending()) setModel(initialModel); }, [initialModel]);
  useEffect(() => {
    if (!keepsPending()) setProvider(initialProvider);
    origin.current = initialProvider;
  }, [initialProvider]);
  // Si el motor publica o recarga el modo efectivo de la tarea, suelta cualquier elección local desfasada.
  useEffect(() => setMode(null), [savedPermissionMode]);

  const [catalogRevision, setCatalogRevision] = useState(0);
  const cachedCatalog = useMemo(
    () => (host && workspace && host.power() !== "on" ? readComposerCatalog(host.id, workspace, host.context) : null),
    [host?.id, host?.context, workspace, host?.power(), catalogRevision],
  );
  const effectiveProviders = providers.length > 0 ? providers : (cachedCatalog?.providers ?? []);
  const usable = usableProviders(effectiveProviders);
  const current = resolveProvider(provider, effectiveProviders, surfaces);
  const noSteer = steerRefused || !supportsSteer(initialProvider ?? current, surfaces);
  // Cambiar de CLI es de una tarea abierta; en una nueva se elige sin confirmar.
  const locked = Boolean(session) && !canHandoff;
  const providerLabel = (id: string | null) => (id ? effectiveProviders.find((p) => p.id === id)?.label ?? id : "");
  const pendingLabel = pendingProvider
    ? (isDanilCreditsModel(model) ? t("services.credits") : providerLabel(pendingProvider))
    : null;
  const candidateLabel = candidate
    ? (isDanilCreditsModel(candidateModel) ? t("services.credits") : providerLabel(candidate))
    : null;
  const candidateMark = selectedModelMark(candidate, candidateModel);

  // Abrir no enciende: el estado del Router solo se pregunta a una máquina encendida.
  useEffect(() => {
    setRouterRows(null);
    if (sheet !== "model" || !host || !workspace || host.power() !== "on") return;
    let alive = true;
    // El motor con consentimiento central publica la política completa tras un refresco: tres lecturas, un segundo entre cada una.
    void (async () => {
      for (let attempt = 1; alive; attempt++) {
        const rows = await freeModelsOf(host, workspace).catch(() => [] as FreeModels[]);
        if (rows.length || attempt >= 3) return alive && setRouterRows(rows);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => { alive = false; };
  }, [sheet, host, workspace, catalogRevision]);
  useEffect(() => subscribeFreeCatalog((machine, changedWorkspace) => {
    if (machine === host?.id && changedWorkspace === workspace) setCatalogRevision((revision) => revision + 1);
  }), [host?.id, workspace]);
  // Modelos y permisos del proveedor elegido; la barra de `/` se pide al usarla.
  useEffect(() => {
    const key = `${host?.id}/${current}`;
    const savedModels =
      host && workspace && current && host.power() !== "on"
        ? (readComposerCatalog(host.id, workspace, host.context)?.models?.[current] ?? null)
        : null;
    setModels(savedModels);
    setModes(knownModes.get(key) ?? []);
    setSlash(null);
    if (!host || !workspace || !current || host.power() !== "on") return;
    let alive = true;
    void modelsOf(host, workspace, current).then((m) => alive && setModels(m));
    void permissionModesOf(host, workspace, current).then((m) => {
      if (m.length) knownModes.set(key, m);
      if (alive) setModes(m.length ? m : (knownModes.get(key) ?? []));
    });
    return () => {
      alive = false;
    };
  }, [host, workspace, current, host?.power(), catalogRevision]);
  useEffect(() => setMentions(null), [host, workspace, folder]);
  // Las superficies mantienen sus ids aunque compartan el ejecutor; con la VM apagada se hidratan de caché.
  useEffect(() => {
    if (!host || !workspace) {
      setSurfaces([]);
      return;
    }
    if (host.power() !== "on") {
      setSurfaces(readComposerCatalog(host.id, workspace, host.context)?.surfaces ?? []);
      return;
    }
    let alive = true;
    void surfacesOf(host, workspace).then((list) => alive && setSurfaces(list));
    return () => {
      alive = false;
    };
  }, [host, workspace, host?.power(), catalogRevision]);
  // La superficie sigue al agente y al modelo, y no al revés (`surfaceOf`, la regla de la ventana).
  useEffect(() => {
    if (!current) return;
    const next = surfaceOf(surfaces, current, model ?? "", models?.models ?? [], surface);
    if (next !== surface) setSurface(next);
  }, [surfaces, current, model, models, surface]);

  const shell = text.startsWith("!");
  // La gramática es la del escritorio: en medio del texto, solo skills.
  const slashToken = !shell ? slashAt(text, selection.end) : null;
  const slashQuery = slashToken?.name;
  const beforeCursor = text.slice(0, selection.end);
  const mentionMatch = !shell && slashQuery === undefined ? MENTION.exec(beforeCursor) : null;
  const mentionQuery = mentionMatch?.[2];

  useEffect(() => {
    if (slashQuery === undefined || slash || !host || !workspace || !current) return;
    void slashMenuOf(host, workspace, current).then(setSlash);
  }, [slashQuery !== undefined, host, workspace, current]);
  useEffect(() => {
    if (mentionQuery === undefined || mentions || !host || !workspace || folder === null) return;
    void mentionsOf(host, workspace, folder, session).then(setMentions);
  }, [mentionQuery !== undefined, host, workspace, folder, session]);

  // Termina el turno: sale el primero de la cola, como la ventana.
  useEffect(() => {
    const next = nextQueued(queue);
    if (running || !next || draining.current || claimedQueue.current.has(next.id)) return;
    let heldBack = false;
    draining.current = true;
    claimedQueue.current.add(next.id);
    void submit(next.text, next.attachments, next.id).then((sent) => {
      if (sent === true) {
        refusals.current = 0;
        setQueue((old) => old.filter((item) => item.id !== next.id));
        return;
      }
      claimedQueue.current.delete(next.id);
      heldBack = sent === "held";
      if (sent !== "busy") return;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => setAgain((n) => n + 1), busyWait(refusals.current++));
    }).finally(() => {
      draining.current = false;
      if (heldBack) setAgain((n) => n + 1);
    });
  }, [running, queue, injecting, again]);

  // Solo parte el catálogo un agente con más de una superficie; los demás enseñan todo.
  const ownSurfaces = surfaces.filter((s) => s.provider === current);
  const resolvedSurfaceId = current
    ? surfaceOf(surfaces, current, model ?? "", models?.models ?? [], surface)
    : surface;
  const activeSurface = ownSurfaces.length > 1 ? ownSurfaces.find((s) => s.id === resolvedSurfaceId) : undefined;
  const menu = menuSurfaces(surfaces, resolvedSurfaceId);
  const surfaceModels = models?.models.filter((m) => surfaceHas(activeSurface, m)) ?? [];
  const selectedSurface = ownSurfaces.find((s) => s.id === resolvedSurfaceId) ?? (ownSurfaces.length === 1 ? ownSurfaces[0] : undefined);
  const sentModel = resolveSurfaceModel(selectedSurface, model, models?.models ?? []);
  const chosen = models?.models.find((m) => m.id === sentModel) ?? null;
  const selectedMark = selectedModelMark(current, sentModel, selectedSurface);
  const selectedProviderLabel = isDanilCreditsModel(sentModel) ? t("services.credits") : (selectedSurface ? surfacePresentation(selectedSurface, { free: t("composer.free_models"), credits: t("services.credits") }).label : providerLabel(current));
  const serviceLabels = { credits: t("services.label"), router: t("composer.free_models") };
  const modelText = sentModel ? modelLabel(sentModel, serviceLabels, models, lang) : previewLabel(lang, "default_model");
  // El Router y Danil Credits viven en la sección Danil: ni su superficie ni sus modelos se repiten abajo.
  const isRouterSurface = (s: Surface<Frase>) => s.catalogo === "gratuitos" && isFreeRouterAgent(canonicalAgentId(s.provider, FREE_ROUTER_MODEL_PREFIX));
  // Solo el agente propio del Router; `opencode-zen` sigue siendo OpenCode de pago aunque también sirva el Router.
  const isRouterProvider = (id: string) => isFreeRouterAgent(id);
  const routerSurface = surfaces.find((s) => isRouterSurface(s) && s.usable);
  const routerProvider = routerSurface?.provider ?? usable.find((p) => isRouterProvider(p.id))?.id ?? null;
  const creditsSurface = creditsSurfaceOf(surfaces, current);
  const onCredits = isDanilCreditsModel(sentModel);
  const creditsReading = useCreditsAccess(onCredits || sheet === "model", host?.context, running);
  // Otra cuenta de la persona que ya se puede usar aquí: ni Danil Credits ni los gratuitos.
  const hasOtherAccount = surfaces.some((s) => s.usable && s.catalogo !== "gratuitos" && !isDanilCreditsSurface(s.id) && !(locked && s.provider !== current));
  const efforts = chosen?.efforts ?? models?.models[0]?.efforts ?? [];
  // Lo que se ve es lo que se manda: el elegido, o el de la tarea o el workspace, o el del proveedor.
  const sentMode = effectiveMode(modes, mode, { saved: savedPermissionMode, workspace: permissionMode });
  const modeOption = modes.find((m) => m.id === sentMode) ?? null;
  const uploading = attachments.some((a) => !a.path && !a.error);
  // Con la VM detenida que puede despertar (navegador frío sin caché), nunca bloqueamos Enviar antes de despertar y preguntar al motor.
  const canWakeWithoutProvider = Boolean(host && host.canAct() === "wakes" && host.power() !== "on");
  // Encendida y a falta solo del pase del Router IA gratis, tampoco: mandar lo pide y lo espera.
  const awaitsRouter = useAwaitsPass(host?.id, workspace);
  const canSend = Boolean(current) || canWakeWithoutProvider || awaitsRouter;
  const ready = Boolean(host && workspace !== null && folder !== null && canSend) && !disabled && !busy && !uploading;
  const hasText = Boolean(text.trim()) || attachments.some((a) => a.path);
  useEffect(() => {
    if (choice) choice.current = current ? { provider: current, model: sentModel, effort, permissionMode: sentMode } : null;
  });

  /** Elegir una superficie: el agente que la sirve y un modelo de su mitad del catálogo. */
  function chooseSurface(s: Surface<Frase>) {
    if (!s.usable) {
      // Sin activar los gratuitos no hay catálogo: se activan en Proveedores de IA.
      setSheet(null);
      onAccounts?.();
      return;
    }
    if (s.provider !== current) {
      chooseProvider(s.provider, resolveSurfaceModel(s, null, []));
      setSurface(s.id);
      return;
    }
    setSurface(s.id);
    const nextModel = resolveSurfaceModel(s, model, models?.models ?? []);
    if (nextModel !== model) {
      setModel(nextModel);
      setEffort(null);
    }
  }

  /** «Usar» un servicio de Danil: su agente (con traspaso si la tarea lo pide) y su id de modelo, sin nombrarlo. */
  function pickService(id: string, provider: string | null) {
    if (!provider) return;
    if (provider !== current) {
      if (locked) return;
      chooseProvider(provider, id);
      // El traspaso de una tarea abierta se confirma antes; el modelo elegido se aplica al confirmar.
      if (session && canHandoff && provider !== initialProvider) return;
    }
    if (provider === routerSurface?.provider && isDanilFreeRouterModel(id)) setSurface(routerSurface.id);
    else if (isDanilCreditsModel(id) && creditsSurface?.provider === provider) setSurface(creditsSurface.id);
    setModel(id);
    setEffort(null);
    picked.current = id;
    if (provider === current) onModelChoice?.({ provider, model: id, effort: null });
    setSheet(null);
  }

  async function submit(body: string, paths: string[], clientMessageId?: string) {
    if (!canSend) return false;
    const providerToSend = current ?? "";
    if (body.startsWith("!")) {
      return onSubmit({ shell: true, command: body.slice(1).trim(), provider: providerToSend, model: sentModel, effort, permissionMode: sentMode });
    }
    return onSubmit({ shell: false, prompt: body, provider: providerToSend, model: sentModel, effort, permissionMode: sentMode, attachments: paths, clientMessageId });
  }

  async function injectQueued(item: Queued) {
    if (!onInject || noSteer || claimedQueue.current.has(item.id)) return;
    // El ref cierra el paso antes del siguiente render, también entre toques rápidos.
    claimedQueue.current.add(item.id);
    setInjecting((old) => new Set(old).add(item.id));
    let ok = false;
    try {
      ok = await onInject(item.text, item.attachments, item.id);
      if (ok) setQueue((old) => old.filter((entry) => entry.id !== item.id));
    } finally {
      if (!ok) claimedQueue.current.delete(item.id);
      setInjecting((old) => new Set([...old].filter((id) => id !== item.id)));
    }
  }

  async function send() {
    const body = text.trim();
    const paths = attachments.flatMap((a) => (a.path ? [a.path] : []));
    if (!ready || sending.current || taken.current === text || !hasSomethingToSend(body, paths.length)) return;
    taken.current = text;
    if (running && !body.startsWith("!")) {
      setQueue((old) => [...old, { id: newClientMessageId(), text: body, attachments: paths }]);
      setText("");
      setAttachments([]);
      return;
    }
    sending.current = true;
    setBusy(true);
    setNote(null);
    setText("");
    const kept = attachments;
    setAttachments([]);
    let ok = false;
    try {
      ok = (await submit(body, paths)) === true;
    } catch {
      ok = false;
    } finally {
      if (!ok) {
        taken.current = null;
        setText(body);
        setAttachments(kept);
      }
      sending.current = false;
      setBusy(false);
    }
  }

  function aceptaDocumentos() {
    if (!host) return false;
    const features = host.features?.();
    if (features?.length) return features.includes(ATTACHMENT_DOCUMENTS_FEATURE);
    return host.supports?.("guardar_adjunto") !== "no";
  }

  /** En la web: cualquier archivo, de cualquier tamaño, por partes a S3 y la máquina lo trae. */
  function addLarge(file: BrowserFile) {
    if (!host || !workspace || folder === null) return;
    const key = `${file.name}-${Date.now()}-${Math.random()}`;
    const control = new AbortController();
    largeUploads.current.set(key, control);
    setAttachments((old) => [...old, { key, name: file.name, path: null, error: null, progress: { phase: "subiendo", pct: 0 } }]);
    const progress = (phase: "subiendo" | "llevando", done: number, total: number) => {
      const pct = total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0;
      setAttachments((old) => old.map((a) => (a.key === key ? { ...a, progress: { phase, pct } } : a)));
    };
    void (async () => {
      try {
        if (!uploadSend || !accountWorkspace) throw new LargeUploadError("uploads_unavailable");
        const path = await uploadLargeAttachment(host, workspace, folder, file, { workspace: accountWorkspace, send: uploadSend }, { signal: control.signal, progress });
        setAttachments((old) => old.map((a) => (a.key === key ? { ...a, path, progress: undefined } : a)));
      } catch (error) {
        setAttachments((old) => old.filter((a) => a.key !== key));
        if (control.signal.aborted) return;
        const detail = error instanceof LargeUploadError ? error.detail : error instanceof Error ? error.message : String(error);
        setNote(detail === "disk_quota_exceeded"
          ? t("composer.disk_full")
          : detail === "uploads_unavailable"
            ? t("composer.uploads_unavailable", { name: file.name })
            : t("composer.upload_failed", { name: file.name, detail }));
      } finally {
        largeUploads.current.delete(key);
      }
    })();
  }

  async function addFiles(files: { name: string; mime: string; size: number | null; read: () => Promise<string>; file?: BrowserFile }[]) {
    if (!host || !workspace || folder === null) return;
    for (const file of files) {
      const route = routeOf(file, host, aceptaDocumentos(), !!file.file);
      if (route === "parts" && file.file) {
        addLarge(file.file);
        continue;
      }
      if (route === "updating" && file.file) {
        setNote(t("composer.machine_updating", { name: file.name }));
        continue;
      }
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      const mime = mimeOfAttachment(file.mime, file.name);
      if (!mime || (!aceptaDocumentos() && !isImageMime(mime))) {
        setNote(t("composer.unsupported_file"));
        continue;
      }
      if (file.size !== null && file.size > MAX_ATTACHMENT_BYTES) {
        setNote(t("composer.too_large", { name: file.name, size: (file.size / 1048576).toFixed(1) }));
        continue;
      }
      setAttachments((old) => [...old, { key, name: file.name, path: null, error: null }]);
      try {
        const base64 = await file.read();
        if (base64.length * 0.75 > MAX_ATTACHMENT_BYTES) throw new Error(t("composer.too_large", { name: file.name, size: ((base64.length * 0.75) / 1048576).toFixed(1) }));
        if (isImageMime(mime)) setAttachments((old) => old.map((a) => a.key === key ? { ...a, preview: `data:${mime};base64,${base64}` } : a));
        const path = await uploadAttachment(host, workspace, folder, { mime, base64, name: file.name });
        setAttachments((old) => old.map((a) => (a.key === key ? { ...a, path } : a)));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setAttachments((old) => old.filter((a) => a.key !== key));
        setNote(t("composer.upload_failed", { name: file.name, detail }));
      }
    }
  }

  async function pickPhotos() {
    setSheet(null);
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], base64: true, quality: 0.85, allowsMultipleSelection: true, selectionLimit: 6 });
    if (result.canceled) return;
    // El selector devuelve la imagen en JPEG cuando pide base64.
    await addFiles(
      result.assets.map((asset, i) => ({
        name: asset.fileName ?? `foto-${i + 1}.jpg`,
        mime: "image/jpeg",
        size: asset.base64 ? asset.base64.length * 0.75 : null,
        read: async () => asset.base64 ?? (await new File(asset.uri).base64()),
      })),
    );
  }

  async function pickFiles() {
    setSheet(null);
    // En la web, con `attachment_url_v1`, se adjunta cualquier archivo: sin filtro de tipo.
    const anyFile = Platform.OS === "web" && supportsLargeUpload(host?.features?.());
    const result = await DocumentPicker.getDocumentAsync({ type: anyFile ? "*/*" : [...(aceptaDocumentos() ? ATTACHMENT_MIMES : IMAGE_MIMES)], multiple: true, copyToCacheDirectory: true, base64: Platform.OS === "web" && !anyFile });
    if (result.canceled) return;
    await addFiles(
      result.assets.map((asset) => ({
        name: asset.name,
        mime: asset.mimeType ?? "",
        size: asset.size ?? null,
        read: async () => asset.base64
          ? asset.base64.slice(asset.base64.indexOf(",") + 1)
          : Platform.OS === "web" && asset.file ? await base64OfBlob(asset.file) : new File(asset.uri).base64(),
        ...(Platform.OS === "web" && asset.file ? { file: asset.file } : {}),
      })),
    );
  }

  function insertMention(path: string) {
    if (!mentionMatch) return;
    const token = /\s/.test(path) ? `@"${path}" ` : `@${path} `;
    const start = beforeCursor.length - mentionMatch[0].trimStart().length;
    const next = text.slice(0, start) + token + text.slice(selection.end);
    setText(next);
    setSelection({ start: start + token.length, end: start + token.length });
    setForced({ start: start + token.length, end: start + token.length });
  }

  const slashItems = useMemo(() => {
    if (slashQuery === undefined || !slash) return null;
    const q = slashQuery.toLowerCase();
    const match = (list: SlashMenu["commands"]) => list.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 30);
    return { commands: slashToken?.inline ? [] : match(slash.commands), skills: match(slash.skills) };
  }, [slashQuery, slashToken?.inline, slash]);
  // Una barra en medio de una frase suele ser prosa: sin skill que case, no hay menú.
  const slashOpen = slashQuery !== undefined && !(slashToken?.inline && slashItems && !slashItems.skills.length);
  function pickSlash(name: string) {
    if (!slashToken) return;
    const next = replaceSlash(text, slashToken, name);
    setText(next.text);
    setSelection({ start: next.caret, end: next.caret });
    setForced({ start: next.caret, end: next.caret });
  }
  const mentionItems = useMemo(() => {
    if (mentionQuery === undefined || !mentions) return null;
    const q = mentionQuery.toLowerCase();
    return mentions.fuentes.filter((f) => f.ruta.toLowerCase().includes(q)).slice(0, 40);
  }, [mentionQuery, mentions]);

  // En la web, react-native-web deja pasar el evento del navegador: Shift+Enter sigue su curso.
  function onWebKey(e: TextInputKeyPressEvent) {
    const key = e as unknown as {
      key?: string;
      shiftKey?: boolean;
      nativeEvent?: { key?: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
      preventDefault?: () => void;
    };
    const eventKey = key.key ?? key.nativeEvent?.key;
    const shiftKey = key.shiftKey ?? key.nativeEvent?.shiftKey;
    if (!eventKey || enterAction({ key: eventKey, shiftKey, isComposing: key.nativeEvent?.isComposing, keyCode: key.nativeEvent?.keyCode }) !== "send") return;
    key.preventDefault?.();
    void send();
  }

  /** Elegir otro CLI en una tarea abierta pide confirmación: la conversación viaja como texto. */
  function chooseProvider(id: string, targetModel: string | null = null) {
    if (id === current) return;
    if (session && !canHandoff) return;
    if (session && canHandoff && id !== initialProvider) {
      setCandidate(id);
      setCandidateModel(targetModel);
      setSheet("handover");
      return;
    }
    setCandidateModel(null);
    setProvider(id);
    setModel(targetModel);
    setEffort(null);
    if (session && id === initialProvider) onPendingProvider?.(null);
  }

  function confirmHandover() {
    // La tarea pudo cambiar debajo de la hoja: sin sesión o sin permiso, no se confirma.
    if (!candidate || !session || !canHandoff) {
      setCandidate(null);
      setCandidateModel(null);
      setSheet(null);
      return;
    }
    setProvider(candidate);
    setModel(candidateModel);
    setEffort(null);
    picked.current = candidateModel;
    onPendingProvider?.(candidate);
    setCandidate(null);
    setCandidateModel(null);
    setSheet(null);
  }

  /** Deshacer el traspaso pendiente sin enviar: vuelve al CLI con que sigue la tarea. */
  function revertHandover() {
    setProvider(initialProvider);
    setModel(null);
    setEffort(null);
    onPendingProvider?.(null);
  }

  // En la web el cuadro es un <textarea>: no crece solo, así que se mide con cada cambio.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = input.current as unknown as HTMLTextAreaElement | null;
    if (!node?.style) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(Math.max(node.scrollHeight, INPUT_MIN), INPUT_MAX)}px`;
  }, [text, shell]);

  const showStop = running && Boolean(onStop);
  const sendLabel = shell ? w("chat.composer.run") : w("chat.composer.send");

  return (
    <View style={[styles.wrap, { paddingBottom: (keyboard ? 10 : 20) + (bottomInset && !keyboard ? insets.bottom : 0) }]}>
      {slashOpen ? (
        <Suggestions>
          {!slashItems ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t("composer.loading")}</Text> : null}
          {slashItems && !slashItems.commands.length && !slashItems.skills.length ? <Text style={[styles.hint, { color: theme.textMuted }]}>{w("chat.commands.no_match")}</Text> : null}
          {slashItems?.commands.map((c) => (
            <SheetOption key={`c-${c.name}`} icon="slash" label={`/${c.name}`} detail={c.description} onPress={() => pickSlash(c.name)} />
          ))}
          {slashItems?.skills.length ? <SheetSection>{w("chat.commands.skills")}</SheetSection> : null}
          {slashItems?.skills.map((c) => (
            <SheetOption key={`s-${c.name}`} icon="sparkles" label={`/${c.name}`} detail={c.description} onPress={() => pickSlash(c.name)} />
          ))}
        </Suggestions>
      ) : null}
      {mentionQuery !== undefined ? (
        <Suggestions>
          {!mentionItems ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t("composer.loading")}</Text> : null}
          {mentionItems && !mentionItems.length ? <Text style={[styles.hint, { color: theme.textMuted }]}>{w("chat.mentions.no_match")}</Text> : null}
          {mentionItems?.map((m) => (
            <SheetOption key={m.ruta} icon={m.tipo === "carpeta" ? "folder" : "file"} label={m.ruta.split("/").pop() || m.ruta} detail={m.ruta} onPress={() => insertMention(m.ruta)} />
          ))}
        </Suggestions>
      ) : null}

      {engineQueue ? <EngineQueueList {...engineQueue} here={queue} /> : null}
      {queue.length ? (
        <View style={styles.queue}>
          {queue.map((q, i) => (
            <QueuedRow key={q.id} testID={`queued-${i}`} text={q.text} onRemove={() => setQueue((old) => old.filter((x) => x.id !== q.id))}>
              {q.held ? <QueueAction testID={`release-${i}`} label={w("chat.queue.send_now")} onPress={() => setQueue((old) => old.map((x) => (x.id === q.id ? { ...x, held: false } : x)))} /> : null}
              {onInject && !noSteer && !q.held ? <QueueAction label={w("chat.queue.send_now")} busy={injecting.has(q.id)} onPress={() => void injectQueued(q)} /> : null}
              {noSteer && running && onStopAndSend && !q.held ? (
                <QueueAction
                  testID={`stop-and-send-${i}`}
                  label={w("chat.queue.stop_and_send")}
                  onPress={() => {
                    setQueue((old) => promote(old, q.id));
                    onStopAndSend();
                  }}
                />
              ) : null}
            </QueuedRow>
          ))}
          <Text style={[styles.hint, { color: theme.textMuted, paddingHorizontal: 4 }]}>{t("composer.queued")}</Text>
        </View>
      ) : null}

      {header}

      {pendingLabel ? (
        <View testID="handover-pending" style={[styles.pending, { borderColor: theme.border, backgroundColor: theme.muted }]}>
          <Text numberOfLines={2} style={{ flex: 1, color: theme.textMuted, fontSize: TEXT.label }}>
            {t("composer.handover_pending", { provider: pendingLabel })}
          </Text>
          <Pressable hitSlop={8} accessibilityRole="button" onPress={revertHandover}>
            <Text style={{ color: theme.primary, fontWeight: "600", fontSize: TEXT.label }}>{t("task.actions.cancel")}</Text>
          </Pressable>
        </View>
      ) : null}

      {onCredits ? <CreditsNotice reading={creditsReading} onUseOther={hasOtherAccount ? () => setSheet("model") : undefined} onConnect={onAccounts} /> : null}

      <View
        testID="composer-box"
        style={[
          styles.box,
          {
            backgroundColor: theme.dark ? theme.raised : theme.surface,
            borderColor: theme.dark ? theme.borderStrong : theme.border,
          },
        ]}
      >
        {attachments.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.files}>
            {attachments.map((a) => (
              <View key={a.key} style={a.preview ? styles.imageFile : [styles.file, { backgroundColor: theme.muted }]}>
                {a.preview ? (
                  <Pressable
                    testID={`composer-image-${a.key}`}
                    accessibilityRole="button"
                    accessibilityLabel={a.path ? a.name : t("composer.uploading", { name: a.name })}
                    onPress={() => setPreviewImage({ uri: a.preview!, alt: a.name })}
                    style={styles.imagePreview}
                  >
                    <Image source={{ uri: a.preview }} style={styles.imagePreview} resizeMode="cover" />
                  </Pressable>
                ) : (
                  <>
                    <Icon name="image" size={13} color={theme.textMuted} />
                    <Text numberOfLines={1} style={{ color: theme.text, fontSize: TEXT.label, maxWidth: 140 }}>
                      {a.path
                        ? a.name
                        : a.progress
                          ? t(a.progress.phase === "llevando" ? "composer.fetching" : "composer.uploading_pct", { name: a.name, pct: a.progress.pct })
                          : t("composer.uploading", { name: a.name })}
                    </Text>
                  </>
                )}
                {a.preview && !a.path ? <ActivityIndicator size="small" color={theme.text} style={{ position: "absolute", bottom: 4, left: 4 }} /> : null}
                <Pressable
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={w("chat.attachments.remove", { name: a.name })}
                  style={a.preview ? [styles.removeImage, { backgroundColor: theme.dark ? theme.surface : theme.bg, borderColor: theme.border }] : undefined}
                  onPress={(event) => {
                    event.stopPropagation?.();
                    largeUploads.current.get(a.key)?.abort();
                    setAttachments((old) => old.filter((x) => x.key !== a.key));
                  }}
                >
                  <Icon name="x" size={13} color={theme.textMuted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={styles.row}>
          {shell ? (
            <View style={[styles.pill, styles.shellPill, { backgroundColor: theme.text }]}>
              <Icon name="terminal" size={13} color={theme.bg} />
              <Text style={{ color: theme.bg, fontSize: TEXT.label, fontWeight: "600" }}>{w("chat.composer.terminal")}</Text>
            </View>
          ) : (
            <Pressable
              testID="attach"
              hitSlop={6}
              disabled={!ready}
              accessibilityLabel={w("chat.attachments.add")}
              onPress={() => setSheet("attach")}
              style={[styles.round, { opacity: ready ? 1 : 0.4 }]}
            >
              <Icon name="paperclip" size={20} color={theme.textMuted} />
            </Pressable>
          )}
          <TextInput
            ref={input}
            testID={testID}
            style={[styles.input, { color: theme.text, fontFamily: shell ? Platform.select({ ios: "Menlo", default: "monospace" }) : undefined }]}
            value={text}
            onChangeText={setText}
            selection={forced ?? undefined}
            onSelectionChange={(e) => {
              setSelection(e.nativeEvent.selection);
              if (forced) setForced(null);
            }}
            placeholder={placeholder}
            placeholderTextColor={theme.textMuted}
            underlineColorAndroid="transparent"
            multiline
            // Sin esto, react-native-web pinta un <textarea> de dos filas y el texto queda arriba de los botones.
            numberOfLines={Platform.OS === "web" ? 1 : undefined}
            textAlignVertical="top"
            // El teclado dice «Enviar». En iOS y Android el retorno manda y no mete salto de línea.
            returnKeyType="send"
            enterKeyHint="send"
            submitBehavior={Platform.OS === "web" ? undefined : "submit"}
            onSubmitEditing={Platform.OS === "web" ? undefined : () => void send()}
            onKeyPress={Platform.OS === "web" ? onWebKey : undefined}
          />
          {!shell ? (
            <Pressable testID="model" onPress={() => setSheet("model")} style={styles.round} accessibilityLabel={`${w("chat.model.title")}: ${modelText}${efforts.length ? ` · ${effortLabel(effort)}` : ""}${modeOption ? ` · ${phrase(modeOption.label)}` : ""}`}>
              {selectedMark ? <BrandMark id={selectedMark} size={20} color={theme.text} /> : <Icon name="sliders-horizontal" size={20} color={theme.text} />}
            </Pressable>
          ) : null}
          {showStop ? (
            <SendButton stop onPress={() => onStop?.()} label={w("chat.turn.stop")} />
          ) : shell ? (
            <Pressable testID="send" hitSlop={6} disabled={!ready || !text.slice(1).trim()} onPress={send} {...WEB_TAP_GUARD} style={[styles.run, { backgroundColor: theme.text, opacity: ready && text.slice(1).trim() ? 1 : 0.4 }]}>
              <Icon name="corner-down-left" size={14} color={theme.bg} />
              <Text style={{ color: theme.bg, fontWeight: "700", fontSize: TEXT.ui }}>{sendLabel}</Text>
            </Pressable>
          ) : (
            <SendButton disabled={!ready || !hasText} onPress={send} label={sendLabel} />
          )}
        </View>
      </View>
      {note ? <Text style={[styles.hint, { color: theme.textMuted, paddingHorizontal: 16 }]}>{note}</Text> : null}

      <Sheet visible={sheet === "attach"} title={w("chat.attachments.add")} onClose={() => setSheet(null)}>
        <SheetOption testID="attach-photos" icon="image" label={t("composer.attach_photos")} onPress={() => void pickPhotos()} />
        <SheetOption testID="attach-files" icon="file" label={t("composer.attach_files")} onPress={() => void pickFiles()} />
      </Sheet>

      <FreeConsentSheet row={routerAsking} theme={theme} onClose={() => setRouterAsking(null)} onSaved={() => setRouterAsking(null)} />

      <Sheet visible={sheet === "model"} title={w("chat.model.title")} search={t("search.models")} onClose={() => setSheet(null)}>
        {(query) => {
          // Abrir no enciende: con la máquina apagada no se pregunta y el Router no está disponible, no «consultando».
          const routerState: RouterOfferState = host?.power() === "on" ? freeRouterState(routerRows) : "unavailable";
          const shownModels = surfaceModels.filter((m) => !danilServiceOf(m.id) && matches(query, m.label, m.id, modelName(m.id, models)));
          const showServices = matches(query, t("services.label"), t("services.credits"), t("composer.free_models"), w("surfaces.label.free"));
          // Credits se elige si la máquina ofrece una superficie utilizable de Danil Credits o niveles en el catálogo abierto.
          const creditsOption = models?.models.find((m) => m.id === DANIL_CREDITS_MODEL) ?? models?.models.find((m) => isDanilCreditsModel(m.id));
          const creditsProvider = creditsSurface?.provider ?? (creditsOption ? current : null);
          const creditsModel = (creditsProvider === current ? creditsOption?.id : undefined) ?? DANIL_CREDITS_MODEL;
          const creditsReady = !disabled && !!creditsProvider && !(locked && creditsProvider !== current);
          const routerRow = routerRows?.find((r) => isFreeRouterAgent(canonicalAgentId(r.provider, FREE_ROUTER_MODEL_PREFIX)));
          const routerModelId = routerRow?.modelId ?? models?.models.find((m) => isDanilFreeRouterModel(m.id) && m.gratis === true)?.id ?? null;
          const routerReady = !disabled && routerState === "ready" && !!routerProvider && !!routerModelId && !(locked && routerProvider !== current);
          return (
            <>
              <SheetSection>{w("chat.model.providers")}</SheetSection>
              {locked && handoffBlocked ? <Text testID="handoff-blocked" style={[styles.hint, { color: theme.textMuted }]}>{t(hasKey(handoffBlocked) ? handoffBlocked : "chat.handover.unsupported")}</Text> : null}
              {usable.map((p) => {
                // Lo utilizable y lo de la tarea; los gratuitos sin activar también, para llevar a activarlos. El Router va en Danil.
                const own = surfaces.filter((s) => s.provider === p.id && !isRouterSurface(s) && (menu.includes(s) || s.catalogo === "gratuitos"));
                if (!own.length && isRouterProvider(p.id)) return null;
                if (!own.length) {
                  const presentation = surfacePresentation({ provider: p.id, catalogo: "todo", label: p.label }, { free: t("composer.free_models") });
                  return (
                    <SheetOption
                      key={p.id}
                      left={presentation.mark ? <BrandMark id={presentation.mark} size={17} color={theme.text} /> : undefined}
                      label={presentation.label}
                      selected={p.id === current}
                      disabled={locked && p.id !== current}
                      onPress={() => chooseProvider(p.id)}
                    />
                  );
                }
                return own.map((s) => {
                  const presentation = surfacePresentation(s, { free: t("composer.free_models") });
                  return (
                  <SheetOption
                    key={`${p.id}/${s.id}`}
                    testID={`surface-${s.id}`}
                    left={presentation.mark ? <BrandMark id={presentation.mark} size={17} color={theme.text} /> : undefined}
                    label={presentation.label}
                    detail={s.usable ? null : whyNot(s)}
                    selected={p.id === current && s.id === resolvedSurfaceId}
                    disabled={(locked && p.id !== current) || (!s.usable && !onAccounts)}
                    onPress={() => chooseSurface(s)}
                  />
                  );
                });
              })}
              {showServices ? (
                <DanilServices
                  balance={creditsBalanceState(creditsReading?.amount ?? null)}
                  credits={{ ready: creditsReady, selected: isDanilCreditsModel(sentModel), onUse: () => pickService(creditsModel, creditsProvider) }}
                  router={{
                    state: routerState,
                    ready: routerReady,
                    selected: isDanilFreeRouterModel(sentModel),
                    onUse: () => { if (routerModelId) pickService(routerModelId, routerProvider); },
                    onActivate: () => {
                      const row = routerRows?.find((r) => isFreeRouterAgent(canonicalAgentId(r.provider, FREE_ROUTER_MODEL_PREFIX)));
                      if (!row || !host || !workspace) return;
                      setSheet(null);
                      setRouterAsking({ ...row, host, workspace });
                    },
                  }}
                />
              ) : null}
              <SheetSection>{w("chat.model.listbox")}</SheetSection>
              {!models ? <Text style={[styles.hint, { color: theme.textMuted, paddingHorizontal: 18 }]}>{t("composer.loading")}</Text> : null}
              {models && models.fallback && surfaceModels.length > 0 ? <Text style={[styles.hint, { color: theme.textMuted, paddingHorizontal: 18 }]}>{w("chat.model.stale_hint")}</Text> : null}
              {models && !surfaceModels.length ? <Text style={[styles.hint, { color: theme.textMuted, paddingHorizontal: 18 }]}>{models.fallback ? w("chat.model.unavailable") : w("chat.model.empty")}</Text> : null}
              {models && surfaceModels.length > 0 && !shownModels.length ? <NoMatch /> : null}
              {shownModels.map((m) => (
                <SheetOption
                  key={m.id}
                  label={modelPresentation(m.id, m.label || modelName(m.id, models)).label}
                  tag={modelPresentation(m.id, m.label).creator}
                  detail={m.note ? phrase(m.note) : null}
                  selected={sentModel === m.id}
                  onPress={() => {
                    const level = effort && m.efforts.includes(effort) ? effort : null;
                    setModel(m.id);
                    setEffort(level);
                    picked.current = m.id;
                    if (current) onModelChoice?.({ provider: current, model: m.id, effort: level });
                  }}
                />
              ))}
              {efforts.length ? (
                <>
                  <SheetSection>{w("chat.effort.label")}</SheetSection>
                  <View style={styles.efforts}>
                    {[null, ...efforts].map((e) => (
                      <Pressable
                        key={e ?? "auto"}
                        onPress={() => {
                          setEffort(e);
                          if (current && model && picked.current === model) onModelChoice?.({ provider: current, model, effort: e });
                        }}
                        style={[styles.effort, { borderColor: e === effort ? theme.primary : theme.border, backgroundColor: e === effort ? theme.primary : "transparent" }]}
                      >
                        <Text style={{ color: e === effort ? theme.onPrimary : theme.text, fontWeight: e === effort ? "700" : "500" }}>{effortLabel(e)}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              {modes.length ? (
                <>
                  <SheetSection>{w("chat.mode.listbox")}</SheetSection>
                  {modes.map((m) => (
                    <SheetOption
                      key={m.id}
                      testID={`mode-${m.id}`}
                      icon="shield"
                      label={phrase(m.label)}
                      detail={m.falta ? phrase(m.falta) : null}
                      disabled={Boolean(m.falta)}
                      selected={(modeOption?.id ?? null) === m.id}
                      onPress={() => {
                        void commitModeSelection(m.id, setMode, onModeChange);
                      }}
                    />
                  ))}
                </>
              ) : null}
              {running && current && !supportsLiveTurnSettings(current) && (efforts.length > 0 || modes.length > 0) ? (
                <Text style={[styles.hint, { color: theme.textMuted }]}>{w("chat.mode.next_turn_hint")}</Text>
              ) : null}
            </>
          );
        }}
      </Sheet>

      <Sheet visible={sheet === "handover"} title={t("composer.handover_title")} onClose={() => { setCandidate(null); setCandidateModel(null); setSheet(null); }}>
        <View style={styles.handoverBody}>
          <View style={styles.handoverChange}>
            {selectedMark ? <BrandMark id={selectedMark} size={18} color={theme.text} /> : null}
            <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "600" }}>{selectedProviderLabel}</Text>
            <Icon name="chevron-right" size={14} color={theme.textMuted} />
            {candidateMark ? <BrandMark id={candidateMark} size={18} color={theme.text} /> : null}
            <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "600" }}>{candidateLabel}</Text>
          </View>
          <Text style={{ color: theme.textMuted, fontSize: TEXT.body, lineHeight: 20 }}>{t("composer.handover_description")}</Text>
          <SheetOption testID="handover-confirm" icon="check" label={t("composer.handover_confirm", { provider: candidateLabel ?? "" })} onPress={confirmHandover} />
          <SheetOption label={t("task.actions.cancel")} onPress={() => { setCandidate(null); setCandidateModel(null); setSheet("model"); }} />
        </View>
      </Sheet>
      <ImageLightbox
        uri={previewImage?.uri ?? null}
        alt={previewImage?.alt}
        visible={previewImage !== null}
        onClose={() => setPreviewImage(null)}
      />
    </View>
  );
}

function Suggestions({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.suggestions, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <ScrollView keyboardShouldPersistTaps="always">{children}</ScrollView>
    </View>
  );
}

/**
 * Un selector compacto y transparente sobre el cuadro de una tarea nueva: ícono, rótulo y su valor.
 * @layer atom — Selector compacto sobre el cuadro de una tarea nueva: icono, rótulo y valor.
 */
export function SelectorChip({ icon, left, label, value, onPress, testID, muted }: { icon?: Parameters<typeof Icon>[0]["name"]; left?: ReactNode; label?: string; value: string; onPress?: () => void; testID?: string; muted?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.selector, { opacity: pressed ? 0.55 : 1 }]}
    >
      {left ?? (icon ? <Icon name={icon} size={13} color={theme.textMuted} /> : null)}
      {label ? <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{label}</Text> : null}
      <Text numberOfLines={1} style={{ color: muted ? theme.textMuted : theme.text, fontSize: TEXT.ui, fontWeight: "500", maxWidth: 150 }}>
        {value}
      </Text>
      {onPress ? <Icon name="chevron-down" size={12} color={theme.textMuted} /> : null}
    </Pressable>
  );
}

const INPUT_MIN = 36;
const INPUT_MAX = 21 * 6 + 15;

const styles = StyleSheet.create({
  service: { paddingHorizontal: 18, paddingVertical: 10, gap: 8 },
  serviceHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 },
  serviceButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 36, borderRadius: RADIUS.sm, borderWidth: 1 },
  wrap: { paddingHorizontal: 10, paddingTop: 6, gap: 6 },
  // El contenedor no tiene fondo propio: el cuadro flota sobre el del chat con su sombra.
  box: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingVertical: 5,
    paddingHorizontal: 6,
    ...Platform.select({
      web: { outlineStyle: "solid", outlineWidth: 0, boxShadow: "0 2px 6px rgba(0, 0, 0, 0.14), 0 8px 24px rgba(0, 0, 0, 0.24)" },
      default: { shadowColor: SHADOW_COLOR, shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
    }),
  },
  input: { fontSize: TEXT_INPUT, lineHeight: 21, flex: 1, minWidth: 0, minHeight: INPUT_MIN, maxHeight: INPUT_MAX, paddingHorizontal: 6, paddingTop: 8, paddingBottom: 7, borderWidth: 0, backgroundColor: "transparent", ...Platform.select({ web: { outlineStyle: "solid", outlineWidth: 0, boxShadow: "none", boxSizing: "border-box", resize: "none", scrollbarWidth: "none" } }) },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  shellPill: { marginBottom: 3, marginRight: 4 },
  round: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: RADIUS_FULL },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: RADIUS_FULL, paddingHorizontal: 9, height: 28 },
  modelPill: { borderWidth: StyleSheet.hairlineWidth, flexShrink: 1 },
  run: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, borderRadius: RADIUS_FULL, paddingHorizontal: 14 },
  imageFile: { width: 64, height: 64, marginTop: 6, marginRight: 6 },
  imagePreview: { width: 64, height: 64, borderRadius: RADIUS.lg },
  removeImage: { position: "absolute", top: -4, right: -4, width: 24, height: 24, borderRadius: RADIUS_FULL, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  files: { gap: 6, paddingHorizontal: 4, paddingTop: 4 },
  file: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: RADIUS.lg, paddingHorizontal: 8, paddingVertical: 5 },
  pending: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.lg, paddingHorizontal: 12, paddingVertical: 7 },
  handoverBody: { paddingHorizontal: 18, paddingBottom: 8, gap: 10 },
  handoverChange: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  queue: { gap: 6 },
  hint: { fontSize: TEXT.ui, paddingVertical: 6, paddingHorizontal: 18 },
  suggestions: { maxHeight: 260, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.lg, overflow: "hidden" },
  efforts: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 18, paddingVertical: 8 },
  effort: { borderWidth: 1, borderRadius: RADIUS_FULL, paddingHorizontal: 14, paddingVertical: 8 },
  selector: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "transparent", borderWidth: 0, borderRadius: RADIUS.lg, paddingHorizontal: 6, height: 30 },
});
