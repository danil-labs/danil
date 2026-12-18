import { STATUS_LABELS, TEXT } from "@danil/design";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { formatDurationFor, presentMobileActivity, runningLabelFor } from "../../lib/activityLabels";
import { lang } from "../../lib/i18n";
import { type WorkRun, elapsed, runningStep, statusCommandMark, statusNamesStep } from "../../lib/steps";
import { ToolBrandMark } from "../BrandMark";
import { RADIUS_FULL, useTheme } from "../theme";
import { ActivityCaption, ActivityDots } from "./ActivityIndicator";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/**
 * Qué corre y cuánto lleva, con el mismo indicador orbital y narración del escritorio.
 * @layer molecule — Qué corre en el turno y cuánto lleva.
 */
export function TurnStatus({
  run,
  since,
  waiting,
  rowsVisible = false,
  fallbackLabel,
  noSpace,
}: {
  run: WorkRun | undefined;
  since: number | null;
  waiting: boolean;
  rowsVisible?: boolean;
  fallbackLabel?: string;
  /** La máquina no tiene disco (`storage_status.level` = `full`): se dice en lugar del indicador. */
  noSpace?: string | null;
}) {
  const theme = useTheme();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (since === null || waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since, waiting]);

  if (noSpace) {
    return (
      <View style={styles.status} accessibilityRole="alert" testID="turn-status-no-space">
        <View style={[styles.dot, { backgroundColor: theme.error }]} />
        <Text style={[styles.statusText, { flexShrink: 1, color: theme.textMuted }]}>{noSpace}</Text>
      </View>
    );
  }

  if (waiting) {
    return (
      <View style={styles.status} accessibilityRole="text" testID="turn-status">
        <View style={[styles.dot, { backgroundColor: theme.approving }]} />
        <Text numberOfLines={1} style={[styles.statusText, { color: theme.textMuted }]}>
          {STATUS_LABELS[lang].approving}
        </Text>
      </View>
    );
  }

  const step = runningStep(run);
  const label = step ? runningLabelFor(step, lang) : null;
  const subject = rowsVisible && step && label?.subject && statusNamesStep(step, rowsVisible) ? label.subject : null;
  const mark = step && subject ? statusCommandMark(step, rowsVisible) : null;
  const presentation = presentMobileActivity(
    { steps: run?.steps ?? [], latest: run?.latest, reasoning: run?.reasoning, paused: false, fallbackLabel },
    lang,
  );
  const activeCaption = rowsVisible && label ? `${label.origin ? `${label.origin.label} · ` : ""}${label.verb}` : presentation.label;

  return (
    <View style={styles.status} accessibilityRole="text" testID="turn-status">
      <ActivityDots active size={15} />
      <ActivityCaption
        active
        thinking={!rowsVisible && presentation.isGenericThinking}
        text={activeCaption}
        style={{ flexShrink: subject ? 0 : 1 }}
      />
      {mark ? (
        <View style={styles.icon} accessible accessibilityRole="image" accessibilityLabel={mark.label}>
          <ToolBrandMark server={mark.mark} size={14} color={theme.textMuted} />
        </View>
      ) : null}
      {subject ? (
        <Text numberOfLines={1} style={[styles.mono, { flexShrink: 1, color: theme.textMuted }]}>
          {subject}
        </Text>
      ) : null}
      {since !== null ? (
        <Text style={[styles.duration, { color: theme.textMuted }]}>
          {`· ${formatDurationFor(elapsed(since, Math.max(now, Date.now())), lang)}`}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingVertical: 6 },
  dot: { width: 7, height: 7, borderRadius: RADIUS_FULL },
  statusText: { fontSize: TEXT.ui, lineHeight: 18 },
  icon: { width: 14, height: 14 },
  mono: { fontFamily: MONO, fontSize: TEXT.label, lineHeight: 17 },
  duration: { flexShrink: 0, fontSize: TEXT.label, fontVariant: ["tabular-nums"] },
});
