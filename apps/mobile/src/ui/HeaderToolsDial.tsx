import { TEXT } from "@terminus/design";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { t } from "../lib/i18n";
import { Icon, type IconName } from "./Icon";
import { useTheme } from "./theme";

const SPRING = { damping: 18, stiffness: 280, mass: 0.75 } as const;
const ITEM_STEP = 48;

export type HeaderDialAction = {
  id: string;
  testID?: string;
  icon: IconName;
  label: string;
  badge?: number;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * Right-hand header speed-dial:
 *   - Bare icon trigger (`[⊞]` ↔ `[✕]`) inside a full 44×44 transparent hit area.
 *   - When open, fades in a soft blurred veil over the chat so the 3 bare vertical
 *     icons (`[🔍]`, `[⑂]`, `[📁]`) stay 100% legible without any boxes or fills.
 */
export function HeaderToolsDial({
  actions,
  testID = "header-tools-dial",
}: {
  actions: readonly HeaderDialAction[];
  testID?: string;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [veilMounted, setVeilMounted] = useState(false);
  const triggerProgress = useSharedValue(0);
  const veilOpacity = useSharedValue(0);

  useEffect(() => {
    triggerProgress.value = withSpring(open ? 1 : 0, SPRING);
    if (open) {
      setVeilMounted(true);
      veilOpacity.value = withTiming(1, { duration: 180 });
    } else {
      veilOpacity.value = withTiming(0, { duration: 150 }, (finished) => {
        if (finished) runOnJS(setVeilMounted)(false);
      });
    }
  }, [open, triggerProgress, veilOpacity]);

  const toggle = () => {
    if (Platform.OS !== "web") {
      void Haptics.selectionAsync().catch(() => {});
    }
    setOpen((prev) => !prev);
  };

  const close = () => setOpen(false);

  const triggerIconStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${interpolate(triggerProgress.value, [0, 1], [0, 90])}deg` }],
  }));

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: veilOpacity.value,
  }));

  const veilColor = theme.dark ? "rgba(12, 12, 14, 0.72)" : "rgba(250, 250, 248, 0.78)";

  return (
    <View style={styles.anchor} pointerEvents="box-none">
      {veilMounted ? (
        <Animated.View
          pointerEvents={open ? "auto" : "none"}
          style={[
            styles.blurVeil,
            scrimStyle,
            { backgroundColor: veilColor },
            Platform.OS === "web"
              ? ({ backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" } as object)
              : null,
          ]}
        >
          <Pressable
            testID="header-tools-backdrop"
            accessibilityRole="button"
            accessibilityLabel={t("task.tools.close_menu")}
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}

      <Pressable
        testID={testID}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={open ? t("task.tools.close_menu") : t("task.tools.open_menu")}
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        style={({ pressed }) => [styles.triggerBtn, { opacity: pressed ? 0.5 : 1 }]}
      >
        <Animated.View style={triggerIconStyle}>
          <Icon name={open ? "x" : "layout-grid"} size={22} color={theme.text} />
        </Animated.View>
      </Pressable>

      <View style={styles.stack} pointerEvents={open ? "box-none" : "none"}>
        {actions.map((action, index) => (
          <DialFloatingItem
            key={action.id}
            action={action}
            index={index}
            open={open}
            onSelect={() => {
              close();
              action.onPress();
            }}
          />
        ))}
      </View>
    </View>
  );
}

function DialFloatingItem({
  action,
  index,
  open,
  onSelect,
}: {
  action: HeaderDialAction;
  index: number;
  open: boolean;
  onSelect: () => void;
}) {
  const theme = useTheme();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (open) {
      progress.value = withDelay(index * 42, withSpring(1, SPRING));
    } else {
      progress.value = withDelay((2 - index) * 20, withTiming(0, { duration: 130 }));
    }
  }, [open, index, progress]);

  const animatedStyle = useAnimatedStyle(() => {
    const targetY = index * ITEM_STEP;
    return {
      opacity: progress.value,
      transform: [
        { translateY: interpolate(progress.value, [0, 1], [-44, targetY]) },
        { scale: interpolate(progress.value, [0, 1], [0.72, 1]) },
      ],
    };
  });

  return (
    <Animated.View style={[styles.itemWrap, animatedStyle]} pointerEvents={open ? "auto" : "none"}>
      <Pressable
        testID={action.testID}
        hitSlop={6}
        disabled={action.disabled}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ selected: action.active, disabled: action.disabled }}
        onPress={onSelect}
        style={({ pressed }) => [
          styles.itemBtn,
          { opacity: action.disabled ? 0.35 : pressed ? 0.5 : 1 },
        ]}
      >
        <Icon
          name={action.icon}
          size={21}
          color={action.active ? theme.primary : theme.text}
        />
        {action.badge && action.badge > 0 ? (
          <View style={[styles.badge, { backgroundColor: theme.text, borderColor: theme.bg }]}>
            <Text style={[styles.badgeText, { color: theme.onPrimary }]}>
              {action.badge > 9 ? "9+" : action.badge}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "relative",
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 50,
  },
  blurVeil:
    Platform.OS === "web"
      ? ({ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 } as object)
      : {
          position: "absolute",
          top: -1200,
          left: -1200,
          right: -1200,
          bottom: -1200,
          zIndex: 40,
        },
  triggerBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 70,
  },
  stack: {
    position: "absolute",
    top: 48,
    right: 0,
    width: 44,
    alignItems: "center",
    zIndex: 60,
  },
  itemWrap: {
    position: "absolute",
    top: 0,
    right: 0,
  },
  itemBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 3,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: TEXT["2xs"],
    fontWeight: "700",
  },
});
