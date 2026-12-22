import {
  ACTION_LABEL_KEY,
  formatStatusPhrase,
  plainSentence,
  statusPresentation,
  TEXT,
  word,
  type Status,
  type StatusAction,
} from "@danil/design";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { copyText } from "../lib/copyText";
import { lang, w } from "../lib/i18n";
import { useTheme, type Theme } from "./theme";

export type MobileStatusActionHandlers = Partial<Record<StatusAction, () => void>>;

export type MobileStatusNoteProps = {
  status: Status;
  variant?: "row" | "block";
  text?: string;
  allowRetry?: boolean;
  actions?: MobileStatusActionHandlers;
  onAction?: (action: StatusAction) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

function colorForClass(clase: Status["clase"], theme: Theme): string {
  switch (clase) {
    case "error":
      return theme.error;
    case "transient":
    case "info":
      return theme.textMuted;
    case "quota_limit":
    case "action_required":
      return theme.text;
  }
}

/**
 * Componente único por clase de estado para Móvil (`/m/`).
 * Solo `clase === "error"` lleva rojo, «Hubo un error:», `accessibilityRole="alert"` y «Copiar detalle»: el detalle nunca se pinta.
 * @layer molecule — Estado o error de una operación; el único aviso de estado de Móvil.
 */
export function StatusNote({
  status,
  variant = "block",
  text,
  allowRetry = true,
  actions,
  onAction,
  style,
  testID,
}: MobileStatusNoteProps) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  const ui = statusPresentation(status);
  const activeLang: "es" | "en" = lang === "en" ? "en" : "es";
  const message = plainSentence(text) ?? formatStatusPhrase(status, activeLang);
  const prefix = w("chat.failure.prefix");
  const withPrefix = ui.showPrefix && !message.toLowerCase().startsWith(prefix.toLowerCase());

  const resolveHandler = (action: StatusAction | undefined): (() => void) | null => {
    if (!action) return null;
    if (action === "retry" && !allowRetry) return null;
    const explicit = actions?.[action];
    if (explicit) return explicit;
    if (onAction) return () => onAction(action);
    return null;
  };

  const resolvedActions: { action: StatusAction; run: () => void }[] = [];
  const primaryRun = resolveHandler(status.action);
  if (status.action && primaryRun) resolvedActions.push({ action: status.action, run: primaryRun });
  if (status.secondaryAction && status.secondaryAction !== status.action) {
    const secondaryRun = resolveHandler(status.secondaryAction);
    if (secondaryRun) resolvedActions.push({ action: status.secondaryAction, run: secondaryRun });
  }

  const raw = [text, status.what].find((value) => typeof value === "string" && value.trim() && !plainSentence(value));
  const detail = status.clase === "error" ? status.detail.trim() || (raw as string | undefined) || "" : "";
  const color = colorForClass(status.clase, theme);
  const showSpinner = ui.icon === "spinner" && !resolvedActions.some((item) => item.action === "retry");

  const content = (
    <View style={styles.body}>
      <View style={styles.line}>
        {showSpinner ? (
          <ActivityIndicator size="small" color={theme.textMuted} style={styles.spinner} />
        ) : null}
        <Text style={{ color, fontSize: TEXT.ui, lineHeight: 18, flexShrink: 1 }}>
          {withPrefix ? <Text style={styles.prefix}>{`${prefix} `}</Text> : null}
          {message}
          {resolvedActions.map((item, idx) => (
            <Text key={item.action}>
              {idx === 0 ? " — " : " · "}
              <Text
                accessibilityRole="button"
                testID={item.action === "retry" ? "failure-retry" : `status-action-${item.action}`}
                onPress={item.run}
                style={styles.action}
              >
                {word(activeLang, ACTION_LABEL_KEY[item.action])}
              </Text>
            </Text>
          ))}
        </Text>
      </View>
      {detail && detail !== message ? (
        <Pressable accessibilityRole="button" hitSlop={8} style={styles.detail} testID="status-detail" onPress={() => void copyText(detail).then(setCopied)}>
          <Text style={{ color: theme.textMuted, fontSize: TEXT.caption, textDecorationLine: "underline" }}>
            {w(copied ? "chat.actions.copied" : "common.failure.detail")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (variant === "row") {
    return (
      <View
        accessibilityRole={ui.role === "alert" ? "alert" : "text"}
        style={[styles.row, style]}
        testID={testID ?? `status-row-${status.clase}`}
      >
        <View style={[styles.rule, { backgroundColor: theme.border }]} />
        {content}
        <View style={[styles.ruleRest, { backgroundColor: theme.border }]} />
      </View>
    );
  }

  return (
    <View
      accessibilityRole={ui.role === "alert" ? "alert" : "text"}
      style={[styles.block, style]}
      testID={testID ?? `status-block-${status.clase}`}
    >
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  block: { paddingVertical: 6 },
  rule: { width: 20, height: StyleSheet.hairlineWidth },
  ruleRest: { flex: 1, height: StyleSheet.hairlineWidth },
  body: { flexShrink: 1, gap: 4 },
  line: { flexDirection: "row", alignItems: "center", flexShrink: 1 },
  spinner: { marginRight: 6 },
  prefix: { fontWeight: "600" },
  action: { textDecorationLine: "underline" },
  detail: { marginTop: 2, alignSelf: "flex-start" },
});
