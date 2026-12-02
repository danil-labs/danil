import {
  ALLOWED_MESSAGING_ORIGINS,
  canonicalUrlKey,
  normalizeExplicitChannel,
  type MessagingChannelType,
} from "./messagingMcpApp.ts";

export type MessagingConnectPart =
  | { kind: "markdown"; id: string; markdown: string }
  | {
      kind: "connect_card";
      id: string;
      url: string;
      channelType: MessagingChannelType;
      sessionId: string | null;
    };

const HOSTED_CONNECT_SEGMENT = "/channels/connect/";
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const STANDALONE_URL_RE = /^(?:<)?(https:\/\/[^\s<>()[\]"'`*]+)(?:>)?([.,;:!?]*)$/;
const STANDALONE_LINK_RE =
  /^(?:\*{1,2}|_{1,2})?\[([^\]]*)\]\(\s*<?(https:\/\/[^\s<>)]+)>?\s*\)(?:\*{1,2}|_{1,2})?([.,;:!?]*)$/;
const INLINE_CONNECT_RE =
  /\[([^\]]*)\]\(\s*<?(https:\/\/[^\s<>)]+)>?\s*\)|<(https:\/\/[^\s<>()[\]"'`]+)>|(https:\/\/[^\s<>()[\]"'`*]+)/g;
const EMPHASIS_WRAPPERS = ["***", "___", "**", "__", "*", "_"] as const;
const EXPLICIT_CHANNEL_PATTERNS: ReadonlyArray<{ type: MessagingChannelType; re: RegExp }> = [
  { type: "instagram", re: /\b(?:instagram|insta)\b/gi },
  { type: "messenger", re: /\b(?:facebook\s+messenger|messenger|facebook)\b/gi },
  { type: "whatsapp", re: /\b(?:whatsapp|whats)\b/gi },
  {
    type: "web",
    re: /\b(?:canal(?:\s+de)?\s+web|web\s*chat|webchat|web\s+channel|widget(?:\s+web)?)\b/gi,
  },
];

function stripTrailingUrlPunctuation(raw: string): string {
  let clean = raw.replace(/[.,;:!?]+$/, "");
  while (clean.endsWith(")")) {
    const opens = clean.split("(").length - 1;
    const closes = clean.split(")").length - 1;
    if (closes <= opens) break;
    clean = clean.slice(0, -1).replace(/[.,;:!?]+$/, "");
  }
  return clean;
}

function unwrapStandaloneEmphasis(trimmed: string): { inner: string; emphasized: boolean } {
  const withoutTrailingPunct = trimmed.replace(/[.,;:!?]+$/, "");
  for (const marker of EMPHASIS_WRAPPERS) {
    if (
      withoutTrailingPunct.length > marker.length * 2 &&
      withoutTrailingPunct.startsWith(marker) &&
      withoutTrailingPunct.endsWith(marker)
    ) {
      return {
        inner: withoutTrailingPunct.slice(marker.length, -marker.length).trim(),
        emphasized: true,
      };
    }
  }
  return { inner: trimmed, emphasized: false };
}

function findLastExplicitChannel(text: string): MessagingChannelType | null {
  let bestIndex = -1;
  let bestType: MessagingChannelType | null = null;
  for (const { type, re } of EXPLICIT_CHANNEL_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      if (match.index >= bestIndex) {
        bestIndex = match.index;
        bestType = type;
      }
    }
  }
  return bestType;
}

function hasAllowedConnectOriginPrefix(text: string): boolean {
  for (const origin of ALLOWED_MESSAGING_ORIGINS) {
    if (text.includes(origin)) return true;
  }
  return false;
}

/** Verifica si una URL apunta al flujo hospedado de conexión de canal de Danil. */
export function isHostedConnectUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" || !ALLOWED_MESSAGING_ORIGINS.has(parsed.origin)) return false;
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    if (path === "/c") return parsed.hash.length > 1;
    if (path.startsWith(HOSTED_CONNECT_SEGMENT)) {
      return path.slice(HOSTED_CONNECT_SEGMENT.length).length > 0;
    }
    if (parsed.searchParams.get("mode") === "connect") {
      return Boolean(parsed.searchParams.get("session_id")?.trim()) || parsed.hash.length > 1;
    }
    return false;
  } catch {
    return false;
  }
}

/** Extrae el identificador de sesión si viene en query o ruta (`/channels/connect/<id>`). */
export function extractHostedConnectSessionId(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" || !ALLOWED_MESSAGING_ORIGINS.has(parsed.origin)) return null;
    const fromQuery = parsed.searchParams.get("session_id")?.trim();
    if (fromQuery) return fromQuery;
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    if (path.startsWith(HOSTED_CONNECT_SEGMENT)) {
      const rest = path.slice(HOSTED_CONNECT_SEGMENT.length);
      const firstSegment = rest.split("/")[0]?.trim() ?? "";
      if (firstSegment && !firstSegment.startsWith("ct1.")) {
        return decodeURIComponent(firstSegment);
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Infere el canal (`whatsapp`, `instagram`, `messenger`, `web`) desde la URL, texto o pista del turno. */
export function inferConnectChannelType(
  rawUrl: string,
  contextText?: string | null,
  hintChannel?: MessagingChannelType | null,
): MessagingChannelType {
  try {
    const parsed = new URL(rawUrl.trim());
    const fromParam =
      normalizeExplicitChannel(parsed.searchParams.get("channel_type")) ??
      normalizeExplicitChannel(parsed.searchParams.get("channel"));
    if (fromParam) return fromParam;
  } catch {
    // Continúa con contexto textual y pista del turno.
  }

  const context = contextText?.trim() ?? "";
  if (context) {
    const explicit = findLastExplicitChannel(context);
    if (explicit) return explicit;
  }

  if (hintChannel) return hintChannel;
  if (context && /\bweb\b/i.test(context)) return "web";
  return "whatsapp";
}

/**
 * Divide una respuesta Markdown en bloques de texto y tarjetas in-chat cuando incluye
 * enlaces hospedados de conexión (`https://messaging.danil.ai/c#...` y equivalentes).
 */
export function splitMessagingConnectLinks(
  markdown: string,
  options: {
    streaming: boolean;
    skipUrls?: ReadonlySet<string>;
    hintChannel?: MessagingChannelType | null;
  },
): MessagingConnectPart[] {
  if (!markdown || !hasAllowedConnectOriginPrefix(markdown)) {
    return [{ kind: "markdown", id: "markdown:0", markdown }];
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const parts: MessagingConnectPart[] = [];
  const seenUrls = new Set<string>();
  const seenSessions = new Set<string>();
  let fence: { char: "`" | "~"; len: number } | null = null;
  let mdLines: string[] = [];
  let contextLines: string[] = [];
  let skipLeadingBlankAfterCard = false;

  const isAlreadyCovered = (url: string, sessionId: string | null): boolean => {
    const canonical = canonicalUrlKey(url);
    if (options.skipUrls?.has(url) || options.skipUrls?.has(canonical)) return true;
    if (seenUrls.has(canonical)) return true;
    if (sessionId && seenSessions.has(sessionId)) return true;
    return false;
  };

  const remember = (url: string, sessionId: string | null) => {
    seenUrls.add(canonicalUrlKey(url));
    if (sessionId) seenSessions.add(sessionId);
  };

  const flushMarkdown = (trimSurroundingBlanks: boolean) => {
    const linesToJoin = mdLines;
    mdLines = [];
    if (trimSurroundingBlanks) {
      while (linesToJoin.length > 0 && linesToJoin[0].trim() === "") linesToJoin.shift();
      while (linesToJoin.length > 0 && linesToJoin[linesToJoin.length - 1].trim() === "") {
        linesToJoin.pop();
      }
    }
    const chunk = linesToJoin.join("\n");
    if (chunk.length > 0) {
      parts.push({ kind: "markdown", id: `markdown:${parts.length}`, markdown: chunk });
    }
  };

  const emitCard = (url: string, contextText: string) => {
    const sessionId = extractHostedConnectSessionId(url);
    remember(url, sessionId);
    parts.push({
      kind: "connect_card",
      id: `connect:${canonicalUrlKey(url)}`,
      url,
      channelType: inferConnectChannelType(url, contextText, options.hintChannel),
      sessionId,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const isLastLine = i === lines.length - 1;

    if (fence === null) {
      const openFence = FENCE_RE.exec(line);
      if (openFence && (openFence[1][0] === "~" || !openFence[2].includes("`"))) {
        fence = { char: openFence[1][0] as "`" | "~", len: openFence[1].length };
        skipLeadingBlankAfterCard = false;
        mdLines.push(line);
        continue;
      }
    } else {
      mdLines.push(line);
      const trimmedFence = line.trim();
      if (
        trimmedFence.length >= fence.len &&
        trimmedFence.startsWith(fence.char.repeat(fence.len)) &&
        trimmedFence === fence.char.repeat(trimmedFence.length)
      ) {
        fence = null;
      }
      continue;
    }

    if (skipLeadingBlankAfterCard && line.trim() === "") {
      skipLeadingBlankAfterCard = false;
      continue;
    }
    skipLeadingBlankAfterCard = false;

    const trimmed = line.trim();
    const standaloneLink = trimmed ? STANDALONE_LINK_RE.exec(trimmed) : null;
    if (standaloneLink && isHostedConnectUrl(stripTrailingUrlPunctuation(standaloneLink[2]))) {
      const url = stripTrailingUrlPunctuation(standaloneLink[2]);
      const sessionId = extractHostedConnectSessionId(url);
      if (!isAlreadyCovered(url, sessionId)) {
        const label = standaloneLink[1].trim();
        flushMarkdown(true);
        emitCard(url, `${contextLines.slice(-8).join("\n")}\n${label}`);
        contextLines = [];
        skipLeadingBlankAfterCard = true;
        continue;
      }
    }

    const { inner: unwrappedStandalone, emphasized } = trimmed
      ? unwrapStandaloneEmphasis(trimmed)
      : { inner: "", emphasized: false };
    const standaloneUrl =
      !standaloneLink && unwrappedStandalone ? STANDALONE_URL_RE.exec(unwrappedStandalone) : null;
    if (standaloneUrl) {
      const isAngleWrapped = unwrappedStandalone.startsWith("<") && unwrappedStandalone.includes(">");
      const isDelimited = isAngleWrapped || emphasized;
      if (options.streaming && isLastLine && !isDelimited) {
        mdLines.push(line);
        contextLines.push(line);
        continue;
      }
      const cleanUrl = stripTrailingUrlPunctuation(standaloneUrl[1]);
      if (isHostedConnectUrl(cleanUrl)) {
        const sessionId = extractHostedConnectSessionId(cleanUrl);
        if (!isAlreadyCovered(cleanUrl, sessionId)) {
          flushMarkdown(true);
          emitCard(cleanUrl, contextLines.slice(-8).join("\n"));
          contextLines = [];
          skipLeadingBlankAfterCard = true;
          continue;
        }
      }
    }

    mdLines.push(line);
    const pendingInline: Array<{ url: string; contextText: string }> = [];
    INLINE_CONNECT_RE.lastIndex = 0;
    let prevMatchEnd = 0;
    let match: RegExpExecArray | null;
    while ((match = INLINE_CONNECT_RE.exec(line)) !== null) {
      const label = match[1] ?? "";
      const markdownHref = match[2];
      const angleHref = match[3];
      const bareHref = match[4];
      const isBare = Boolean(bareHref);
      const matchEnd = match.index + match[0].length;
      if (isBare && options.streaming && isLastLine && matchEnd === line.length) {
        break;
      }
      const rawCandidate = markdownHref ?? angleHref ?? bareHref ?? "";
      const cleanUrl = isBare ? stripTrailingUrlPunctuation(rawCandidate) : rawCandidate.trim();
      const segmentBefore = `${line.slice(prevMatchEnd, match.index)} ${label}`.trim();
      prevMatchEnd = matchEnd;
      if (!isHostedConnectUrl(cleanUrl)) continue;
      const sessionId = extractHostedConnectSessionId(cleanUrl);
      if (isAlreadyCovered(cleanUrl, sessionId)) continue;
      remember(cleanUrl, sessionId);
      const beforeContext =
        pendingInline.length === 0
          ? `${contextLines.slice(-8).join("\n")}\n${segmentBefore}`.trim()
          : segmentBefore;
      const rawRest = line.slice(matchEnd);
      const nextUrlOffset = rawRest.indexOf("https://");
      const restOfLine = nextUrlOffset >= 0 ? rawRest.slice(0, nextUrlOffset) : rawRest;
      const contextText = findLastExplicitChannel(beforeContext)
        ? beforeContext
        : `${beforeContext} ${restOfLine}`.trim();
      pendingInline.push({ url: cleanUrl, contextText });
    }

    if (pendingInline.length > 0) {
      flushMarkdown(false);
      for (const item of pendingInline) {
        parts.push({
          kind: "connect_card",
          id: `connect:${canonicalUrlKey(item.url)}`,
          url: item.url,
          channelType: inferConnectChannelType(item.url, item.contextText, options.hintChannel),
          sessionId: extractHostedConnectSessionId(item.url),
        });
      }
      contextLines = [];
    } else {
      contextLines.push(line);
    }
  }

  flushMarkdown(false);
  return parts.length > 0 ? parts : [{ kind: "markdown", id: "markdown:0", markdown }];
}
