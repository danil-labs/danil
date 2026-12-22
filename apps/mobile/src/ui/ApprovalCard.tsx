import { RADIUS, TEXT, type Status, type WordKey } from "@danil/design";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { type ApprovalRow, approvalText } from "../../../../packages/platform-client/src/approval-text.ts";
import { type Approval, approvalView } from "../../../../packages/platform-client/src/extension-approvals.ts";
import type { ApprovalDecision, ApprovalOutcome } from "../lib/approvals";
import { mobileErrorStatus } from "../lib/failureNotice";
import { hasKey, lang, sayPhrase, w } from "../lib/i18n";
import { StatusNote } from "./StatusNote";
import { useTheme } from "./theme";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const say = (key: string, vars?: Record<string, string>) => w(key as WordKey, vars);
const info = (key: string): Status => ({ code: "approval", clase: "info", what: say(key), detail: "", reportable: false });

/**
 * Una acción que pidió un agente y que el servidor no ejecuta hasta que alguien la apruebe.
 * @layer molecule — Aprobación de una persona en el chat del teléfono: qué, dónde y botones; decidida, se ve resuelta.
 */
export function ApprovalCard({ approval, now, linked, quiet, untold: missedBefore, onDecide }: { approval: Approval; now: number; /** En la hoja del enlace: no hay tarea a la que avisar. */ linked?: boolean; /** La tarea ya lo sabe o está trabajando: nada que avisarle. */ quiet?: boolean; /** Decidida antes de recargar y la tarea no se enteró: ofrece avisarle. */ untold?: boolean; onDecide: (approval: Approval, decision: ApprovalDecision) => Promise<ApprovalOutcome> }) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  /** El estado llega al repintar; esto frena un segundo toque inmediato. */
  const deciding = useRef(false);
  const [note, setNote] = useState<Status | null>(null);
  const [more, setMore] = useState(false);
  /** Lo que decidió aquí la persona: manda hasta que la lectura del servidor lo confirme. */
  const [decided, setDecided] = useState<"approve" | "reject" | null>(null);
  const [untold, setUntold] = useState(false);
  const read = approvalView(approval, now);
  const view = read === "decide" && decided ? (decided === "reject" ? "rejected" : "continue") : read;
  const text = approvalText(approval, say, lang);
  const run = async (decision: ApprovalDecision) => {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(true);
    setNote(null);
    const outcome = await onDecide(approval, decision);
    const missed = outcome !== null && "notice" in outcome && outcome.notice === "chat.approval.not_told";
    if (decision !== "continue" && (!outcome || missed)) setDecided(decision);
    setUntold(missed);
    if (outcome) setNote("notice" in outcome ? info(outcome.notice) : mobileErrorStatus(outcome.error, { lang: lang === "en" ? "en" : "es" }, { hasKey, translate: sayPhrase }));
    deciding.current = false;
    setBusy(false);
  };
  const button = (decision: ApprovalDecision, main: boolean) => (
    <Pressable key={decision} accessibilityRole="button" disabled={busy} onPress={() => void run(decision)} testID={`approval-${decision}`}
      style={[styles.action, { backgroundColor: main ? theme.primary : theme.muted, opacity: busy ? 0.5 : 1 }]}>
      <Text style={{ color: main ? theme.onPrimary : theme.text, fontWeight: main ? "600" : "400" }}>{say(`chat.approval.${decision}`)}</Text>
    </Pressable>
  );
  const waiting = view === "waiting_admin" || view === "waiting_other";
  const settled = view === "continue" || view === "approved" || view === "rejected" || view === "expired" || view === "consumed";
  const canTell = !linked && !busy && (untold || missedBefore || (view === "continue" && !quiet));
  const facts = (rows: readonly ApprovalRow[]) => (
    <View style={{ gap: 4 }}>
      {rows.map((row, index) => (
        <Text key={`${index}:${row.label}`} style={{ color: theme.textMuted, fontSize: TEXT.ui }}>
          {row.label}: <Text selectable style={{ color: theme.text, ...(row.code ? { fontFamily: MONO } : null) }}>{row.value}</Text>
        </Text>
      ))}
    </View>
  );
  return (
    <View style={[styles.card, { borderColor: settled ? theme.border : theme.approving, backgroundColor: theme.surface }]} testID="approval">
      <View>
        <Text style={{ color: theme.text, fontWeight: "600" }}>{text.title}</Text>
        <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{say(settled ? `chat.approval.state.${view === "continue" ? "approved" : view}` : "chat.approval.needed")}</Text>
      </View>
      {text.effect && !settled ? <Text style={{ color: theme.text, fontSize: TEXT.ui }}>{text.effect}</Text> : null}
      {settled ? null : facts(text.rows)}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} hitSlop={8} style={{ alignSelf: "flex-start" }} onPress={() => setMore((open) => !open)} testID="approval-more">
        <Text style={{ color: theme.textMuted, fontSize: TEXT.ui, textDecorationLine: "underline" }}>{say("chat.approval.details")}</Text>
      </Pressable>
      {more ? facts(settled ? [...text.rows, ...text.details] : text.details) : null}
      {waiting ? <StatusNote status={info(`chat.approval.${view}`)} /> : null}
      {note ? <StatusNote status={note} /> : missedBefore && !busy ? <StatusNote status={info("chat.approval.not_told")} /> : null}
      {view === "decide" ? <View style={styles.actions}>{button("reject", false)}{button("approve", true)}</View> : null}
      {canTell ? <View style={styles.actions}>{button("continue", false)}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: RADIUS.lg, padding: 12, gap: 10 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  action: { borderRadius: RADIUS.lg, paddingHorizontal: 16, paddingVertical: 10 },
});
