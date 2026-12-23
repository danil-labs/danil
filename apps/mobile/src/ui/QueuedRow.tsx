import { RADIUS, TEXT } from "@danil/design";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { type Encolado, deOtraTarea, esDeLaTerminal } from "../../../../packages/ui/src/lib/queue.ts";
import type { EngineQueue } from "../lib/engineQueue";
import { w } from "../lib/i18n";
import { Icon } from "./Icon";
import { useTheme } from "./theme";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** @layer atom — La acción en texto de un mensaje en cola: «Mandar ahora», «Enviar de nuevo». */
export function QueueAction({ label, busy = false, onPress, testID }: { label: string; busy?: boolean; onPress: () => void; testID?: string }) {
  const theme = useTheme();
  return (
    <Pressable hitSlop={6} testID={testID} disabled={busy} accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} style={{ opacity: busy ? 0.5 : 1 }} onPress={onPress}>
      <Text style={{ color: theme.primary, fontWeight: "600", fontSize: TEXT.ui }}>{label}</Text>
    </Pressable>
  );
}

/** @layer molecule — Un mensaje en cola: su estado, el texto, sus acciones y quitarlo. */
export function QueuedRow({ text, from, unsure = false, mono = false, children, onRemove, testID }: { text: string; /** Quién lo mandó, si no fue la persona. */ from?: string | null; /** No se sabe si salió. */ unsure?: boolean; mono?: boolean; children?: ReactNode; onRemove?: () => void; testID?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderColor: theme.border, backgroundColor: theme.surface }]} testID={testID}>
      <View style={styles.body}>
        <Text style={[styles.label, { color: unsure ? theme.warningStrong : theme.textMuted }]}>{[w(unsure ? "chat.queue.uncertain" : "chat.queue.label"), from].filter(Boolean).join(" · ")}</Text>
        <Text numberOfLines={2} style={{ color: theme.text, fontSize: TEXT.body, fontFamily: mono ? MONO : undefined }}>{text}</Text>
      </View>
      {children}
      {onRemove ? (
        <Pressable hitSlop={6} accessibilityRole="button" accessibilityLabel={w("chat.queue.remove")} onPress={onRemove}>
          <Icon name="x" size={15} color={theme.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export type EngineQueueProps = {
  queue: EngineQueue;
  /** Hay una orden de la cola en camino, o un turno que no deja reenviar. */
  busy: boolean;
  blocked: boolean;
  onSend: () => void;
  onResend: (item: Encolado) => void;
  /** Sin ella no se puede quitar ahora: la máquina está apagada. */
  onRemove?: (item: Encolado) => void;
};

const sender = (item: Encolado) => (!deOtraTarea(item) ? null : item.from_task ? w("chat.queue.from_task", { title: item.from_task.title }) : w("chat.queue.from_agent", { name: item.agent ?? "" }));

/** @layer organism — La cola que guarda el motor de la tarea: por qué está en pausa, «mandar» y «Enviar de nuevo» lo que quizá ya salió. */
export function EngineQueueList({ queue, busy, blocked, onSend, onResend, onRemove, here }: EngineQueueProps & { /** Lo que espera en este teléfono: con la misma clave no se repite. */ here: readonly { id: string }[] }) {
  const theme = useTheme();
  const items = queue.items.filter((item) => !here.some((own) => own.id === item.id));
  if (!items.length) return null;
  return (
    <View style={styles.list} testID="engine-queue">
      {items.map((item, i) => (
        <QueuedRow key={item.id} testID={`engine-queued-${i}`} text={item.text} from={sender(item)} unsure={item.uncertain} mono={esDeLaTerminal(item)} onRemove={onRemove && !busy && !deOtraTarea(item) ? () => onRemove(item) : undefined}>
          {item.uncertain ? <QueueAction testID={`send-again-${i}`} label={w("chat.queue.send_again")} busy={busy || blocked} onPress={() => onResend(item)} /> : null}
        </QueuedRow>
      ))}
      {queue.sendable ? (
        <View style={styles.paused}>
          <Text style={{ flex: 1, color: theme.textMuted, fontSize: TEXT.label }}>{queue.reason === "motor" ? w("chat.queue.held") : queue.reason === "manual" ? w("chat.queue.manual") : ""}</Text>
          <QueueAction testID="release-queue" label={w("chat.queue.send")} busy={busy} onPress={onSend} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.lg, paddingHorizontal: 12, paddingVertical: 8 },
  body: { flex: 1, gap: 2 },
  label: { fontSize: TEXT.caption, fontWeight: "600" },
  paused: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 4 },
});
