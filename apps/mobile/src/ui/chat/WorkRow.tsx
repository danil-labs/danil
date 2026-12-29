import { cancelKey } from "@danil/chat";
import { RADIUS, TEXT } from "@danil/design";
import { type ReactNode, memo } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { rowLabelFor, sameStepRow } from "../../lib/activityLabels";
import { lang, w } from "../../lib/i18n";
import { type StepRow, opensBody, rowAccessibilityLabel, showsVerb } from "../../lib/steps";
import { ToolBrandMark } from "../BrandMark";
import { Icon, type IconName } from "../Icon";
import type { Theme } from "../theme";
import { AnimatedChevron } from "./AnimatedChevron";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const STEP_ICON: Record<StepRow["kind"], IconName> = {
  read: "file-text",
  search: "search",
  edit: "file-pen-line",
  run: "square-terminal",
  web: "globe",
  plan: "list-checks",
  other: "wrench",
  permission: "shield-check",
};

const isLongBody = (text: string) => text.split("\n").length > 6 || text.length > 260;

/**
 * Un texto con lo buscado resaltado: `text` sobre `userBubble` es el par que da contraste en los dos temas.
 * @layer atom — Texto con lo buscado resaltado.
 */
export function Marked({ text, needle, theme }: { text: string; needle: string; theme: Theme }) {
  if (!needle) return text;
  const lower = text.toLowerCase();
  const out: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    out.push(text.slice(from, at));
    out.push(
      <Text key={at} style={{ backgroundColor: theme.userBubble, color: theme.text }}>
        {text.slice(at, at + needle.length)}
      </Text>,
    );
    from = at + needle.length;
  }
  out.push(text.slice(from));
  return out;
}

/** @layer molecule — Un paso de la actividad del turno. */
export const WorkRow = memo(
  function WorkRow({
    row,
    id,
    open,
    full,
    needle,
    onToggle,
    onLayout,
    theme,
    compact = false,
    active = true,
  }: {
    row: StepRow;
    id: string;
    open: boolean;
    full: boolean;
    needle: string;
    onToggle: (id: string) => void;
    onLayout: (id: string, y: number) => void;
    theme: Theme;
    compact?: boolean;
    active?: boolean;
  }) {
    const { verb, subject, narrated, origin, command } = rowLabelFor(row, lang, active);
    const cancel = row.steps.length === 1 ? row.steps[0].cancel : undefined;
    const failed = !cancel && row.steps.some((step) => step.ok === false);
    const outcome = cancel ? w(cancelKey(cancel)) : failed ? w("chat.timeline.failed") : undefined;
    const running = active && row.steps.some((step) => step.running);
    const canOpen = opensBody(row);
    const a11y = rowAccessibilityLabel(row, narrated ?? verb, command?.label, outcome);
    const target = row.steps[0].target ?? "";
    const long = isLongBody(target);
    const rowStyle = compact ? styles.compactRow : [styles.row, { borderBottomColor: theme.border }];
    // Igual que `Timeline.tsx` en web: si existe narración humana, muestra esa frase;
    // en comandos (`run`) conserva el comando resumido en mono a su lado.
    const showSubject = narrated ? row.kind === "run" && Boolean(subject) : Boolean(subject);
    const displayVerb = narrated ?? (showsVerb(row) ? verb : null);

    const head = (
      <>
        {canOpen ? <AnimatedChevron open={open} size={12} color={theme.textMuted} /> : <View style={styles.chevronGap} />}
        {running ? (
          <View style={styles.icon}>
            <ActivityIndicator size="small" color={theme.textMuted} style={styles.spinner} />
          </View>
        ) : origin ? (
          <View style={styles.icon}>
            <ToolBrandMark server={origin.server} size={14} color={theme.textMuted} />
          </View>
        ) : command ? (
          <View style={styles.icon} accessible accessibilityRole="image" accessibilityLabel={command.label}>
            <ToolBrandMark server={command.mark} size={14} color={theme.textMuted} />
          </View>
        ) : (
          <View style={styles.icon}>
            <Icon name={STEP_ICON[row.kind]} size={14} color={theme.textMuted} />
          </View>
        )}
        {origin ? (
          <Text numberOfLines={1} style={[styles.who, { color: theme.textMuted }]}>
            {origin.label}
          </Text>
        ) : null}
        {origin ? <Text style={[styles.sep, { color: theme.textMuted }]}>·</Text> : null}
        {displayVerb ? (
          <Text numberOfLines={1} style={[styles.verb, { color: theme.text, flexShrink: showSubject ? 0 : 1 }]}>
            {displayVerb}
          </Text>
        ) : null}
        {showSubject && subject ? (
          <Text numberOfLines={1} style={[styles.mono, styles.subject, { color: theme.textMuted }]}>
            <Marked text={subject} needle={needle} theme={theme} />
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {outcome ? <Text style={[styles.outcome, { color: cancel ? theme.textMuted : theme.error }]}>{outcome}</Text> : null}
      </>
    );

    return (
      <View onLayout={(e) => onLayout(id, e.nativeEvent.layout.y)}>
        {canOpen ? (
          <Pressable
            testID="work-row"
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => onToggle(id)}
            style={({ pressed }) => [rowStyle, pressed ? { backgroundColor: theme.muted } : null]}
          >
            {head}
          </Pressable>
        ) : (
          <View style={rowStyle} {...(a11y ? { accessible: true, accessibilityLabel: a11y } : {})}>
            {head}
          </View>
        )}
        {open ? (
          <View style={[styles.body, { borderLeftColor: theme.border }]}>
            {row.steps.length > 1 ? (
              row.steps.map((step, i) => (
                <Text key={i} selectable style={[styles.mono, { color: theme.textMuted }]}>
                  <Marked text={step.target ?? step.name} needle={needle} theme={theme} />
                </Text>
              ))
            ) : (
              <>
                <Text selectable numberOfLines={long && !full ? 6 : undefined} style={[styles.mono, { color: theme.textMuted }]}>
                  <Marked text={target} needle={needle} theme={theme} />
                </Text>
                {long ? (
                  <Pressable onPress={() => onToggle(`${id}\nfull`)} hitSlop={8} style={styles.more}>
                    <Text style={{ color: theme.text, fontSize: TEXT.label, textDecorationLine: "underline" }}>
                      {w(full ? "chat.timeline.command.show_less" : "chat.timeline.command.show_all")}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        ) : null}
      </View>
    );
  },
  (a, b) =>
    a.open === b.open &&
    a.full === b.full &&
    a.needle === b.needle &&
    a.theme === b.theme &&
    a.compact === b.compact &&
    a.active === b.active &&
    sameStepRow(a.row, b.row),
);

const styles = StyleSheet.create({
  mono: { fontFamily: MONO, fontSize: TEXT.label, lineHeight: 17 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 2,
    paddingVertical: 3,
    borderRadius: RADIUS.md,
  },
  chevronGap: { width: 12 },
  icon: { width: 14, height: 14, alignItems: "center", justifyContent: "center" },
  spinner: { transform: [{ scale: 0.7 }] },
  who: { maxWidth: 108, flexShrink: 1, fontSize: TEXT.caption, lineHeight: 16 },
  sep: { flexShrink: 0, fontSize: TEXT.caption, lineHeight: 16, opacity: 0.5 },
  verb: { fontSize: TEXT.ui, lineHeight: 18, fontWeight: "500" },
  subject: { flex: 1, minWidth: 0 },
  outcome: { flexShrink: 0, marginLeft: 6, fontSize: TEXT.label },
  body: {
    marginTop: 4,
    marginBottom: 8,
    marginLeft: 18,
    paddingLeft: 10,
    borderLeftWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  more: { alignSelf: "flex-start", paddingVertical: 7 },
});
