import { WORDS, type WordKey, word } from "../../words.ts";
import {
  ACTION_LABEL_KEY,
  formatQuotaResumeWith,
  formatQuotaTime,
  formatStatusPhraseWith,
  type PhraseLookup,
  statusPresentation,
} from "./format-core.ts";
import type { Status } from "./types.ts";

export { ACTION_LABEL_KEY, formatQuotaTime, statusPresentation, type PhraseLookup };

function withWordsFallback(lang: "es" | "en", say?: PhraseLookup): PhraseLookup {
  return (key, vars) => {
    if (say) {
      const resolved = say(key, vars);
      if (resolved !== key) return resolved;
    }
    if (Object.hasOwn(WORDS[lang], key)) return word(lang, key as WordKey, vars);
    return key;
  };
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
  return formatQuotaResumeWith(resumesAt, lang, withWordsFallback(lang, opts.say), opts);
}

export function formatStatusPhrase(
  status: Status,
  lang: "es" | "en",
  opts: { say?: PhraseLookup; now?: number; locale?: string } = {},
): string {
  return formatStatusPhraseWith(status, lang, withWordsFallback(lang, opts.say), opts);
}
