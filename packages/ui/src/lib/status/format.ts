import { WORDS, type WordKey, word } from "../../words.ts";
import { formatCreditsFromMicro } from "../tasks/danil-services.ts";
import { CLASS_FALLBACK_MESSAGE_KEY } from "./catalog.ts";
import { plainSentence } from "./plain.ts";
import type { Status, StatusAction, StatusPresentation } from "./types.ts";

export type PhraseLookup = (key: string, vars?: Record<string, string | number>) => string;

export const ACTION_LABEL_KEY: Readonly<Record<StatusAction, WordKey>> = {
  retry: "chat.failure.retry",
  switch_account: "chat.failure.other_account",
  reauth: "chat.failure.reconnect",
  top_up: "chat.failure.top_up",
  raise_spend_limit: "common.status.action.raise_spend_limit",
  manage_plan: "common.status.action.billing",
  select_org: "common.status.action.switch_org",
  select_workspace: "common.status.action.select_workspace",
  grant_consent: "common.status.action.grant_consent",
  pick_model: "common.status.action.pick_model",
  compact_context: "common.status.action.compact_context",
  reclaim_storage: "common.status.action.reclaim_storage",
  new_task: "common.status.action.new_task",
  open_desktop: "common.status.action.open_desktop",
  update_engine: "common.status.action.update_engine",
  reload: "common.failure.reload",
  settings: "common.status.action.settings",
};

/** Solo `error` lleva prefijo «Hubo un error», `role="alert"` y detalle para reportarlo. */
export function statusPresentation(status: Pick<Status, "clase" | "detail">): StatusPresentation {
  switch (status.clase) {
    case "error":
      return {
        role: "alert",
        tone: "error",
        icon: "none",
        showPrefix: true,
        showDetail: status.detail.trim().length > 0,
      };
    case "transient":
      return { role: "status", tone: "neutral", icon: "spinner", showPrefix: false, showDetail: false };
    case "quota_limit":
      return { role: "status", tone: "neutral", icon: "quota", showPrefix: false, showDetail: false };
    case "action_required":
      return { role: "status", tone: "neutral", icon: "none", showPrefix: false, showDetail: false };
    case "info":
      return { role: "status", tone: "muted", icon: "none", showPrefix: false, showDetail: false };
  }
}

function lookupWord(lang: "es" | "en", key: string, vars?: Record<string, string | number>, say?: PhraseLookup): string {
  if (say) {
    const resolved = say(key, vars);
    if (resolved !== key) return resolved;
  }
  if (Object.hasOwn(WORDS[lang], key)) return word(lang, key as WordKey, vars);
  return key;
}

/** Formatea la hora o día+hora de vuelta de cupo sin año dentro de 12 meses. */
export function formatQuotaTime(
  ms: number,
  lang: "es" | "en",
  opts: { now?: number; locale?: string } = {},
): { sameDay: boolean; text: string } {
  const now = opts.now ?? Date.now();
  const locale = opts.locale ?? (lang === "en" ? "en-US" : "es-MX");
  const date = new Date(ms);
  const nowDate = new Date(now);
  const sameDay = date.toDateString() === nowDate.toDateString();
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(date).trim();
  if (sameDay) return { sameDay: true, text: time };
  const yearAhead = new Date(nowDate);
  yearAhead.setFullYear(yearAhead.getFullYear() + 1);
  const omitYear =
    date.getFullYear() === nowDate.getFullYear() ||
    (ms >= now && ms < yearAhead.getTime());
  const dayOpts: Intl.DateTimeFormatOptions = omitYear
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "numeric" };
  const day = new Intl.DateTimeFormat(locale, dayOpts).format(date).replace(/\.$/, "").trim();
  return { sameDay: false, text: `${day}, ${time}` };
}

/**
 * Formatea cuándo se retoma un cupo con frase separada para día y hora:
 * nunca «a las <fecha>», nunca «a.m..» y sin el año dentro de los próximos 12 meses.
 */
export function formatQuotaResume(
  resumesAt: number,
  lang: "es" | "en",
  opts: { now?: number; locale?: string; kind?: "resumes" | "back"; say?: PhraseLookup } = {},
): string {
  const now = opts.now ?? Date.now();
  const locale = opts.locale ?? (lang === "en" ? "en-US" : "es-MX");
  const date = new Date(resumesAt);
  const nowDate = new Date(now);
  const sameDay = date.toDateString() === nowDate.toDateString();

  const yearAhead = new Date(nowDate);
  yearAhead.setFullYear(yearAhead.getFullYear() + 1);
  const omitYear =
    date.getFullYear() === nowDate.getFullYear() ||
    (resumesAt >= now && resumesAt < yearAhead.getTime());

  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(date).trim();
  const kind = opts.kind ?? "resumes";

  let sentence: string;
  if (sameDay) {
    const key = kind === "resumes" ? "chat.failure.resumes_today" : "chat.failure.back_today";
    sentence = lookupWord(lang, key, { time }, opts.say);
  } else {
    const dayOpts: Intl.DateTimeFormatOptions = omitYear
      ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" };
    const day = new Intl.DateTimeFormat(locale, dayOpts).format(date).replace(/\.$/, "").trim();
    const key = kind === "resumes" ? "chat.failure.resumes_day" : "chat.failure.back_day";
    sentence = lookupWord(lang, key, { day, time }, opts.say);
  }

  // `es-MX` termina la hora en «a.m.» / «p.m.»; colapsa «..» final a un solo punto.
  return sentence.replace(/\.{2,}$/, ".");
}

export function formatStatusPhrase(
  status: Status,
  lang: "es" | "en",
  opts: { say?: PhraseLookup; now?: number; locale?: string } = {},
): string {
  // Un texto que vino de otro lado solo se pinta si es una frase: nunca JSON, una pila ni un código.
  const base =
    typeof status.what === "string"
      ? status.what.trim() && (plainSentence(status.what) ?? lookupWord(lang, CLASS_FALLBACK_MESSAGE_KEY[status.clase], undefined, opts.say))
      : lookupWord(lang, status.what.clave, status.what.datos, opts.say);
  const parts = [base];
  if (status.code === "insufficient_funds_for_request" && status.availableMxnMicro) {
    const count = formatCreditsFromMicro(status.availableMxnMicro);
    if (count !== null) {
      const key = count === "1" ? "chat.failure.balance_left_one" : "chat.failure.balance_left";
      parts.push(lookupWord(lang, key, { count }, opts.say));
    }
  }
  if (typeof status.resumesAt === "number" && Number.isFinite(status.resumesAt)) {
    parts.push(
      formatQuotaResume(status.resumesAt, lang, {
        now: opts.now,
        locale: opts.locale,
        kind: status.resumesKind ?? "resumes",
        say: opts.say,
      }),
    );
  }
  if (typeof status.retries === "number" && status.retries > 0) {
    parts.push(lookupWord(lang, "chat.failure.retries", { count: status.retries }, opts.say));
  }
  return parts.filter(Boolean).join(" ");
}
