import { TEXT } from "@terminus/design";
import { useEffect, useState } from "react";
import { Platform, type StyleProp, StyleSheet, type TextStyle, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { t } from "../../lib/i18n";
import { useTheme } from "../theme";

const THINKING_VERBS = [
  "chat.turn.verb.thinking",
  "chat.turn.verb.pondering",
  "chat.turn.verb.mulling",
  "chat.turn.verb.connecting_dots",
  "chat.turn.verb.ruminating",
  "chat.turn.verb.distilling",
  "chat.turn.verb.polishing",
  "chat.turn.verb.scheming",
  "chat.turn.verb.splitting_hairs",
  "chat.turn.verb.plotting",
  "chat.turn.verb.cooking",
  "chat.turn.verb.kneading",
] as const;

const THINKING_CYCLE_MS = 6000;

/**
 * Extracts a short single-line headline from live reasoning text (matching desktop's
 * live reasoning summary header, e.g. stripping markdown heading/bold markers).
 */
export function reasoningHeadline(text: string): string | null {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const clean = lines[i].replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").replace(/`/g, "").trim();
    if (clean.length >= 4) return clean;
  }
  return null;
}

/**
 * Mobile port of desktop's orbital 3-dot `ActivityIndicator` (`trio` motion):
 * three small crisp dots rotating smoothly around a shared center with staggered pulse.
 */
export function ActivityDots({
  active = true,
  paused = false,
  size = 14,
  color,
}: {
  active?: boolean;
  paused?: boolean;
  size?: number;
  color?: string;
}) {
  const theme = useTheme();
  const dotColor = color ?? (theme.dark ? theme.text : theme.textMuted);
  const spin = useSharedValue(0);
  const pulse0 = useSharedValue(1);
  const pulse1 = useSharedValue(0.65);
  const pulse2 = useSharedValue(0.4);

  const running = active && !paused;

  useEffect(() => {
    if (!running) {
      cancelAnimation(spin);
      cancelAnimation(pulse0);
      cancelAnimation(pulse1);
      cancelAnimation(pulse2);
      return;
    }
    spin.value = 0;
    spin.value = withRepeat(withTiming(360, { duration: 1800, easing: Easing.linear }), -1, false);

    const pulseAnim = (delay: number) =>
      withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 450, easing: Easing.inOut(Easing.ease) }),
            withTiming(0.35, { duration: 450, easing: Easing.inOut(Easing.ease) }),
          ),
          -1,
          false,
        ),
      );
    pulse0.value = pulseAnim(0);
    pulse1.value = pulseAnim(280);
    pulse2.value = pulseAnim(560);

    return () => {
      cancelAnimation(spin);
      cancelAnimation(pulse0);
      cancelAnimation(pulse1);
      cancelAnimation(pulse2);
    };
  }, [running, spin, pulse0, pulse1, pulse2]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spin.value}deg` }],
  }));

  const dot0Style = useAnimatedStyle(() => ({
    opacity: pulse0.value,
    transform: [{ scale: 0.72 + pulse0.value * 0.28 }],
  }));
  const dot1Style = useAnimatedStyle(() => ({
    opacity: pulse1.value,
    transform: [{ scale: 0.72 + pulse1.value * 0.28 }],
  }));
  const dot2Style = useAnimatedStyle(() => ({
    opacity: pulse2.value,
    transform: [{ scale: 0.72 + pulse2.value * 0.28 }],
  }));

  if (!active) return null;

  const dotSize = Math.max(3, Math.round(size * 0.27));
  const radius = (size - dotSize) / 2;
  const center = (size - dotSize) / 2;
  const pos = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return {
      left: center + Math.cos(rad) * radius,
      top: center + Math.sin(rad) * radius,
    };
  };

  return (
    <View style={[styles.slot, { width: size, height: size }]} accessible={false}>
      <Animated.View style={[{ width: size, height: size }, containerStyle]}>
        <Animated.View
          style={[
            styles.dot,
            pos(0),
            { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: dotColor },
            dot0Style,
          ]}
        />
        <Animated.View
          style={[
            styles.dot,
            pos(120),
            { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: dotColor },
            dot1Style,
          ]}
        />
        <Animated.View
          style={[
            styles.dot,
            pos(240),
            { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: dotColor },
            dot2Style,
          ]}
        />
      </Animated.View>
    </View>
  );
}

/**
 * Mobile port of desktop's `ActivityCaption`:
 * - When `active && thinking`: cycles through the 12 localized thinking verbs every 6s
 *   (`Pensando…`, `Cavilando…`, `Atando cabos…`, etc.).
 * - While `active`: applies a calm breathing opacity shimmer matching desktop's live activity feel.
 */
export function ActivityCaption({
  active,
  text,
  thinking = false,
  numberOfLines = 1,
  style,
}: {
  active: boolean;
  text?: string;
  thinking?: boolean;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}) {
  const theme = useTheme();
  const [slot, setSlot] = useState(() => Math.floor(Date.now() / THINKING_CYCLE_MS) % THINKING_VERBS.length);
  const shimmer = useSharedValue(1);

  useEffect(() => {
    if (!active || !thinking) return;
    const sync = () => setSlot(Math.floor(Date.now() / THINKING_CYCLE_MS) % THINKING_VERBS.length);
    sync();
    const timer = setInterval(sync, 1000);
    return () => clearInterval(timer);
  }, [active, thinking]);

  useEffect(() => {
    if (!active) {
      cancelAnimation(shimmer);
      shimmer.value = 1;
      return;
    }
    shimmer.value = 0.58;
    shimmer.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 950, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.55, { duration: 950, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(shimmer);
    };
  }, [active, shimmer]);

  const animatedText = useAnimatedStyle(() => ({
    opacity: active ? shimmer.value : 1,
  }));

  const label = active && thinking ? `${t(THINKING_VERBS[slot])}…` : (text ?? "");

  return (
    <Animated.Text
      numberOfLines={numberOfLines}
      style={[
        styles.caption,
        { color: active ? (theme.dark ? theme.text : theme.textMuted) : theme.textMuted },
        Platform.OS === "web" && active ? styles.captionWeb : null,
        animatedText,
        style,
      ]}
    >
      {label}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  slot: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  dot: {
    position: "absolute",
  },
  caption: {
    fontSize: TEXT.ui,
    lineHeight: 19,
    fontWeight: "500",
    flexShrink: 1,
  },
  captionWeb: {
    letterSpacing: -0.1,
  },
});
