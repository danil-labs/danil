import { RADIUS, TEXT, type Status, type WordKey } from "@danil/design";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { approvalText } from "../../../../packages/platform-client/src/approval-text.ts";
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
 * @layer molecule — Aprobación de una persona en el chat del teléfono: hechos, plazos y botones.
 */
export function ApprovalCard({ approval, now, linked, onDecide }: { approval: Approval; now: number; /** En la hoja del enlace: sin tarea a la que avisar no hay «Continuar». */ linked?: boolean; onDecide: (approval: Approval, decision: ApprovalDecision) => Promise<ApprovalOutcome> }) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  /** El estado llega al repintar; esto frena un segundo toque inmediato. */
  const deciding = useRef(false);
  const [note, setNote] = useState<Status | null>(null);
  const view = approvalView(approval, now);
  const text = approvalText(approval, say, lang);
  const run = async (decision: ApprovalDecision) => {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(true);
    setNote(null);
    const outcome = await onDecide(approval, decision);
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
  const settled = (linked && view === "continue") || view === "approved" || view === "rejected" || view === "expired" || view === "consumed";
  return (
    <View style={[styles.card, { borderColor: theme.approving, backgroundColor: theme.surface }]} testID="approval">
      <View>
        <Text style={{ color: theme.text, fontWeight: "600" }}>{text.title}</Text>
        <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{say(settled ? `chat.approval.state.${view === "continue" ? "approved" : view}` : "chat.approval.needed")}</Text>
      </View>
      {text.effect ? <Text style={{ color: theme.text, fontSize: TEXT.ui }}>{text.effect}</Text> : null}
      <View style={{ gap: 4 }}>
        {text.rows.map((row, index) => (
          <Text key={`${index}:${row.label}`} style={{ color: theme.textMuted, fontSize: TEXT.ui }}>
            {row.label}: <Text selectable style={{ color: theme.text, ...(row.code ? { fontFamily: MONO } : null) }}>{row.value}</Text>
          </Text>
        ))}
      </View>
      {waiting ? <StatusNote status={info(`chat.approval.${view}`)} /> : null}
      {note ? <StatusNote status={note} /> : null}
      {view === "decide" ? <View style={styles.actions}>{button("reject", false)}{button("approve", true)}</View> : null}
      {view === "continue" && !linked ? <View style={styles.actions}>{button("continue", true)}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: RADIUS.lg, padding: 12, gap: 10 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  action: { borderRadius: RADIUS.lg, paddingHorizontal: 16, paddingVertical: 10 },
});
