import { readCompatStorage, removeCompatStorage, writeCompatStorage } from "../../../../packages/ui/src/lib/legacyCompat.ts";
import { ALPHA_DEMO, ALPHA_ORDINARY, WEB_BASE } from "../lib/alpha-mode";
import { CustomizationProvider } from "../lib/customization";
import { InboxProvider } from "../lib/inbox";
import { Stack, router, usePathname } from "expo-router";
import { useEffect, useRef } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Platform } from "react-native";
import { AccountProvider, useAccount } from "../lib/account";
import { authRedirectTarget, resolveMobileDeepLink, sanitizeMobileDeepLink } from "../lib/authGuard";
import { BRIDGE_WITHOUT_ACCOUNT } from "../lib/bridge";
import { SIGNED_OUT } from "../lib/edge-account";
import { MachinesProvider, useMachines } from "../lib/machines";
import { selectWordOnDoubleTap } from "../lib/selection";
import { t, w } from "../lib/i18n";
import { hydrate as hydrateTaskQueue } from "../lib/taskQueue";
import { pinToVisibleArea } from "../lib/viewport";
import { WorkspacesProvider } from "../lib/workspaces";
import { ActivityNotice } from "../ui/ActivityNotice";
import { ApprovalLink } from "../ui/ApprovalLink";
import { RootErrorBoundary } from "../ui/RootErrorBoundary";
import { StorageNotice } from "../ui/StorageNotice";
import { NoticeStack } from "../ui/NoticeStack";
import { UpdateNotice } from "../ui/UpdateNotice";
import { useTheme } from "../ui/theme";

// Cierra la ventana del navegador del inicio de sesión si vuelve aquí (solo hace algo en web).
selectWordOnDoubleTap();

const MOBILE_BASE = `${WEB_BASE.replace(/\/+$/, "")}/m`;

function AuthGate() {
  const pathname = usePathname();
  const { ready: accountReady, session } = useAccount();
  const { ready: machinesReady, pairing } = useMachines();
  const bridgeOnly = BRIDGE_WITHOUT_ACCOUNT && Boolean(pairing);
  const consumedSearch = useRef<string | null>(null);
  const target = authRedirectTarget({
    pathname,
    accountReady,
    machinesReady,
    hasSession: Boolean(session),
    bridgeOnly,
    demo: ALPHA_DEMO,
  });

  useEffect(() => {
    if (!target) return;
    if (Platform.OS === "web" && typeof window !== "undefined" && !window.location.pathname.endsWith("/signin")) {
      try {
        if (readCompatStorage(window.sessionStorage, SIGNED_OUT) === "1") {
          removeCompatStorage(window.sessionStorage, "danil.web.return");
        } else {
          const returnTo = sanitizeMobileDeepLink(`${window.location.pathname}${window.location.search}`, MOBILE_BASE);
          if (returnTo) writeCompatStorage(window.sessionStorage, "danil.web.return", returnTo);
        }
      } catch {
        // Ignore storage errors in restricted web contexts.
      }
    }
    router.replace(target);
  }, [target, pathname]);

  // En el navegador, una ruta del teléfono que abrió la web o un aviso push llega como `?to=`,
  // o vuelve tras iniciar sesión en `danil.web.return`. Se coordina aquí para no competir con `/signin`.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const search = window.location.search;
    let savedReturn: string | null = null;
    try {
      savedReturn = readCompatStorage(window.sessionStorage, "danil.web.return");
    } catch {
      savedReturn = null;
    }
    const action = resolveMobileDeepLink({
      pathname,
      search,
      savedReturn,
      mobileBase: MOBILE_BASE,
      accountReady,
      machinesReady,
      hasSession: Boolean(session),
      bridgeOnly,
      demo: ALPHA_DEMO,
    });
    if (!action) return;
    if (action.kind === "save") {
      try {
        writeCompatStorage(window.sessionStorage, "danil.web.return", action.target);
      } catch {
        // Ignore storage errors in restricted web contexts.
      }
      return;
    }
    if (search && consumedSearch.current === search) return;
    if (search) consumedSearch.current = search;
    if (action.clearSaved) {
      try {
        removeCompatStorage(window.sessionStorage, "danil.web.return");
      } catch {
        // Ignore storage errors in restricted web contexts.
      }
    }
    router.replace(action.target as never);
  }, [pathname, accountReady, machinesReady, session, bridgeOnly]);

  return null;
}

export default function RootLayout() {
  const theme = useTheme();
  const pathname = usePathname();


  // El stack real conserva el modo explícito también al recargar sus rutas.
  useEffect(() => {
    if (!ALPHA_DEMO || Platform.OS !== "web") return;
    const url = new URL(window.location.href);
    url.searchParams.set("demo", "1");
    if (ALPHA_ORDINARY) url.searchParams.set("ordinary", "1");
    window.history.replaceState(window.history.state, "", url);
  }, [pathname]);

  // En el navegador el teclado no achica la página: sin esto se lleva la barra de arriba.
  useEffect(pinToVisibleArea, []);

  // La cola de archivar/finalizar/borrar vive en disco: se recupera al abrir.
  useEffect(() => { void hydrateTaskQueue(); }, []);

  return (
    <RootErrorBoundary
      theme={theme}
      resetKey={pathname}
      onGoHome={() => router.replace("/")}
      fallbackHomeHref={`${MOBILE_BASE}/`}
    >
    <GestureHandlerRootView style={{ flex: 1 }}>
    <AccountProvider>
    <MachinesProvider>
      <WorkspacesProvider>
      <CustomizationProvider>
      <InboxProvider>
        <AuthGate />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.surface },
            headerTintColor: theme.text,
            contentStyle: { backgroundColor: theme.dark ? theme.bg : theme.muted },
            headerBackButtonDisplayMode: "minimal",
          }}
        >
          <Stack.Screen name="(home)" options={{ headerShown: false }} />
          <Stack.Screen name="workspaces" options={{ headerShown: false }} />
          <Stack.Screen name="task/[host]/[workspace]/[folder]/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="agent/[workspace]/[name]" options={{ headerShown: false }} />
          <Stack.Screen name="project/[workspace]/[id]" options={{ headerShown: false }} />
          <Stack.Screen
            name="filter"
            options={{ presentation: "formSheet", sheetAllowedDetents: [0.6, 0.95], sheetGrabberVisible: true, title: w("shell.sidebar.view.trigger") }}
          />
          <Stack.Screen
            name="agents"
            options={{ presentation: "formSheet", sheetAllowedDetents: [0.5, 0.95], sheetGrabberVisible: true, title: t("drawer.bots") }}
          />
          <Stack.Screen
            name="preview"
            options={Platform.OS === "web" ? { presentation: "transparentModal", headerShown: false, contentStyle: { backgroundColor: "transparent" }, animation: "none" } : { presentation: "formSheet", sheetAllowedDetents: "fitToContents", sheetGrabberVisible: true, headerShown: false, sheetCornerRadius: 18 }}
          />
          <Stack.Screen
            name="task-work"
            options={Platform.OS === "web" ? { presentation: "transparentModal", headerShown: false, contentStyle: { backgroundColor: "transparent" }, animation: "none" } : { presentation: "formSheet", sheetAllowedDetents: [0.5, 0.95], sheetGrabberVisible: true, title: w("chat.work.title") }}
          />
          {/* Listas nativas: cada pantalla apilada pinta su cabecera (`NavBar`), igual en las tres plataformas. */}
          <Stack.Screen name="personalize" options={{ headerShown: false }} />
          <Stack.Screen name="search" options={{ headerShown: false, animation: Platform.OS === "ios" ? "fade" : undefined }} />
          <Stack.Screen name="profile" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
          <Stack.Screen name="inbox" options={{ headerShown: false }} />
          <Stack.Screen name="inbox-thread" options={{ headerShown: false }} />
          <Stack.Screen name="chats" options={{ headerShown: false }} />
          <Stack.Screen name="task-tools" options={{ headerShown: false }} />
          <Stack.Screen name="task-files" options={{ headerShown: false }} />
          {/* El visor de un archivo: entra desde la derecha, desde Archivos o desde el chat. */}
          <Stack.Screen name="file" options={{ headerShown: false }} />
          <Stack.Screen name="activity" options={{ title: t("activity.title") }} />
          <Stack.Screen name="accounts" options={{ title: w("settings.nav.ai_providers") }} />
          <Stack.Screen name="signin" options={{ headerShown: false }} />
        </Stack>
        <ApprovalLink />
        <NoticeStack>
          <ActivityNotice />
          <StorageNotice />
          <UpdateNotice />
        </NoticeStack>
      </InboxProvider>
      </CustomizationProvider>
      </WorkspacesProvider>
    </MachinesProvider>
    </AccountProvider>
    </GestureHandlerRootView>
    </RootErrorBoundary>
  );
}
