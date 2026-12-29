import { RADIUS, TEXT } from "@danil/design";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { t, w } from "../lib/i18n";
import { DanilWordmark } from "./BrandMark";
import { useTheme } from "./theme";

/**
 * La entrada a Danil sin sesión: la columna de la web (`packages/ui/src/EntryPage.tsx`). Con `onRetry`, identity no
 * contestó: lo dice y ofrece reintentar, y volver a entrar por si la sesión guardada ya no sirve.
 * @layer organism — Pantalla de entrada sin sesión, o sin respuesta de identity.
 */
export function EntryScreen({ onEnter, onRetry }: { onEnter: () => void; onRetry?: () => void | Promise<void> }) {
  const theme = useTheme();
  const [retrying, setRetrying] = useState(false);
  const runRetry = () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    void Promise.resolve(onRetry()).finally(() => setRetrying(false));
  };
  const actions = onRetry
    ? [{ id: "signin-retry", label: w("web.computers.retry"), run: runRetry, main: true, busy: retrying }, { id: "signin-submit", label: t("signin.again"), run: onEnter, main: false, busy: false }]
    : [{ id: "signin-submit", label: w("web.auth.signin"), run: onEnter, main: true, busy: false }];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.page}>
      <View accessibilityRole="header"><DanilWordmark height={44} color={theme.text} /></View>
      <View style={styles.actions}>
        {onRetry ? <Text testID="signin-unavailable" accessibilityRole="alert" style={[styles.note, { color: theme.textMuted }]}>{w("web.platform.unavailable")}</Text> : null}
        {actions.map((action) => (
          <Pressable key={action.id} testID={action.id} accessibilityRole="button" disabled={action.busy} onPress={action.run} style={({ pressed }) => [styles.button, { backgroundColor: action.main ? theme.primary : "transparent", borderColor: action.main ? theme.primary : theme.border, opacity: action.busy ? 0.6 : pressed ? 0.85 : 1 }]}>
            {action.busy ? <ActivityIndicator size="small" color={theme.onPrimary} /> : <Text style={[styles.buttonText, { color: action.main ? theme.onPrimary : theme.text }]}>{action.label}</Text>}
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, width: "100%", maxWidth: 448, alignSelf: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 32, gap: 40 },
  actions: { gap: 12 },
  note: { fontSize: TEXT.lead, lineHeight: 21, marginBottom: 8 },
  button: { minHeight: 44, borderRadius: RADIUS.lg, borderWidth: 1, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: TEXT.lead, fontWeight: "500" },
});
