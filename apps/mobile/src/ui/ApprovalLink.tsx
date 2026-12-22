import { type Status, TEXT, type WordKey } from "@danil/design";
import { useCallback, useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { keepApprovalLink, takeApprovalLink } from "../../../../packages/session/src/approval-link.ts";
import { useAccount } from "../lib/account";
import { type ApprovalDecision, type ApprovalOutcome, decideLinked, type LinkedApproval, readLinked } from "../lib/approvals";
import { mobileErrorStatus } from "../lib/failureNotice";
import { hasKey, lang, sayPhrase, w } from "../lib/i18n";
import { ApprovalCard } from "./ApprovalCard";
import { Sheet } from "./Sheet";
import { StatusNote } from "./StatusNote";
import { useTheme } from "./theme";

const info = (key: WordKey): Status => ({ code: "approval", clase: "info", what: w(key), detail: "", reportable: false });

/**
 * La hoja de `?approval` en el teléfono: la aprobación del enlace, o todas las pendientes de la organización activa.
 * @layer organism — Hoja con las aprobaciones que abre un enlace; va una vez, en la raíz de la app.
 */
export function ApprovalLink() {
  const theme = useTheme();
  const { ready, session, contexts } = useAccount();
  const [asked, setAsked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<readonly LinkedApproval[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [note, setNote] = useState<Status | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => { if (Platform.OS === "web") keepApprovalLink(); }, []);
  useEffect(() => {
    if (Platform.OS !== "web" || !ready || !session || !contexts.length) return;
    const target = takeApprovalLink();
    if (target === undefined) return;
    setAsked(target);
    setOpen(true);
  }, [ready, session, contexts.length]);

  const load = useCallback(async (id: string, from: readonly string[], cursor?: string) => {
    setNote(null);
    try {
      const { items: found, nextCursor } = await readLinked(id, from, cursor);
      setItems((shown) => (cursor ? [...(shown ?? []), ...found] : found));
      setNext(nextCursor);
      setNow(Date.now());
      if (id && !found.length) setNote(info("chat.approval.error.approval_not_found"));
      else if (id && found[0].approval.status === "approved") setNote(info("chat.approval.back_to_task"));
    } catch (error) {
      if (cursor) setNext(cursor);
      setNote(mobileErrorStatus(error, { lang: lang === "en" ? "en" : "es" }, { hasKey, translate: sayPhrase }));
    }
  }, []);
  // Una lectura por enlace: cambiar de organización con la hoja abierta no la repite.
  useEffect(() => { if (asked !== null) void load(asked, contexts); }, [asked, load]);

  const decide = async ({ approval, context }: LinkedApproval, decision: ApprovalDecision): Promise<ApprovalOutcome> => {
    const outcome = await decideLinked(approval, decision, context);
    const fresh = await readLinked(approval.approval_id, [context]).then((page) => page.items[0], () => undefined);
    if (fresh) setItems((all) => (all ?? []).map((item) => (item.approval.approval_id === approval.approval_id ? fresh : item)));
    setNow(Date.now());
    if (!outcome && decision === "approve") setNote(info("chat.approval.back_to_task"));
    return outcome;
  };

  const link = (key: WordKey, onPress: () => void) => (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ alignSelf: "flex-start", paddingVertical: 8 }}>
      <Text style={{ color: theme.text, fontSize: TEXT.ui, textDecorationLine: "underline" }}>{w(key)}</Text>
    </Pressable>
  );

  if (asked === null) return null;
  return (
    <Sheet visible={open} title={w(asked ? "chat.approval.view.one" : "chat.approval.view.list")} onClose={() => setOpen(false)} onHidden={() => setAsked(null)}>
      <View style={{ gap: 12, padding: 16 }} testID="approval-link">
        {!items && !note ? <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{w("chat.approval.view.loading")}</Text> : null}
        {items?.map((item) => <ApprovalCard key={item.approval.approval_id} approval={item.approval} now={now} onDecide={(_, decision) => decide(item, decision)} linked />)}
        {!asked && items?.length === 0 ? <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{w("chat.approval.view.empty")}</Text> : null}
        {next ? link("chat.approval.view.more", () => { setNext(null); void load("", [items?.[0]?.context ?? contexts[0]], next); }) : null}
        {note ? <StatusNote status={note} /> : null}
        {!items && note ? link("chat.approval.view.retry", () => void load(asked, contexts)) : null}
      </View>
    </Sheet>
  );
}
