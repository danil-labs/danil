import { commandSummary } from "./command.ts";
import { fileName, type StepKind } from "./steps.ts";

export type Translator = (key: string, vars?: Record<string, string | number>) => string;
export type ReasoningBlock = { text: string; summary?: string };
export type NarrationStep = { kind: StepKind | "permission"; target: string | null; summary?: string };

const MAX_HEADLINE = 72;

function cleanLine(raw: string): string {
  return raw
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/^\s*[-*•]\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/[:.;,\s]+$/, "")
    .trim();
}

function truncateHeadline(text: string, max = MAX_HEADLINE): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function usableHeading(raw: string): string | null {
  const cleaned = cleanLine(raw);
  if (cleaned.length < 4) return null;
  if (!/[A-Za-zÀ-ÿ0-9]/.test(cleaned)) return null;
  return truncateHeadline(cleaned);
}

const BOLD_HEADING_RE = /\*\*([^*\n]{4,120})\*\*/g;
const ATX_HEADING_RE = /^#{1,4}\s+([^\n]{4,120})$/;
const HEADING_CACHE_LIMIT = 64;
const boldLineCache = new Map<string, { first: string | null; last: string | null }>();

function boldHeadingOnLine(line: string, latest: boolean): string | null {
  if (!line.includes("**")) return null;
  let cached = boldLineCache.get(line);
  if (!cached) {
    let first: string | null = null;
    let last: string | null = null;
    BOLD_HEADING_RE.lastIndex = 0;
    for (let m = BOLD_HEADING_RE.exec(line); m !== null; m = BOLD_HEADING_RE.exec(line)) {
      const h = usableHeading(m[1] ?? "");
      if (h !== null) {
        if (first === null) first = h;
        last = h;
      }
    }
    cached = { first, last };
    if (line.length <= 2000) {
      if (boldLineCache.size >= HEADING_CACHE_LIMIT) boldLineCache.clear();
      boldLineCache.set(line, cached);
    }
  }
  return latest ? cached.last : cached.first;
}

function scanLinesHeading(
  text: string,
  latest: boolean,
  pick: (line: string) => string | null,
): string | null {
  if (latest) {
    let end = text.length;
    while (end > 0) {
      const nl = text.lastIndexOf("\n", end - 1);
      const found = pick(text.slice(nl + 1, end));
      if (found !== null) return found;
      if (nl < 0) break;
      end = nl;
    }
    return null;
  }
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf("\n", start);
    const end = nl < 0 ? text.length : nl;
    const found = pick(text.slice(start, end));
    if (found !== null) return found;
    if (nl < 0) break;
    start = nl + 1;
  }
  return null;
}

function extractExplicitHeading(text: string, latest: boolean): string | null {
  if (text.includes("**")) {
    const bold = scanLinesHeading(text, latest, (line) => boldHeadingOnLine(line, latest));
    if (bold !== null) return bold;
  }
  if (text.includes("#")) {
    return scanLinesHeading(text, latest, (line) => {
      const m = ATX_HEADING_RE.exec(line);
      return m ? usableHeading(m[1] ?? "") : null;
    });
  }
  return null;
}

function extractStreamingSentence(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("```")) return null;
  // Require a completed boundary so half-streamed tokens do not flicker.
  const match = trimmed.match(/^([^\n]{18,140}?)(?:[.?!…](?:\s|$)|\n)/);
  if (!match) return null;
  const candidate = cleanLine(match[1] ?? "");
  if (candidate.length < 18 || candidate.split(/\s+/).length < 3) return null;
  return truncateHeadline(candidate);
}

type HeadlineCacheEntry = {
  len: number;
  firstBlock: ReasoningBlock | undefined;
  lastBlock: ReasoningBlock | undefined;
  lastText: string | undefined;
  lastSummary: string | undefined;
  latest: boolean;
  allowSentence: boolean;
  result: string | null;
};
let lastHeadlineQuery: HeadlineCacheEntry | null = null;

/**
 * Extracts a short, readable title from reasoning blocks.
 * - With `allowSentence: false` (collapsed rows), only explicit summaries or
 *   markdown headings are used so plain reasoning bodies stay hidden until opened.
 * - With `allowSentence: true` (live streaming header), falls back to the first
 *   complete sentence when the model streams prose without headings.
 */
export function reasoningHeadline(
  bloques: readonly ReasoningBlock[] | null | undefined,
  options: { latest?: boolean; allowSentence?: boolean } = {},
): string | null {
  if (!bloques?.length) return null;
  const latest = options.latest ?? false;
  const allowSentence = Boolean(options.allowSentence);
  const firstBlock = bloques[0];
  const lastBlock = bloques[bloques.length - 1];
  if (
    lastHeadlineQuery
    && lastHeadlineQuery.len === bloques.length
    && lastHeadlineQuery.firstBlock === firstBlock
    && lastHeadlineQuery.lastBlock === lastBlock
    && lastHeadlineQuery.lastText === lastBlock?.text
    && lastHeadlineQuery.lastSummary === lastBlock?.summary
    && lastHeadlineQuery.latest === latest
    && lastHeadlineQuery.allowSentence === allowSentence
  ) {
    return lastHeadlineQuery.result;
  }

  let result: string | null = null;
  const start = latest ? bloques.length - 1 : 0;
  const step = latest ? -1 : 1;

  for (let i = start; i >= 0 && i < bloques.length; i += step) {
    const block = bloques[i];
    if (block.summary?.trim()) {
      result = truncateHeadline(cleanLine(block.summary));
      break;
    }
    const heading = extractExplicitHeading(block.text, latest);
    if (heading) {
      result = heading;
      break;
    }
  }

  if (result === null && allowSentence) {
    for (let i = start; i >= 0 && i < bloques.length; i += step) {
      const sentence = extractStreamingSentence(bloques[i].text);
      if (sentence) {
        result = sentence;
        break;
      }
    }
  }

  lastHeadlineQuery = {
    len: bloques.length,
    firstBlock,
    lastBlock,
    lastText: lastBlock?.text,
    lastSummary: lastBlock?.summary,
    latest,
    allowSentence,
    result,
  };
  return result;
}

export function withEllipsis(text: string): string {
  return text.endsWith("…") || text.endsWith("...") ? text : `${text}…`;
}

function pickTestSubject(cmd: string): string | null {
  const match = cmd.match(/\b[\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/i);
  return match ? fileName(match[0]) : null;
}

function pickSearchQuery(cmd: string): string | null {
  const quoted = cmd.match(/(?:^|\s)(?:rg|grep|ag|ack)\b[^"'|\n]*["']([^"'\n]{2,36})["']/);
  if (quoted?.[1]) return quoted[1].trim();
  const bare = cmd.match(/(?:^|\s)(?:rg|grep)\s+(?:-[^\s]+\s+)*([^\s"'|&;-][^\s"'|&;]{1,32})/);
  return bare?.[1]?.trim() ?? null;
}

function webTarget(raw: string): { isUrl: boolean; label: string } {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return { isUrl: true, label: url.hostname.replace(/^www\./, "") };
    } catch {
      return { isUrl: true, label: truncateHeadline(trimmed, 42) };
    }
  }
  return { isUrl: false, label: truncateHeadline(trimmed, 48) };
}

function key(id: string, live: boolean) {
  return `chat.narration.${live ? "live" : "done"}.${id}`;
}

/**
 * Turns common shell commands into warm, natural status phrases while keeping
 * the underlying command accessible in the row subject / tooltip / expanded log.
 */
export function narrateCommand(command: string, live: boolean, translate: Translator): string | null {
  const summary = commandSummary(command, 200);
  if (!summary) return null;
  const lower = summary.toLowerCase();

  // Git inspection & workflow
  if (/^git\s+(status|diff)\b/.test(lower)) return translate(key("git_changes", live));
  if (/^git\s+(log|show|blame)\b/.test(lower)) return translate(key("git_history", live));
  if (/^git\s+commit\b/.test(lower)) return translate(key("git_commit", live));
  if (/^git\s+push\b/.test(lower)) return translate(key("git_push", live));
  if (/^git\s+(pull|fetch|merge|rebase)\b/.test(lower)) return translate(key("git_sync", live));
  if (/^git\s+(switch|checkout|branch)\b/.test(lower)) return translate(key("git_branch", live));

  // Tests
  if (/\b(vitest|jest|pytest|playwright)\b|\b(pnpm|npm|yarn|bun|cargo|go|node)\b[^\n]*\b(--test|test)\b/.test(lower)) {
    const file = pickTestSubject(summary);
    return file ? translate(key("tests_file", live), { file }) : translate(key("tests", live));
  }

  // Typecheck & build
  if (/\b(tsc|typecheck|cargo\s+check|mypy|pyright)\b/.test(lower)) return translate(key("typecheck", live));
  if (/\b(vite\s+build|next\s+build|cargo\s+build|webpack|esbuild|rollup)\b|\b(pnpm|npm|yarn|bun)\b[^\n]*\bbuild\b/.test(lower)) {
    return translate(key("build", live));
  }

  // Dependencies
  if (/\b(pnpm|npm|yarn|bun)\s+(install|ci|add|i)\b|\b(pip|uv)\s+(install|sync)\b|\bcargo\s+fetch\b/.test(lower)) {
    return translate(key("install", live));
  }

  // Search & file exploration
  if (/^(rg|grep|ag|ack)\b/.test(lower)) {
    const query = pickSearchQuery(summary);
    return query ? translate(key("search_query", live), { query }) : translate(key("search_code", live));
  }
  if (/^(ls|find|fd|tree|wc)\b/.test(lower)) return translate(key("explore_files", live));
  if (/^(cat|head|tail|sed|awk)\b/.test(lower)) return translate(key("inspect_files", live));

  // Deploy & infra / PRs / HTTP
  if (/\b(wrangler|terraform|pulumi|cdk|helm|kubectl)\b[^\n]*\b(deploy|apply|push)\b/.test(lower)) {
    return translate(key("deploy", live));
  }
  if (/^gh\s+(pr|issue)\b/.test(lower)) return translate(key("github_pr", live));
  if (/^(curl|wget|http)\b/.test(lower)) return translate(key("http", live));

  return null;
}

/**
 * Returns a personalized phrase for a step when a richer narration exists, or
 * `null` to let the standard verb + target label render as-is.
 */
export function narrateStep(paso: NarrationStep, options: { live: boolean }, translate: Translator): string | null {
  if (paso.summary?.trim()) {
    const cleaned = truncateHeadline(cleanLine(paso.summary));
    return options.live ? withEllipsis(cleaned) : cleaned;
  }
  if (paso.kind === "run" && paso.target) {
    return narrateCommand(paso.target, options.live, translate);
  }
  if (paso.kind === "web" && paso.target) {
    const target = webTarget(paso.target);
    return target.isUrl
      ? translate(key("web_site", options.live), { target: target.label })
      : translate(key("web_query", options.live), { target: target.label });
  }
  return null;
}
