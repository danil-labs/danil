import { type Status, TEXT, type WordKey } from "@danil/design";
import { useCallback, useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { type Approval } from "../../../../packages/platform-client/src/extension-approvals.ts";
import { keepApprovalLink, takeApprovalLink } from "../../../../packages/session/src/approval-link.ts";
import { useAccount } from "../lib/account";
import { type ApprovalDecision, type ApprovalOutcome, decideLinked, readLinked } from "../lib/approvals";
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
  const { ready, session } = useAccount();
  const [asked, setAsked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<readonly Approval[] | null>(null);
  const [note, setNote] = useState<Status | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => { if (Platform.OS === "web") keepApprovalLink(); }, []);
  useEffect(() => {
    if (Platform.OS !== "web" || !ready || !session) return;
    const target = takeApprovalLink();
    if (target === undefined) return;
    setAsked(target);
    setOpen(true);
  }, [ready, session]);

  const load = useCallback(async (id: string) => {
    try {
      const found = await readLinked(id);
      setItems(found);
      setNow(Date.now());
      if (id && !found.length) setNote(info("chat.approval.error.approval_not_found"));
      else if (id && found[0].status === "approved") setNote(info("chat.approval.back_to_task"));
    } catch (error) {
      setNote(mobileErrorStatus(error, { lang: lang === "en" ? "en" : "es" }, { hasKey, translate: sayPhrase }));
    }
  }, []);
  useEffect(() => { if (asked !== null) void load(asked); }, [asked, load]);

  const decide = async (approval: Approval, decision: ApprovalDecision): Promise<ApprovalOutcome> => {
    const outcome = await decideLinked(approval, decision);
    const [fresh] = await readLinked(approval.approval_id).catch(() => []);
    if (fresh) setItems((all) => (all ?? []).map((item) => (item.approval_id === fresh.approval_id ? fresh : item)));
    setNow(Date.now());
    if (!outcome && decision === "approve") setNote(info("chat.approval.back_to_task"));
    return outcome;
  };

  if (asked === null) return null;
  return (
    <Sheet visible={open} title={w(asked ? "chat.approval.view.one" : "chat.approval.view.list")} onClose={() => setOpen(false)} onHidden={() => setAsked(null)}>
      <View style={{ gap: 12, padding: 16 }} testID="approval-link">
        {!items && !note ? <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{w("chat.approval.view.loading")}</Text> : null}
        {items?.map((approval) => <ApprovalCard key={approval.approval_id} approval={approval} now={now} onDecide={decide} linked />)}
        {!asked && items?.length === 0 ? <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{w("chat.approval.view.empty")}</Text> : null}
        {note ? <StatusNote status={note} /> : null}
      </View>
    </Sheet>
  );
}
