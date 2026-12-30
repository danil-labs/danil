import { RADIUS, TEXT } from "@danil/design";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  INVENTORY_EXTENSION_ID,
  parsePluginEntryTarget,
  pluginFrameBaseKey,
} from "../../../../packages/platform-client/src/extensions.ts";
import {
  executePluginProxyHttp,
  isInventoryProxyPath,
  subscribeMessagingEvents,
  unwrapPluginSseEvent,
  type PluginSseEvent,
} from "../../../../packages/platform-client/src/messaging-proxy";
import { buildBridgeOrgContext, ORG_SWITCHER_CAPABILITY } from "../../../../packages/platform-client/src/plan-rules";
import { useAccount } from "../lib/account";
import { useHomeLabel } from "../lib/homeLabel";
import { t } from "../lib/i18n";
import {
  FRAME_SANDBOX,
  FRAME_TIMEOUT_MS,
  MESSAGING_ORIGINS,
  contextMessage,
  frameState,
  hostContextChanged,
  initializeResult,
  messagingEdgeOrigin,
  messagingUrl,
  originOf,
  postIfFrameMatches,
  proxyError,
  readFrameMessage,
  requestsInventoryModule,
  resolveAllowedMobileFrameUrl,
  type HostContext,
} from "../lib/messagingFrame";
import { usePluginRail } from "../lib/pluginRail";
import { useWorkspaces } from "../lib/workspaces";
import { NavBar, pageColor, Tap } from "../ui/list";
import { useTheme } from "../ui/theme";

// Expo solo inyecta `process.env.EXPO_PUBLIC_*` escritos literalmente.
const ENV = {
  EXPO_PUBLIC_DANIL_MESSAGING_URL: process.env.EXPO_PUBLIC_DANIL_MESSAGING_URL,
  EXPO_PUBLIC_DANIL_EDGE_ORIGIN: process.env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN,
};
const FRAME_URL = messagingUrl(ENV);
const FRAME_ORIGIN = originOf(FRAME_URL);
const EDGE_ORIGIN = messagingEdgeOrigin(ENV);

function useOnline(): boolean {
  const [online, setOnline] = useState(() => Platform.OS !== "web" || typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/**
 * Mensajería en el teléfono: el `<iframe>` de `messaging.danil.ai` con el puente de Modalidad 1
 * (`src/lib/messagingFrame.ts`). Ocupa todo lo que queda bajo la barra, con el margen de abajo del
 * teléfono (dentro del `<iframe>` `env(safe-area-inset-bottom)` vale 0), y recibe la organización,
 * el workspace, el tema y que es un teléfono sin recargarse cuando cambian.
 */
export default function MessagingScreen() {
  const params = useLocalSearchParams<{ entry?: string; title?: string; subjectType?: string; subjectId?: string }>();
  const theme = useTheme();
  const back = useHomeLabel();
  const insets = useSafeAreaInsets();
  const account = useAccount();
  const { current, loading } = useWorkspaces();
  const online = useOnline();

  const orgState = account.organizations?.state.kind === "ready" ? account.organizations.state : null;
  const orgId = orgState?.active ?? null;
  const activeOrg = orgState && orgId ? orgState.items.find((item) => item.id === orgId) ?? null : null;
  const workspaceId = current?.id ?? null;
  const pluginRail = usePluginRail(orgId, workspaceId);

  const requestedEntry = typeof params.entry === "string" ? params.entry.trim() : "";
  const screenTitle = typeof params.title === "string" && params.title.trim() ? params.title.trim() : t("drawer.inbox");
  const inventoryInstalled = !pluginRail.ready || pluginRail.source === "degraded" || pluginRail.installedIds.includes(INVENTORY_EXTENSION_ID);
  const inventoryInstalledRef = useRef(inventoryInstalled);
  inventoryInstalledRef.current = inventoryInstalled;
  const effectiveFrameUrl = useMemo(
    () =>
      resolveAllowedMobileFrameUrl({
        requestedEntry,
        fallbackUrl: FRAME_URL,
        manifestEntries: pluginRail.items.map((item) => item.entry),
        inventoryInstalled,
      }),
    [requestedEntry, pluginRail.items, inventoryInstalled],
  );
  const effectiveFrameOrigin = useMemo(() => originOf(effectiveFrameUrl) ?? FRAME_ORIGIN, [effectiveFrameUrl]);
  const entryTarget = useMemo(() => parsePluginEntryTarget(effectiveFrameUrl), [effectiveFrameUrl]);
  const frameBaseKey = useMemo(
    () => pluginFrameBaseKey(entryTarget.baseUrl, effectiveFrameOrigin ?? ""),
    [entryTarget.baseUrl, effectiveFrameOrigin],
  );
  const effectiveOriginRef = useRef(effectiveFrameOrigin);
  effectiveOriginRef.current = effectiveFrameOrigin;
  const entryTargetRef = useRef(entryTarget);
  entryTargetRef.current = entryTarget;

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inventoryDenied = requestsInventoryModule(requestedEntry) && !inventoryInstalled;
  const iframeKey = `${attempt}:${frameBaseKey}${inventoryDenied ? ":noinv" : ""}`;
  const initialSrcByKeyRef = useRef<{ key: string; url: string }>({ key: iframeKey, url: effectiveFrameUrl });
  if (initialSrcByKeyRef.current.key !== iframeKey) {
    initialSrcByKeyRef.current = { key: iframeKey, url: effectiveFrameUrl };
  }
  const iframeSrc = initialSrcByKeyRef.current.url;

  const canSwitchOrg = Boolean(orgState);
  const bridgeOrg = useMemo(
    () =>
      buildBridgeOrgContext({
        name: activeOrg?.name,
        plan: activeOrg?.plan,
        type: activeOrg?.type,
        ...(canSwitchOrg ? { capabilities: [ORG_SWITCHER_CAPABILITY] } : {}),
      }),
    [activeOrg?.name, activeOrg?.plan, activeOrg?.type, canSwitchOrg],
  );

  const context = useMemo<HostContext>(
    () => ({
      orgId,
      workspaceId,
      dark: theme.dark,
      viewport,
      touch: true,
      ...bridgeOrg,
    }),
    [orgId, workspaceId, theme.dark, viewport, bridgeOrg],
  );
  // El listener se registra una vez: lee el contexto vigente de aquí, sin volver a montarse.
  const contextRef = useRef(context);
  contextRef.current = context;
  // Las peticiones en vuelo se cancelan al cambiar de organización o workspace (no de tema)
  // y el `<iframe>` recibe `request_cancelled`: nunca se queda esperando.
  const requestsRef = useRef(new AbortController());

  // De qué trata el aviso que abrió esta pantalla: se manda una vez por documento, para no regresar a la persona a él.
  const subjectRef = useRef<{ type: string; id: string } | null>(null);
  useEffect(() => {
    subjectRef.current = params.subjectType && params.subjectId ? { type: params.subjectType, id: params.subjectId } : null;
  }, [params.subjectType, params.subjectId, iframeKey]);

  const post = (payload: unknown) => {
    const target = iframeRef.current?.contentWindow;
    const origin = effectiveOriginRef.current;
    if (target && origin) target.postMessage(payload, origin);
  };

  const postNavigation = () => {
    const target = entryTargetRef.current;
    const subject = subjectRef.current;
    if (!target.module && !target.agentId && !target.hideAgentList && !subject) return;
    subjectRef.current = null;
    post({
      type: "danil:navigate",
      module: target.module ?? null,
      agentId: target.agentId ?? null,
      hideAgentList: Boolean(target.hideAgentList),
      ...(subject ? { subject } : {}),
    });
  };

  const state = frameState({ orgId, workspaceId, workspacesLoading: loading, online, loaded, timedOut });
  const showFrame = Platform.OS === "web" && state !== "choose_workspace" && online;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onMessage = (event: MessageEvent) => {
      const msg = readFrameMessage(event, { origin: effectiveOriginRef.current, window: iframeRef.current?.contentWindow ?? null });
      switch (msg.kind) {
        case "ready":
          setReady(true);
          setLoaded(true);
          post(contextMessage(contextRef.current));
          post(hostContextChanged(contextRef.current));
          postNavigation();
          return;
        case "initialize":
          setReady(true);
          setLoaded(true);
          if (msg.id !== undefined) {
            const proxyHttp = Boolean(effectiveOriginRef.current && MESSAGING_ORIGINS.has(effectiveOriginRef.current));
            post(initializeResult(msg.id, contextRef.current, { proxyHttp }));
          }
          post(contextMessage(contextRef.current));
          post(hostContextChanged(contextRef.current));
          postNavigation();
          return;
        case "http": {
          const targetWindow = iframeRef.current?.contentWindow ?? null;
          const targetOrigin = effectiveOriginRef.current;
          const pinned = { window: targetWindow, origin: targetOrigin };
          const currentFrame = () => ({ window: iframeRef.current?.contentWindow ?? null, origin: effectiveOriginRef.current });
          if (!targetOrigin || !MESSAGING_ORIGINS.has(targetOrigin)) {
            postIfFrameMatches(pinned, currentFrame(), { aborted: false }, {
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                status: 403,
                ok: false,
                headers: { "content-type": "application/problem+json" },
                body: { status: 403, code: "proxy_origin_forbidden", title: "Origin is not allowed to call danil/http" },
              },
            });
            return;
          }
          if (!inventoryInstalledRef.current && isInventoryProxyPath(msg.params.path)) {
            postIfFrameMatches(pinned, currentFrame(), { aborted: false }, {
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                status: 403,
                ok: false,
                headers: { "content-type": "application/problem+json" },
                body: { status: 403, code: "extension_not_installed", title: "Inventory extension is not installed" },
              },
            });
            return;
          }
          const signal = requestsRef.current.signal;
          void executePluginProxyHttp(
            { ...msg.params, workspaceId: contextRef.current.workspaceId, signal },
            { origin: EDGE_ORIGIN },
          ).then(
            (result) => postIfFrameMatches(pinned, currentFrame(), signal, { jsonrpc: "2.0", id: msg.id, result }),
            (error: unknown) => {
              // Si cambió el iframe o el origen, nunca entregamos el error a otra ventana/origen.
              const active = currentFrame();
              if (!targetWindow || active.window !== targetWindow || active.origin !== targetOrigin) return;
              targetWindow.postMessage(proxyError(msg.id, error, signal.aborted), targetOrigin);
            },
          );
          return;
        }
        case "open":
          window.open(msg.url, "_blank", "noopener,noreferrer");
          return;
        case "open_org_switcher":
          router.push("/settings");
          if (msg.id !== undefined) post({ jsonrpc: "2.0", id: msg.id, result: { ok: true } });
          return;
        default:
          return;
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      requestsRef.current.abort();
    };
  }, []);

  // Organización, workspace o documento/origen de iframe nuevos: se cancela todo lo que iba en vuelo.
  useEffect(() => {
    return () => {
      requestsRef.current.abort();
      requestsRef.current = new AbortController();
    };
  }, [orgId, workspaceId, iframeKey]);

  // Cualquier cambio de contexto o destino llega al `<iframe>` ya abierto, sin recargarlo.
  useEffect(() => {
    if (!ready) return;
    post(contextMessage(context));
    post(hostContextChanged(context));
    postNavigation();
  }, [ready, context, entryTarget, params.subjectType, params.subjectId]);

  // Eventos en vivo de la mensajería del workspace, solo con el `<iframe>` listo y origen de mensajería.
  useEffect(() => {
    if (Platform.OS !== "web" || !ready || !online) return;
    if (!effectiveFrameOrigin || !MESSAGING_ORIGINS.has(effectiveFrameOrigin)) return;
    const pinnedWindow = iframeRef.current?.contentWindow ?? null;
    const pinnedOrigin = effectiveFrameOrigin;
    const sseState = { aborted: false };
    const stop = subscribeMessagingEvents({
      workspaceId,
      origin: EDGE_ORIGIN,
      onEvent: (event: PluginSseEvent) => {
        postIfFrameMatches(
          { window: pinnedWindow, origin: pinnedOrigin },
          { window: iframeRef.current?.contentWindow ?? null, origin: effectiveOriginRef.current },
          sseState,
          { type: "danil/event", event: unwrapPluginSseEvent(event) },
        );
      },
    });
    return () => {
      sseState.aborted = true;
      stop();
    };
  }, [ready, online, workspaceId, orgId, effectiveFrameOrigin, iframeKey]);

  // Un `<iframe>` nuevo (al entrar, cambiar de pantalla base, reintentar o volver la red) empieza sin listo.
  useEffect(() => {
    if (!showFrame) return;
    setReady(false);
    setLoaded(false);
    setTimedOut(false);
    const timer = setTimeout(() => setTimedOut(true), FRAME_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [showFrame, iframeKey]);

  useEffect(() => {
    if (loaded) setTimedOut(false);
  }, [loaded]);

  const muted = { color: theme.textMuted, textAlign: "center" as const, fontSize: TEXT.lead, lineHeight: 21 };
  const action = (label: string, onPress: () => void, testID: string) => (
    <Tap testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.action, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <Text style={{ color: theme.primary, fontSize: TEXT.lead, fontWeight: "600" }}>{label}</Text>
    </Tap>
  );

  return (
    <View style={[styles.root, { backgroundColor: pageColor(theme) }]}>
      <NavBar back={back} title={screenTitle} />
      {Platform.OS !== "web" ? (
        <View style={[styles.center, { paddingBottom: insets.bottom + 24 }]}>
          <Text style={muted}>{t("chats.native")}</Text>
          {action(t("chats.open"), () => void Linking.openURL(effectiveFrameUrl), "chats-open-browser")}
        </View>
      ) : state === "choose_workspace" ? (
        <View style={[styles.center, { paddingBottom: insets.bottom + 24 }]}>
          <Text style={muted}>{t("chats.choose_workspace")}</Text>
          {action(t("chats.choose_workspace_action"), () => router.push("/workspaces"), "chats-choose-workspace")}
        </View>
      ) : state === "offline" ? (
        <View style={[styles.center, { paddingBottom: insets.bottom + 24 }]}>
          <Text accessibilityLiveRegion="polite" style={muted}>{t("chats.offline")}</Text>
        </View>
      ) : (
        <View
          style={[styles.frameWrap, { paddingBottom: insets.bottom }]}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            const next = { width: Math.round(width), height: Math.round(height - insets.bottom) };
            setViewport((old) => (old && old.width === next.width && old.height === next.height ? old : next));
          }}
        >
          <iframe
            key={iframeKey}
            ref={iframeRef}
            src={iframeSrc}
            title={screenTitle}
            sandbox={FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            allow={effectiveFrameOrigin && MESSAGING_ORIGINS.has(effectiveFrameOrigin) ? "clipboard-write; microphone" : "clipboard-write"}
            onLoad={() => setLoaded(true)}
            style={{ flex: 1, width: "100%", height: "100%", minHeight: 0, border: 0, display: "block", backgroundColor: "transparent" }}
          />
          {state === "loading" || state === "timeout" ? (
            <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: pageColor(theme) }]}>
              {state === "loading" ? (
                <>
                  <ActivityIndicator color={theme.textMuted} />
                  <Text accessibilityLiveRegion="polite" style={muted}>{t("chats.loading")}</Text>
                </>
              ) : (
                <>
                  <Text accessibilityRole="alert" style={muted}>{t("chats.timeout")}</Text>
                  {action(t("chats.retry"), () => setAttempt((n) => n + 1), "chats-retry")}
                </>
              )}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  frameWrap: { flex: 1, minHeight: 0, overflow: "hidden" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 },
  action: { paddingHorizontal: 18, paddingVertical: 12, borderRadius: RADIUS.lg, borderWidth: 1 },
});
