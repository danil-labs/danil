import { RADIUS, TEXT } from "@danil/design";
import { memo, useMemo } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatDurationFor, presentMobileActivity, workSummaryFor } from "../../lib/activityLabels";
import { lang, t, w } from "../../lib/i18n";
import { type Line, type Step, type StepRow, type WorkLine, groupSteps, hitOf } from "../../lib/steps";
import { Icon } from "../Icon";
import { useTheme } from "../theme";
import { ActivityCaption, ActivityDots } from "./ActivityIndicator";
import { AnimatedChevron } from "./AnimatedChevron";
import { ReasoningRow } from "./ReasoningRow";
import { TurnStatus } from "./TurnStatus";
import { Marked, WorkRow } from "./WorkRow";
import { WorkSheet } from "./WorkSheet";

export { ReasoningRow, TurnStatus, WorkSheet };

export const formatDuration = (ms: number) => formatDurationFor(ms, lang);
export const workSummary = (steps: readonly Step[], live: boolean) => workSummaryFor(steps, live, lang);

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const NOOP_LAYOUT = () => {};
const INLINE_RAIL_MAX_HEIGHT = 360;

/**
 * El grupo de actividad en el chat, alineado con `TurnActivity.tsx` en web:
 * cabecera compacta con indicador orbital + narración compartida + chevron animado,
 * y un carril vertical plegable con límite de alto y scroll interno para herramientas
 * y razonamientos en orden cronológico.
 * @layer organism — Grupo de actividad del turno con cabecera y pasos.
 */
export const WorkGroup = memo(function WorkGroup({
  line,
  needle,
  paused,
  onOpen,
  expanded,
  onToggle,
  fallbackLabel,
}: {
  line: WorkLine;
  needle: string;
  paused: boolean;
  onOpen: (line: WorkLine, at: number, find: string | null) => void;
  expanded: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Último rótulo concreto retenido por ejecución (solo para el grupo en curso). */
  fallbackLabel?: string;
}) {
  const theme = useTheme();
  const open = expanded.has(line.key);
  const live = line.live;
  const presentation = useMemo(() => {
    if (!live) return null;
    const reasoning = line.activity.flatMap((part) => (part.kind === "reasoning" ? [part] : []));
    return presentMobileActivity(
      { steps: line.steps, latest: line.latest, reasoning, paused, fallbackLabel },
      lang,
    );
  }, [live, line.steps, line.latest, line.activity, paused, fallbackLabel]);

  const toggleRow = (id: string) => onToggle(`${line.key}:${id}`);
  const summary = useMemo(
    () => workSummaryFor(line.steps, Boolean(presentation?.animate), lang) || t("chat.reasoning.row"),
    [line.steps, presentation?.animate],
  );
  const rows = useMemo(
    () =>
      open
        ? line.activity.flatMap<Extract<Line, { kind: "reasoning" }> | { kind: "tool"; row: StepRow }>((part) =>
            part.kind === "reasoning" ? [part] : groupSteps(part.steps).map((row) => ({ kind: "tool" as const, row })),
          )
        : [],
    [open, line.activity],
  );
  const hit = needle ? hitOf(line, needle) : null;
  const duration = !live && line.durationMs !== null ? formatDurationFor(line.durationMs, lang) : null;
  const headerLabel = presentation ? presentation.label : summary;
  const spinning = Boolean(presentation?.animate);

  return (
    <View style={styles.group}>
      <Pressable
        testID="work-group"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={duration ? `${headerLabel}, ${w("chat.work.duration", { duration })}` : headerLabel}
        onPress={() => onToggle(line.key)}
        style={({ pressed }) => [styles.head, pressed ? { backgroundColor: theme.muted } : null]}
      >
        {live ? <ActivityDots active paused={paused} size={15} /> : null}
        {presentation ? (
          <ActivityCaption
            active={spinning}
            text={presentation.label}
            thinking={presentation.isGenericThinking}
            numberOfLines={2}
            style={styles.summary}
          />
        ) : (
          <Text numberOfLines={2} style={[styles.summary, { color: theme.textMuted }]}>
            {summary}
          </Text>
        )}
        {duration ? <Text style={[styles.duration, { color: theme.textMuted }]}>{`· ${duration}`}</Text> : null}
        <AnimatedChevron open={open} size={13} color={theme.textMuted} />
      </Pressable>
      {open ? (
        <ScrollView
          nestedScrollEnabled
          style={[styles.inlineRail, { borderLeftColor: theme.border }]}
          contentContainerStyle={styles.inlineRailContent}
        >
          {rows.map((part, idx) => {
            if (part.kind === "reasoning") {
              const reasoningActive =
                part.live &&
                spinning &&
                idx === rows.length - 1 &&
                !line.steps.some((step) => step.running);
              return (
                <ReasoningRow
                  key={part.key}
                  line={{ ...part, live: reasoningActive }}
                  open={expanded.has(`${line.key}:${part.key}`)}
                  onToggle={toggleRow}
                  compact
                />
              );
            }
            const row = part.row;
            const first = row.steps[0];
            const rowId = `${row.kind}:${first.target ?? first.name}:${idx}`;
            return (
              <WorkRow
                key={rowId}
                id={rowId}
                row={row}
                open={expanded.has(`${line.key}:${rowId}`)}
                full={expanded.has(`${line.key}:${rowId}\nfull`)}
                needle={needle}
                onToggle={toggleRow}
                onLayout={NOOP_LAYOUT}
                theme={theme}
                compact
                active={live}
              />
            );
          })}
          {line.steps.length > 0 || line.hits.length > 0 ? (
            <Pressable
              testID="work-details"
              accessibilityRole="button"
              onPress={() => onOpen(line, line.at, null)}
              style={({ pressed }) => [styles.detailsBtn, pressed ? { backgroundColor: theme.muted } : null]}
            >
              <Text style={[styles.detailsText, { color: theme.textMuted }]}>{t("chat.work.details")}</Text>
              <Icon name="chevron-right" size={12} color={theme.textMuted} />
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}
      {hit ? (
        <Pressable
          accessibilityRole="button"
          testID="work-hit"
          onPress={() => onOpen(line, hit.at, needle)}
          style={styles.hit}
        >
          <Text numberOfLines={1} style={[styles.mono, { color: theme.textMuted }]}>
            <Marked
              text={hit.text.split("\n").find((part) => part.toLowerCase().includes(needle)) ?? hit.text}
              needle={needle}
              theme={theme}
            />
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  group: { alignSelf: "stretch" },
  head: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 36,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: RADIUS.lg,
  },
  inlineRail: {
    maxHeight: INLINE_RAIL_MAX_HEIGHT,
    marginLeft: 7,
    paddingLeft: 10,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  inlineRailContent: {
    gap: 2,
    paddingBottom: 4,
  },
  summary: { flexShrink: 1, fontSize: TEXT.ui, lineHeight: 19, fontWeight: "500", textAlign: "left" },
  duration: { flexShrink: 0, fontSize: TEXT.label, fontVariant: ["tabular-nums"] },
  detailsBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 30,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: RADIUS.md,
  },
  detailsText: { fontSize: TEXT.label, lineHeight: 16, fontWeight: "500" },
  hit: { minHeight: 32, paddingLeft: 24, paddingRight: 4, paddingBottom: 8, paddingTop: 4 },
  mono: { fontFamily: MONO, fontSize: TEXT.label, lineHeight: 17 },
});
