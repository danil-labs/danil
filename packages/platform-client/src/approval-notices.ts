/**
 * Lo que la persona ya decidió y la tarea todavía no sabe. La decisión vive en el servidor; aquí solo queda qué
 * falta avisar, para que recargar la página no lo pierda: una rechazada ya no sale en la lista de la tarea.
 */
import { type Approval, approvalView, isApprovalId } from "./extension-approvals.ts";

export type Decision = "approve" | "reject";
type Kept = { id: string; scope: string; decision: Decision; at: number };
/** Dónde se guarda. Cerrar la sesión lo borra (`clearSessionCopies`). */
export type NoticeStore = { read(): string | null; write(value: string): void };

export const UNTOLD_KEY = "danil.approvals.untold";
const MAX = 50;
const KEEP_MS = 7 * 24 * 3_600_000;

const isKept = (v: unknown): v is Kept => {
  const row = v as Kept | null;
  return !!row && typeof row === "object" && isApprovalId(row.id) && typeof row.scope === "string" && (row.decision === "approve" || row.decision === "reject") && typeof row.at === "number";
};

/** La tarea dentro de su organización. */
export const noticeScope = (context: string | null | undefined, task: string) => `${context ?? ""}|${task}`;

export function createUntoldNotices(store: NoticeStore, now: () => number = Date.now) {
  const all = (): Kept[] => {
    try {
      const rows: unknown = JSON.parse(store.read() ?? "[]");
      return Array.isArray(rows) ? rows.filter(isKept).filter((row) => now() - row.at < KEEP_MS) : [];
    } catch { return []; }
  };
  const save = (rows: Kept[]) => { try { store.write(JSON.stringify(rows.slice(-MAX))); } catch { /* sin disco: solo dura lo que la página */ } };
  /** La tarea ya lo recibió, o ya no hace falta. */
  const drop = (id: string) => { const rows = all(); if (rows.some((row) => row.id === id)) save(rows.filter((row) => row.id !== id)); };
  return {
    keep: (scope: string, id: string, decision: Decision) => save([...all().filter((row) => row.id !== id), { id, scope, decision, at: now() }]),
    drop,
    /** Entregado un mensaje con esta clave (`approvalNoticeId`): si era un aviso, ya no falta. */
    delivered: (key: string) => { const id = /^approval-([0-9a-f-]{36})-/i.exec(key)?.[1]; if (id) drop(id); },
    ids: (scope: string) => all().filter((row) => row.scope === scope).map((row) => row.id),
    /** De lo leído del servidor, qué falta avisar. Manda el servidor: si quedó en otra cosa, o ya venció o se usó, se olvida. */
    pending(scope: string, items: readonly Approval[]): Map<string, Decision> {
      const out = new Map<string, Decision>();
      for (const row of all()) {
        const item = row.scope === scope ? items.find((it) => it.approval_id === row.id) : undefined;
        if (!item || item.status === "pending") continue;
        const same = item.status === (row.decision === "reject" ? "rejected" : "approved") && approvalView(item, now()) !== "expired";
        if (same) out.set(row.id, row.decision);
        else drop(row.id);
      }
      return out;
    },
  };
}
