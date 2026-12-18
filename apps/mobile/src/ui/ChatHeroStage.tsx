import { RADIUS, TEXT } from "@danil/design";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { RADIUS_FULL, useTheme } from "./theme";

/**
 * Shared centered hero stage used by both Nueva tarea (`(home)/index.tsx`) and
 * Agent screens (`agent/[workspace]/[name].tsx`): rounded center emblem badge,
 * title, optional compact subtitle pill, and optional concise 2-line blurb.
 * @layer molecule — Escenario centrado de inicio de una tarea o un agente: emblema, título y texto.
 */
export function ChatHeroStage({
  testID,
  badge,
  title,
  subtitle,
  onSubtitlePress,
  description,
  onDescriptionPress,
  compact = false,
  topNotice,
}: {
  testID?: string;
  badge: ReactNode;
  title: string;
  subtitle?: string | null;
  onSubtitlePress?: () => void;
  description?: string | null;
  onDescriptionPress?: () => void;
  compact?: boolean;
  topNotice?: ReactNode;
}) {
  const theme = useTheme();

  return (
    <View style={[compact ? styles.compactStage : styles.hero]} testID={testID}>
      {topNotice}
      <View style={[styles.heroCenter, compact ? styles.heroCenterCompact : null]}>
        <View style={[styles.badge, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {badge}
        </View>
        <Text numberOfLines={2} style={[styles.title, compact ? styles.titleCompact : null, { color: theme.text }]}>
          {title}
        </Text>
        {subtitle ? (
          onSubtitlePress ? (
            <Pressable
              accessibilityRole="button"
              onPress={onSubtitlePress}
              style={({ pressed }) => [styles.subtitlePill, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Text numberOfLines={1} style={[styles.subtitleText, { color: theme.textMuted }]}>
                {subtitle}
              </Text>
            </Pressable>
          ) : (
            <Text numberOfLines={1} style={[styles.subtitleText, { color: theme.textMuted }]}>
              {subtitle}
            </Text>
          )
        ) : null}
        {description ? (
          onDescriptionPress ? (
            <Pressable
              testID="hero-description-toggle"
              accessibilityRole="button"
              onPress={onDescriptionPress}
              style={({ pressed }) => [styles.descriptionWrap, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Text numberOfLines={2} style={[styles.descriptionText, { color: theme.textMuted }]}>
                {description}
              </Text>
            </Pressable>
          ) : (
            <Text numberOfLines={2} style={[styles.descriptionText, { color: theme.textMuted }]}>
              {description}
            </Text>
          )
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  compactStage: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
  },
  heroCenter: {
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingBottom: 24,
  },
  heroCenterCompact: {
    paddingBottom: 4,
    gap: 8,
  },
  badge: {
    width: 58,
    height: 58,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 24,
    fontWeight: "600",
    letterSpacing: -0.4,
    textAlign: "center",
  },
  titleCompact: {
    fontSize: 20,
  },
  subtitlePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS_FULL,
  },
  subtitleText: {
    fontSize: TEXT.ui,
    textAlign: "center",
  },
  descriptionWrap: {
    maxWidth: 320,
    paddingHorizontal: 8,
  },
  descriptionText: {
    fontSize: TEXT.ui,
    lineHeight: 19,
    textAlign: "center",
  },
});
