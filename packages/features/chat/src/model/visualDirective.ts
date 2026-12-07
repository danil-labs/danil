import { MAX_CHAT_VISUALS, mentionsVisualDirective, parseVisualDirective, visualDirectiveLines } from "../../../../ui/src/lib/chat/visual.ts";
export { MAX_CHAT_VISUALS } from "../../../../ui/src/lib/chat/visual.ts";

export type ChatVisual = { kind: "visual"; file: string; title: string; id: string };
export type VisualPart = ChatVisual | { kind: "markdown"; markdown: string };

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const BLOCKQUOTE = /^ {0,3}>/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const BLANK = /^[ \t]*$/;

/** Rangos `[start, end)` de párrafos de primer nivel (fuera de fences, citas y listas). */
function topLevelParagraphs(text: string): { start: number; end: number }[] {
  const paragraphs: { start: number; end: number }[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  let container: "none" | "quote" | "list" = "none";
  let paraStart = -1;
  let paraEnd = -1;

  const flushParagraph = () => {
    if (paraStart !== -1) {
      paragraphs.push({ start: paraStart, end: paraEnd });
      paraStart = -1;
      paraEnd = -1;
    }
  };

  for (const match of text.matchAll(/[^\r\n]*(?:\r?\n|$)/g)) {
    const raw = match[0];
    if (raw === "") break;
    const lineStart = match.index;
    const line = raw.replace(/\r?\n$/, "");
    const lineEnd = lineStart + line.length;

    if (fenceChar) {
      const closeRe = fenceChar === "`" ? /^ {0,3}(`{3,})[ \t]*$/ : /^ {0,3}(~{3,})[ \t]*$/;
      const close = closeRe.exec(line);
      if (close && close[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    const fence = OPEN_FENCE.exec(line);
    if (fence && (fence[1][0] !== "`" || !fence[2].includes("`"))) {
      flushParagraph();
      container = "none";
      fenceChar = fence[1][0];
      fenceLen = fence[1].length;
      continue;
    }

    if (BLANK.test(line)) {
      flushParagraph();
      container = "none";
      continue;
    }

    if (container === "none") {
      if (BLOCKQUOTE.test(line)) {
        flushParagraph();
        container = "quote";
        continue;
      }
      if (LIST_ITEM.test(line)) {
        flushParagraph();
        container = "list";
        continue;
      }
      if (ATX_HEADING.test(line)) {
        flushParagraph();
        continue;
      }
      if (paraStart === -1) paraStart = lineStart;
      paraEnd = lineEnd;
    }
  }
  flushParagraph();
  return paragraphs;
}

/** Comprueba si `offset` cae dentro de un span de código en línea (CommonMark) del párrafo. */
function insideInlineCode(text: string, paraStart: number, paraEnd: number, offset: number): boolean {
  let i = paraStart;
  while (i < paraEnd && i <= offset) {
    if (text[i] !== "`") {
      i += 1;
      continue;
    }
    let openEnd = i;
    while (openEnd < paraEnd && text[openEnd] === "`") openEnd += 1;
    const len = openEnd - i;
    let search = openEnd;
    let closedAt = -1;
    while (search < paraEnd) {
      if (text[search] !== "`") {
        search += 1;
        continue;
      }
      let runEnd = search;
      while (runEnd < paraEnd && text[runEnd] === "`") runEnd += 1;
      if (runEnd - search === len) {
        closedAt = runEnd;
        break;
      }
      search = runEnd;
    }
    if (closedAt !== -1) {
      if (i <= offset && offset < closedAt) return true;
      i = closedAt;
    } else {
      i = openEnd;
    }
  }
  return false;
}

export function splitChatVisuals(text: string, _streaming: boolean): VisualPart[] {
  if (!mentionsVisualDirective(text)) return [{ kind: "markdown", markdown: text }];
  const parts: VisualPart[] = [];
  let cursor = 0;
  let count = 0;
  const paragraphs = topLevelParagraphs(text);
  for (const line of text.matchAll(visualDirectiveLines())) {
    const start = line.index;
    const end = start + line[0].length;
    if (count === MAX_CHAT_VISUALS) continue;
    const directive = parseVisualDirective(line[0]);
    if (!directive) continue;
    const paragraph = paragraphs.find((p) => p.start <= start && p.end >= end);
    if (!paragraph || insideInlineCode(text, paragraph.start, paragraph.end, start)) continue;
    const { file, title } = directive;
    parts.push({ kind: "markdown", markdown: text.slice(cursor, start) });
    parts.push({ kind: "visual", file, title, id: `${start}:${file}` });
    cursor = end;
    count += 1;
  }
  parts.push({ kind: "markdown", markdown: text.slice(cursor) });
  return parts;
}
