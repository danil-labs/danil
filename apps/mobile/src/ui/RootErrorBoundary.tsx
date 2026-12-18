import { RADIUS, TEXT, THEMES, type ThemeTokens } from "@danil/design";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Appearance, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { t } from "../lib/i18n";

type Props = {
  children: ReactNode;
  theme?: Partial<ThemeTokens> & { dark?: boolean };
  resetKey?: string | null;
  onGoHome?: () => void;
  fallbackHomeHref?: string;
};

type State = {
  hasError: boolean;
};

function safePalette(theme?: Props["theme"]): ThemeTokens {
  let dark = false;
  if (typeof theme?.dark === "boolean") {
    dark = theme.dark;
  } else {
    try {
      dark = Appearance.getColorScheme() === "dark";
    } catch {
      dark = false;
    }
  }
  const base = dark ? THEMES.dark : THEMES.light;
  if (!theme) return base;
  return {
    ...base,
    bg: theme.bg ?? base.bg,
    surface: theme.surface ?? base.surface,
    muted: theme.muted ?? base.muted,
    border: theme.border ?? base.border,
    text: theme.text ?? base.text,
    textMuted: theme.textMuted ?? base.textMuted,
    primary: theme.primary ?? base.primary,
    onPrimary: theme.onPrimary ?? base.onPrimary,
  };
}

/**
 * Límite de errores de raíz para la app móvil (`/m/`).
 * Evita pantallas en blanco cuando una vista lanza en render; nunca depende de contexto
 * para pintarse y ofrece recuperación directa («Reintentar» e «Ir al inicio»).
 */
export class RootErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[danil-mobile] Unhandled render error:", error, info.componentStack);
  }

  override componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
  };

  private handleGoHome = () => {
    let navigated = false;
    try {
      if (this.props.onGoHome) {
        this.props.onGoHome();
        navigated = true;
      }
    } catch {
      navigated = false;
    }
    if (!navigated && Platform.OS === "web" && typeof window !== "undefined") {
      window.location.assign(this.props.fallbackHomeHref ?? "/m/");
      return;
    }
    this.setState({ hasError: false });
  };

  override render() {
    if (!this.state.hasError) return this.props.children;
    const palette = safePalette(this.props.theme);
    return (
      <View
        testID="root-error-boundary"
        accessibilityRole="alert"
        style={[styles.screen, { backgroundColor: palette.bg }]}
      >
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.title, { color: palette.text }]}>{t("error_boundary.title")}</Text>
          <Text style={[styles.detail, { color: palette.textMuted }]}>{t("error_boundary.detail")}</Text>
          <View style={styles.actions}>
            <Pressable
              testID="error-boundary-retry"
              accessibilityRole="button"
              onPress={this.handleRetry}
              style={[styles.primary, { backgroundColor: palette.primary }]}
            >
              <Text style={[styles.primaryText, { color: palette.onPrimary }]}>{t("error_boundary.retry")}</Text>
            </Pressable>
            <Pressable
              testID="error-boundary-home"
              accessibilityRole="button"
              onPress={this.handleGoHome}
              style={[styles.secondary, { backgroundColor: palette.bg, borderColor: palette.border }]}
            >
              <Text style={[styles.secondaryText, { color: palette.text }]}>{t("error_boundary.home")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingVertical: 22,
    alignItems: "center",
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  detail: {
    fontSize: TEXT.ui,
    lineHeight: 20,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 10,
    marginTop: 8,
  },
  primary: {
    borderRadius: RADIUS.lg,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  primaryText: {
    fontSize: TEXT.ui,
    fontWeight: "600",
  },
  secondary: {
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondaryText: {
    fontSize: TEXT.ui,
    fontWeight: "500",
  },
});
