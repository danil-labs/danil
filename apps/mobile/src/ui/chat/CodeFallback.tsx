import { RADIUS, TEXT } from "@danil/design";
import { Platform, StyleSheet, Text } from "react-native";
import { useTheme } from "../theme";

/**
 * El texto del diagrama tal cual, cuando no se puede dibujar (terminus-workspace#155).
 * @layer atom — Texto de un diagrama cuando no se puede dibujar.
 */
export function CodeFallback({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Text selectable style={[styles.mono, { color: theme.text, backgroundColor: theme.muted }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  mono: { fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }), fontSize: TEXT.label, lineHeight: 18, padding: 10, borderRadius: RADIUS.lg },
});
