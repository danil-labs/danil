import { RADIUS, TEXT } from "@danil/design";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { w } from "../lib/i18n";
import { DanilWordmark } from "./BrandMark";
import { useTheme } from "./theme";

/**
 * La entrada a Danil sin sesión: la columna de la web (`packages/ui/src/EntryPage.tsx`).
 * @layer organism — Pantalla de entrada sin sesión.
 */
export function EntryScreen({ onEnter }: { onEnter: () => void }) {
  const theme = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={styles.page}>
      <View accessibilityRole="header"><DanilWordmark height={44} color={theme.text} /></View>
      <Pressable testID="signin-submit" accessibilityRole="button" onPress={onEnter} style={({ pressed }) => [styles.button, { backgroundColor: theme.primary, opacity: pressed ? 0.85 : 1 }]}>
        <Text style={[styles.buttonText, { color: theme.onPrimary }]}>{w("web.auth.signin")}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, width: "100%", maxWidth: 448, alignSelf: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 32, gap: 40 },
  button: { minHeight: 44, borderRadius: RADIUS.lg, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: TEXT.lead, fontWeight: "500" },
});
