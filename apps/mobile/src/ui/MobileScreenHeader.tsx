import type { ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "./Icon";
import { useTheme } from "./theme";

/**
 * Shared minimal transparent 2-button mobile header used across Home, Task,
 * and Agent screens:
 * - Left: bare `=` drawer icon (or back arrow)
 * - Right: custom bare slot (typically `HeaderToolsDial`)
 * @layer molecule — Cabecera mínima de dos botones de Inicio, tarea y agente.
 */
export function MobileScreenHeader({
  testID,
  leftTestID,
  leftIcon = "menu",
  leftLabel,
  onLeftPress,
  right,
}: {
  testID?: string;
  leftTestID?: string;
  leftIcon?: IconName;
  leftLabel: string;
  onLeftPress: () => void;
  right?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View testID={testID} style={[styles.wrap, { paddingTop: insets.top + 8 }]}>
      <Pressable
        testID={leftTestID}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={leftLabel}
        style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.5 : 1 }]}
        onPress={() => {
          Keyboard.dismiss();
          onLeftPress();
        }}
      >
        <Icon name={leftIcon} size={22} color={theme.text} />
      </Pressable>

      {right ?? <View style={styles.iconBtn} />}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingBottom: 6,
    zIndex: 50,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
});
