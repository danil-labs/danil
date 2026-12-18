import { Platform, Pressable, StyleSheet } from "react-native";
import { Icon } from "./Icon";
import { RADIUS_FULL, useTheme } from "./theme";

/** @layer atom — Evita que en web el toque robe el foco del `<textarea>` y colapse el teclado virtual antes del clic. */
export const WEB_TAP_GUARD: Record<string, unknown> = Platform.OS === "web"
  ? { onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() }
  : {};

/** @layer atom — El botón redondo de mandar del cuadro de escribir; con `stop`, el de detener el turno (cuadro sobre el color del texto). */
export function SendButton({ disabled = false, onPress, label, testID, stop = false }: { disabled?: boolean; onPress: () => void; label: string; testID?: string; stop?: boolean }) {
  const theme = useTheme();
  return <Pressable testID={testID ?? (stop ? "stop" : "send")} hitSlop={6} disabled={disabled} onPress={onPress} {...(stop ? {} : WEB_TAP_GUARD)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} style={[styles.button, { backgroundColor: stop ? theme.text : theme.primary, opacity: disabled ? 0.4 : 1 }]}>
    {stop ? <Icon name="square" size={11} color={theme.bg} fill={theme.bg} /> : <Icon name="arrow-up" size={17} color={theme.onPrimary} strokeWidth={2.5} />}
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { width: 34, height: 34, borderRadius: RADIUS_FULL, alignItems: "center", justifyContent: "center" },
});
