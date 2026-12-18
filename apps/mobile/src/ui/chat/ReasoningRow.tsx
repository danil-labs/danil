import { RADIUS, TEXT } from "@danil/design";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { reasoningRowPresentation } from "../../lib/activityLabels";
import { lang, t } from "../../lib/i18n";
import type { Line } from "../../lib/steps";
import { Icon } from "../Icon";
import { useTheme } from "../theme";
import { ActivityCaption, ActivityDots } from "./ActivityIndicator";
import { AnimatedChevron } from "./AnimatedChevron";
import { Markdown } from "./Markdown";

/**
 * Lo que el agente pensó en el turno, plegado dentro del carril de actividad:
 * mismo lenguaje y jerarquía que `Reasoning.tsx` en web (chevron a la izquierda,
 * titular explícito cuando existe, duración discreta y cuerpo renderizado en Markdown).
 * @layer molecule — Razonamiento del turno, plegado en el carril de actividad.
 */
export const ReasoningRow = memo(function ReasoningRow({
  line,
  open,
  onToggle,
  compact = false,
}: {
  line: Extract<Line, { kind: "reasoning" }>;
  open: boolean;
  onToggle: (key: string) => void;
  compact?: boolean;
}) {
  const theme = useTheme();
  const presentation = useMemo(
    () =>
      reasoningRowPresentation(line.text, line.live, line.durationMs, lang, {
        row: t("chat.reasoning.row"),
        rowDuration: (duration) => t("chat.reasoning.row_duration", { duration }),
        thinking: t("chat.reasoning.thinking"),
      }),
    [line.text, line.live, line.durationMs],
  );

  return (
    <View style={styles.root}>
      <Pressable
        testID="reasoning"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={
          presentation.durationBadge ? `${presentation.label} · ${presentation.durationBadge}` : presentation.label
        }
        onPress={() => onToggle(line.key)}
        style={({ pressed }) => [compact ? styles.compactHead : styles.head, pressed ? { backgroundColor: theme.muted } : null]}
      >
        <AnimatedChevron open={open} size={12} color={theme.textMuted} />
        <View style={styles.icon}>
          {line.live ? <ActivityDots active size={14} /> : <Icon name="brain" size={14} color={theme.textMuted} />}
        </View>
        {line.live ? (
          <ActivityCaption
            active
            thinking={presentation.isGenericThinking}
            text={presentation.label}
            numberOfLines={1}
            style={styles.label}
          />
        ) : (
          <Text numberOfLines={1} style={[styles.label, { color: theme.text }]}>
            {presentation.label}
          </Text>
        )}
        {presentation.durationBadge ? (
          <Text style={[styles.duration, { color: theme.textMuted }]}>{`· ${presentation.durationBadge}`}</Text>
        ) : null}
      </Pressable>
      {open ? (
        <View style={[styles.body, { borderLeftColor: theme.border }]}>
          <Markdown text={line.text} streaming={line.live} size={TEXT.ui} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { alignSelf: "stretch" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: RADIUS.lg,
  },
  compactHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 2,
    paddingVertical: 3,
    borderRadius: RADIUS.md,
  },
  icon: { width: 14, height: 14, alignItems: "center", justifyContent: "center" },
  label: { flexShrink: 1, fontSize: TEXT.ui, lineHeight: 18, fontWeight: "500", textAlign: "left" },
  duration: { flexShrink: 0, fontSize: TEXT.label, fontVariant: ["tabular-nums"] },
  body: {
    marginTop: 4,
    marginBottom: 8,
    marginLeft: 18,
    paddingLeft: 10,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
});
