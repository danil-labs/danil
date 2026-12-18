import { RADIUS, TEXT } from "@danil/design";
import { stripNextSteps } from "@danil/chat";
import * as Clipboard from "expo-clipboard";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { lang, t } from "../../lib/i18n";
import { formatTurnTimestamp, messageProviderMeta } from "../../lib/messageMeta";
import { BrandMark } from "../BrandMark";
import { Icon } from "../Icon";
import { useTheme } from "../theme";

async function copyText(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/**
 * Pie discreto debajo de cada mensaje (paridad con `MessageDecorations.tsx` en web):
 * - Agente: copiar, crear tarea desde aquí (bifurcar), fecha/hora y logo + modelo.
 * - Persona: fecha/hora y copiar, alineado al lado de su globo.
 * @layer molecule — Pie de un mensaje con copiar, bifurcar, fecha y modelo.
 */
export const MessageFooter = memo(function MessageFooter({
  role,
  text,
  at,
  turnId,
  authorProvider,
  sessionProvider,
  vendor,
  model,
  incoming = false,
  canFork = false,
  forking = false,
  onFork,
}: {
  role: "agent" | "user";
  text: string;
  at?: number;
  turnId?: string;
  authorProvider?: string;
  sessionProvider?: string | null;
  vendor?: string;
  model?: string;
  incoming?: boolean;
  canFork?: boolean;
  forking?: boolean;
  onFork?: (turnId: string) => void;
}) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const copyable = useMemo(() => (role === "agent" ? stripNextSteps(text).trim() : text.trim()), [role, text]);
  const timestamp = useMemo(() => formatTurnTimestamp(at, lang === "en" ? "en-US" : "es-ES"), [at]);
  const provider = useMemo(
    () =>
      role === "agent"
        ? messageProviderMeta({
            authorProvider,
            sessionProvider,
            vendor,
            model,
            labels: {
              credits: t("services.label"),
              router: t("composer.free_models"),
              free: t("composer.free_models"),
            },
          })
        : null,
    [role, authorProvider, sessionProvider, vendor, model],
  );

  const showFork = role === "agent" && Boolean(turnId && onFork);
  const showProvider = role === "agent" && Boolean(provider && (provider.mark || provider.modelText));
  if (!copyable && !showFork && !timestamp && !showProvider) return null;

  const handleCopy = () => {
    if (!copyable) return;
    void copyText(copyable).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setCopied(false);
        timer.current = null;
      }, 1600);
    });
  };

  if (role === "user") {
    return (
      <View
        testID="message-footer-user"
        style={[styles.row, incoming ? styles.rowStart : styles.rowEnd]}
      >
        {timestamp ? (
          <Text testID="message-timestamp" numberOfLines={1} style={[styles.metaText, { color: theme.textMuted }]}>
            {timestamp}
          </Text>
        ) : null}
        {copyable ? (
          <Pressable
            testID="message-copy"
            accessibilityRole="button"
            accessibilityLabel={copied ? t("chat.copied") : t("chat.copy")}
            hitSlop={8}
            onPress={handleCopy}
            style={({ pressed }) => [styles.iconButton, pressed ? { opacity: 0.6 } : null]}
          >
            <Icon name={copied ? "check" : "copy"} size={13} color={copied ? theme.primary : theme.textMuted} />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View testID="message-footer-agent" style={[styles.row, styles.rowStart]}>
      {copyable ? (
        <Pressable
          testID="message-copy"
          accessibilityRole="button"
          accessibilityLabel={copied ? t("chat.copied") : t("chat.copy")}
          hitSlop={8}
          onPress={handleCopy}
          style={({ pressed }) => [styles.iconButton, pressed ? { opacity: 0.6 } : null]}
        >
          <Icon name={copied ? "check" : "copy"} size={14} color={copied ? theme.primary : theme.textMuted} />
        </Pressable>
      ) : null}
      {showFork ? (
        <Pressable
          testID="message-fork"
          accessibilityRole="button"
          accessibilityLabel={t("chat.actions.fork")}
          disabled={!canFork || forking}
          hitSlop={8}
          onPress={() => turnId && onFork?.(turnId)}
          style={({ pressed }) => [
            styles.iconButton,
            !canFork || forking ? styles.disabled : pressed ? { opacity: 0.6 } : null,
          ]}
        >
          <Icon name="git-fork" size={14} color={theme.textMuted} />
        </Pressable>
      ) : null}
      {timestamp ? (
        <Text testID="message-timestamp" numberOfLines={1} style={[styles.metaText, { color: theme.textMuted }]}>
          {timestamp}
        </Text>
      ) : null}
      {showProvider && provider ? (
        <View
          testID="message-provider"
          accessible
          accessibilityLabel={[t("chat.actions.provider"), provider.vendorLabel, provider.modelText].filter(Boolean).join(": ")}
          style={styles.provider}
        >
          {provider.mark ? (
            <View style={styles.markBox}>
              <BrandMark id={provider.mark} size={12} color={theme.textMuted} />
            </View>
          ) : null}
          {provider.modelText ? (
            <Text numberOfLines={1} style={[styles.modelText, { color: theme.textMuted }]}>
              {provider.modelText}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    paddingTop: 8,
    paddingHorizontal: 2,
  },
  rowStart: {
    justifyContent: "flex-start",
  },
  rowEnd: {
    justifyContent: "flex-end",
  },
  iconButton: {
    minWidth: 24,
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.md,
  },
  disabled: {
    opacity: 0.4,
  },
  metaText: {
    fontSize: TEXT.label,
    lineHeight: 16,
  },
  provider: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: 220,
  },
  markBox: {
    width: 14,
    height: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  modelText: {
    fontSize: TEXT.label,
    lineHeight: 16,
    flexShrink: 1,
  },
});
