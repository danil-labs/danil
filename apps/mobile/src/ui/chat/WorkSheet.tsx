import { RADIUS, TEXT } from "@danil/design";
import { type ComponentRef, useCallback, useMemo, useRef, useState } from "react";
import { type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { formatDurationFor, workSummaryFor } from "../../lib/activityLabels";
import { OPENED, type Follow, type Metrics, measuredFollow, shouldStick } from "../../lib/follow";
import { lang, t } from "../../lib/i18n";
import { type WorkRun, workFocus } from "../../lib/steps";
import type { WorkSheetState } from "../../lib/workSheet";
import { Icon } from "../Icon";
import { PermissionCard } from "../PermissionCard";
import { useTheme } from "../theme";
import { TurnStatus } from "./TurnStatus";
import { Marked, WorkRow } from "./WorkRow";

/**
 * Toda la ejecución, en vivo: los pasos y avances en su orden. Sirve igual en la hoja nativa y en la de web.
 * @layer organism — Hoja con toda la ejecución en vivo.
 */
export function WorkSheet({
  state,
  run,
  last,
  focus,
  find,
  onClose,
}: {
  state: WorkSheetState;
  run: WorkRun | null;
  last: boolean;
  focus: number;
  find: string;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const item = find && run ? workFocus(run.items, focus, find) : undefined;
    return new Set(item?.kind === "row" ? [item.id, `${item.id}\nfull`] : []);
  });
  const toggle = useCallback(
    (id: string) =>
      setExpanded((now) => {
        const next = new Set(now);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );

  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const follow = useRef<Follow>({ ...OPENED, following: false, near: false });
  const positions = useRef(new Map<string, number>());
  const target = useMemo(() => (run ? workFocus(run.items, focus, find)?.id ?? null : null), [run === null, focus, find]);
  const placed = useRef(false);
  const onRowLayout = useCallback(
    (id: string, y: number) => {
      positions.current.set(id, y);
      if (id !== target || placed.current) return;
      placed.current = true;
      scroller.current?.scrollTo({ y: Math.max(0, y - 8), animated: false });
    },
    [target],
  );
  // También con lo medido: una ejecución que cabe no da ningún evento de scroll, y aun así está en su final.
  const metrics = useRef({ offset: 0, content: 0, viewport: 0 });
  const measured = useCallback((next: Partial<Metrics>) => {
    metrics.current = { ...metrics.current, ...next };
    follow.current = measuredFollow(follow.current, metrics.current, 0);
    if (!("offset" in next) && shouldStick(follow.current)) scroller.current?.scrollToEnd({ animated: false });
  }, []);
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      measured({ offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height });
    },
    [measured],
  );

  const permission = state.permissions[0] ?? null;
  const live = (run?.live ?? false) && !permission;
  const summary = run ? workSummaryFor(run.steps, live, lang) : "";
  const duration = run && !run.live && run.durationMs !== null ? formatDurationFor(run.durationMs, lang) : null;
  const notice = state.note ?? state.waking ?? state.asleep;
  return (
    <View style={styles.sheet} testID="work-sheet">
      <View style={styles.sheetHead}>
        <Text numberOfLines={2} style={[styles.sheetSummary, { color: theme.textMuted }]}>
          {duration ? `${summary} · ${duration}` : summary}
        </Text>
        <Pressable
          testID="work-close"
          accessibilityRole="button"
          accessibilityLabel={t("chat.close")}
          onPress={onClose}
          style={styles.close}
        >
          <Icon name="x" size={18} color={theme.textMuted} />
        </Pressable>
      </View>
      {permission ? (
        <View style={styles.top}>
          <PermissionCard
            key={permission.request_id}
            permission={permission}
            position={state.permissions.length > 1 ? { current: 1, total: state.permissions.length } : null}
            disabled={state.asleep !== null}
            busy={state.deciding.has(permission.request_id)}
            onDecide={(allow) => state.decide(permission, allow)}
          />
        </View>
      ) : run?.live && last ? (
        <View style={styles.top}>
          <TurnStatus run={run} since={state.since} waiting={false} rowsVisible />
        </View>
      ) : null}
      {state.questions ? (
        <Pressable
          testID="work-question"
          accessibilityRole="button"
          onPress={onClose}
          style={[styles.question, { backgroundColor: theme.muted, borderColor: theme.info }]}
        >
          <Text style={{ color: theme.text, fontSize: TEXT.ui }}>{t("task.question")}</Text>
        </Pressable>
      ) : null}
      {notice ? (
        <Text testID="work-note" accessibilityRole="alert" style={[styles.notice, { color: theme.textMuted }]}>
          {notice}
        </Text>
      ) : null}
      <ScrollView
        ref={scroller}
        testID="work-list"
        style={styles.list}
        contentContainerStyle={styles.listContent}
        nestedScrollEnabled
        onScroll={onScroll}
        scrollEventThrottle={16}
        onContentSizeChange={(_, content) => measured({ content })}
        onLayout={(e) => measured({ viewport: e.nativeEvent.layout.height })}
        contentInsetAdjustmentBehavior="automatic"
      >
        {(run?.items ?? []).map((item) =>
          item.kind === "note" ? (
            <Text
              key={item.id}
              onLayout={(e) => onRowLayout(item.id, e.nativeEvent.layout.y)}
              selectable
              style={[styles.note, { color: theme.textMuted }]}
            >
              <Marked text={item.text} needle={find} theme={theme} />
            </Text>
          ) : (
            <WorkRow
              key={item.id}
              id={item.id}
              row={item.row}
              open={expanded.has(item.id)}
              full={expanded.has(`${item.id}\nfull`)}
              needle={find}
              onToggle={toggle}
              onLayout={onRowLayout}
              theme={theme}
              active={run?.live ?? false}
            />
          ),
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, minHeight: 0 },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, paddingRight: 6 },
  sheetSummary: { flex: 1, fontSize: TEXT.label, lineHeight: 16 },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  top: { flexShrink: 1, minHeight: 0, paddingHorizontal: 12, paddingBottom: 8 },
  question: { marginHorizontal: 12, marginBottom: 8, padding: 10, minHeight: 44, justifyContent: "center", borderRadius: RADIUS.lg, borderWidth: 1 },
  notice: { paddingHorizontal: 16, paddingBottom: 8, fontSize: TEXT.ui },
  list: { flex: 1, minHeight: 0 },
  listContent: { paddingHorizontal: 12, paddingBottom: 16 },
  note: { paddingHorizontal: 4, paddingVertical: 8, fontSize: TEXT.body, lineHeight: 20 },
});
