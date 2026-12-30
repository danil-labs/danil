/**
 * Lo que el agente hizo en un turno, como en la ventana (`apps/desktop/src/lib/steps.ts`
 * y `features/chat/transcript.ts`): sus avances, las herramientas que usó (qué leyó,
 * qué ejecutó) y la respuesta. Sin React Native: se prueba en Node.
 */
import { bareCommand, toolCancel, classify, fileName, isQuestionFile, type StepKind, commandSource, type CommandSource, mcpNoticeAt, type McpNoticeRow } from "@danil/chat";
import { stepOf, groupSteps, linesOfLive, overlaySavedActivity, type LivePiece, type Step, type StepRow } from "./activityStream.ts";
import { answeredPieces } from "./answerEnds.ts";
export { stepOf, groupSteps, applyLive, liveAfterRead, linesOfLive, type LivePiece, type Step, type StepRow } from "./activityStream.ts";
import type { HistoryRef, Turn, TurnTool } from "@danil/protocol";
import { quotaResolves, type QuotaChange, type TurnFailure } from "./failureNotice.ts";

export type { StepKind };

/**
 * Quién escribió un input que no es de la persona: un encargado o una tarea por
 * el CLI. Como en la ventana, va a la izquierda con su cara y su firma.
 */
export type Sender = { agent: string | null; task: string | null; provider: string | null };

export function senderOf(turn: Turn): Sender | null {
  if (turn.role !== "user" || (!turn.agent && !turn.from_task)) return null;
  return { agent: turn.agent ?? null, task: turn.from_task?.title ?? null, provider: turn.from_task?.provider ?? null };
}

/** Un renglón de la conversación. */
export type Line =
  | {
      key: string;
      kind: "message";
      role: string;
      text: string;
      images: string[];
      attachments: string[];
      from?: Sender | null;
      refs?: readonly HistoryRef[];
      turnId?: string;
      /** Marca temporal del turno en ms (cuando el motor la entrega). */
      at?: number;
      /** CLI/proveedor autor del turno (ej. `claude`, `codex`, `antigravity`). */
      authorProvider?: string;
      /** Proveedor/vendor observado del modelo en este turno (ej. `OpenCode`, `OpenCode Go`). */
      provider?: string;
      /** Modelo observado o pedido en este turno. */
      model?: string;
      /** Agente con nombre dueño de este turno. */
      agent?: string;
      /** `fallo` o `cupo`: la frase se arma al pintar, con la lengua de quien mira. */
      meta?: string | null;
      /** Clase aditiva de estado del turno (`platform/status-class-v1`); manda sobre `meta`. */
      status_class?: string | null;
      fallo?: TurnFailure | null;
      quota?: QuotaChange | null;
      /** Servidores MCP que no entraron en el turno: la frase se arma al pintar. */
      mcpNotice?: McpNoticeRow;
    }
  /** Lo que el agente dijo antes de su respuesta, mientras trabajaba. */
  | { key: string; kind: "progress"; text: string }
  | { key: string; kind: "steps"; rows: StepRow[] }
  /** Lo que el agente pensó en el turno (`Turn.reasoning`), plegado en una fila. */
  | { key: string; kind: "reasoning"; text: string; durationMs: number | null; live: boolean }
  /** Un `!` de la persona con su salida. */
  | { key: string; kind: "shell"; command: string; output: string; exitCode: number | null };

export { bareCommand, classify, fileName };

/**
 * Si la línea de estado del turno nombra el paso que corre. Un comando cuya
 * fila ya se ve debajo (la hoja de trabajo) no se repite: la línea dice solo
 * «Ejecutando · 12s». Con el grupo plegado, en el chat, sí lo nombra.
 */
export const statusNamesStep = (step: Step, rowsVisible: boolean) => !(rowsVisible && step.kind === "run");

/**
 * La marca que la línea de estado pone delante del comando que nombra: la
 * misma tabla que las filas. `null` si la línea no lo nombra o si el programa
 * no tiene marca; entonces no va ningún icono extra.
 */
export const statusCommandMark = (step: Step, rowsVisible: boolean): CommandSource | null =>
  step.kind === "run" && statusNamesStep(step, rowsVisible) ? commandSource(step.target) : null;

/**
 * Una fila de comando es su marca más el comando, **sin verbo visible**: el
 * tramo ya dice «Ejecutó N comandos» (plan `2026-11-17-marcas-comandos-shell.md`
 * § 3.11). El verbo sigue en lo que oye VoiceOver: ver `rowAccessibilityLabel`.
 */
export const showsVerb = (row: StepRow) => row.kind !== "run";

/**
 * Si la fila tiene algo más que enseñar que su renglón. **Un comando no**: el
 * teléfono no recibe su salida y desplegarlo solo repetía el comando, así que
 * no lleva flecha. Las demás se abren si agrupan o si su objetivo no cabe.
 */
export const opensBody = (row: StepRow) => {
  if (row.kind === "run") return false;
  const target = row.steps[0].target ?? "";
  return row.steps.length > 1 || target.includes("\n") || target.length > 30;
};

/**
 * Lo que dice VoiceOver de una fila de comando: la marca, el verbo y el comando
 * real entero, que el renglón recorta, y «falló» si falló. `null` en las demás filas: su texto
 * visible ya es lo que se lee.
 */
export function rowAccessibilityLabel(row: StepRow, verb: string, mark?: string, status?: string): string | null {
  const target = row.steps[0]?.target;
  if (row.kind !== "run" || row.steps.length !== 1 || !target) return null;
  return [mark, `${verb} ${bareCommand(target)}`, status].filter(Boolean).join(", ");
}

/** La pregunta que el agente deja escrita no es un paso que enseñar. */
const visible = (tool: TurnTool | undefined): tool is TurnTool => tool !== undefined && !isQuestionFile(tool.target);
const toStep = (tool: TurnTool) => {
  const cancel = toolCancel(tool);
  const step = stepOf(tool.name ?? "", tool.target ?? null, tool.ok ?? null);
  return cancel ? { ...step, cancel } : step;
};

/**
 * El razonamiento del turno en una sola fila: el teléfono no pinta su estructura
 * interna. `live` lo enciende `deriveRun` mientras el turno sigue corriendo.
 */
function reasoningOf(turn: Turn, key: string, suffix?: string): Line | null {
  const blocks = (turn.reasoning ?? []).filter((block) => block.text.trim());
  if (!blocks.length) return null;
  const timed = blocks.some((block) => typeof block.duration_ms === "number");
  return {
    key: suffix !== undefined ? `${key}:reasoning:${suffix}` : `${key}:reasoning`,
    kind: "reasoning",
    text: blocks.map((block) => block.text).join("\n\n"),
    durationMs: timed ? blocks.reduce((total, block) => total + (block.duration_ms ?? 0), 0) : null,
    live: false,
  };
}

/** Lo pensado va encima de la respuesta del turno, no repartido por sus mensajes. */
function folded(lines: Line[], reasoning: Line | null): Line[] {
  if (!reasoning) return lines;
  const at = lines.findIndex((line) => line.kind === "message");
  return at < 0 ? [...lines, reasoning] : [...lines.slice(0, at), reasoning, ...lines.slice(at)];
}

/**
 * Los renglones de un turno. Con su orden registrado (`pieces`): los avances y los
 * pasos donde ocurrieron, y la respuesta (lo dicho tras la última herramienta) al
 * final; sin él, los pasos delante del texto.
 */
export function linesOfTurn(
  turn: Turn,
  key: string,
  images: string[],
  launch?: Pick<Turn, "reported_model" | "model_vendor"> | null,
): Line[] {
  const from = senderOf(turn);
  const refs = turn.history_refs?.filter((ref) => ref.pointer !== "/tools");
  const message = (text: string): Line => {
    const isAgent = turn.role !== "user" && turn.role !== "system" && turn.role !== "shell";
    const authorProvider = isAgent && turn.author?.kind && turn.author.kind !== "person" ? turn.author.kind : undefined;
    const provider = turn.model_vendor ?? (isAgent ? launch?.model_vendor : undefined) ?? undefined;
    const model = turn.reported_model ?? (isAgent ? launch?.reported_model : undefined) ?? turn.model ?? undefined;
    return {
      key,
      kind: "message",
      role: turn.role,
      text,
      images,
      attachments: turn.attachments ?? [],
      from,
      ...(refs?.length ? { refs } : {}),
      ...(turn.id ? { turnId: turn.id } : {}),
      ...(typeof turn.at === "number" ? { at: turn.at } : {}),
      ...(authorProvider ? { authorProvider } : {}),
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(turn.agent ? { agent: turn.agent } : {}),
      ...(turn.meta ? { meta: turn.meta } : {}),
      ...(turn.status_class ? { status_class: turn.status_class } : {}),
      ...(turn.fallo ? { fallo: turn.fallo } : {}),
      ...(turn.quota ? { quota: turn.quota } : {}),
    };
  };
  if (turn.shell) return [{ key, kind: "shell", command: turn.text ?? "", output: turn.shell.output ?? "", exitCode: turn.shell.exit_code ?? null }];
  const hasAnchored = (turn.reasoning ?? []).some((r) => r.before_piece !== undefined);
  const reasoning = reasoningOf(
    { ...turn, reasoning: (turn.reasoning ?? []).filter((r) => r.before_piece === undefined) },
    key,
    hasAnchored ? "fallback" : undefined,
  );
  const tools = turn.tools ?? [];
  const pieces = turn.pieces ?? [];
  if (!pieces.length) {
    const steps = tools.filter(visible).map(toStep);
    return folded([...(steps.length ? [{ key: `${key}:steps`, kind: "steps", rows: groupSteps(steps) } as Line] : []), message(turn.text ?? "")], reasoningOf(turn, key));
  }
  const lastText = pieces.reduce((at, p, i) => ("text" in p ? i : at), -1);
  let firstFinal = lastText;
  // Una respuesta que ya había terminado antes no se junta con la del cierre.
  while (firstFinal > 0 && "text" in pieces[firstFinal - 1] && !turn.answer_ends?.includes(firstFinal)) firstFinal--;
  const answered = answeredPieces(pieces, turn.answer_ends);
  const answer = pieces
    .slice(firstFinal, lastText + 1)
    .map((p) => ("text" in p ? p.text.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
  const out: Line[] = [];
  let steps: Step[] = [];
  const flush = (i: number) => {
    if (steps.length) out.push({ key: `${key}:steps${i}`, kind: "steps", rows: groupSteps(steps) });
    steps = [];
  };
  const anchored = new Map<number, Line[]>();
  (turn.reasoning ?? []).forEach((block, i) => {
    if (block.before_piece === undefined || !block.text.trim()) return;
    const at = Math.min(pieces.length, Math.max(0, Math.floor(block.before_piece)));
    const line = reasoningOf({ ...turn, reasoning: [block] }, key, String(i));
    if (line) anchored.set(at, [...(anchored.get(at) ?? []), line]);
  });
  const thought = (i: number) => { const blocks = anchored.get(i); if (blocks) { flush(i); out.push(...blocks); } };
  pieces.forEach((piece, i) => {
    thought(i);
    if ("tool" in piece) {
      const tool = tools[piece.tool];
      if (visible(tool)) steps.push(toStep(tool));
      return;
    }
    if (i >= firstFinal && i !== lastText) return;
    flush(i);
    if (i === lastText) out.push(message(answer || turn.text || ""));
    else if (!piece.text.trim()) return;
    else if (answered.has(i)) out.push({ key: `${key}:p${i}`, kind: "message", role: turn.role, text: piece.text.trim(), images: [], attachments: [] });
    else out.push({ key: `${key}:p${i}`, kind: "progress", text: piece.text.trim() });
  });
  thought(pieces.length);
  flush(pieces.length);
  if (lastText < 0) out.push(message(turn.text ?? ""));
  return folded(out, reasoning);
}

/** Si tras este evento lo que llegó en vivo ya está guardado: la lectura lo reemplaza (`liveAfterRead`). */
export const savesLive = (name: string, kind?: string) => name === "question" || (name === "chat" && (kind === "done" || kind === "segment_saved"));

/**
 * Si el motor guardó un tramo entre dos lecturas: hay un turno del agente que antes no estaba. Cubre el aviso que no se
 * vio (`gap`, una lectura que falló) sin suponerlo: la flota manda `gap` en cada reconexión, casi siempre sin nada guardado.
 */
export function savedSegment(known: readonly Turn[] | undefined, saved: readonly Turn[]): boolean {
  if (!known) return false;
  const ids = new Set(known.map((turn) => turn.id));
  return saved.some((turn) => turn.id && isSegment(turn) && !ids.has(turn.id));
}

/** Una entrada de la hoja, en su orden. `id` sobrevive a que la fila cambie de posición al guardarse. */
export type WorkItem = { kind: "note"; id: string; at: number; text: string } | { kind: "row"; id: string; at: number; row: StepRow };

/**
 * Una ejecución: de un mensaje que abre trabajo al siguiente. El motor la guarda
 * como varios turnos, cada uno con su id (`segment_saved`, preguntas, lanzamientos),
 * así que su identidad es el turno que la abrió, igual en vivo y guardada.
 */
export type WorkRun = {
  key: string;
  /** Cuándo se abrió; el reloj no empieza antes. */
  at: number | null;
  live: boolean;
  steps: Step[];
  items: WorkItem[];
  latest?: ActivityObservation;
  reasoning?: Extract<Line, { kind: "reasoning" }>[];
  /** La suma de sus tramos; `null` si ninguno la guardó. */
  durationMs: number | null;
};

/** El destino de Buscar: un avance puede compartir `at` con el paso que viene después. */
export function workFocus(items: readonly WorkItem[], at: number, find: string): WorkItem | undefined {
  const needle = find.toLowerCase();
  if (needle) {
    const hit = items.find((item) => item.kind === "note"
      ? item.at === at && item.text.toLowerCase().includes(needle)
      : at >= item.at && at < item.at + item.row.steps.length && (item.row.steps[at - item.at].target ?? "").toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return items.findLast((item) => item.kind === "row" && item.at <= at);
}

/** Algo que Buscar puede encontrar dentro de un grupo. `at` es el paso más cercano de su ejecución. */
export type WorkHit = { at: number; text: string };

/** Un grupo en el chat: un resumen que abre su ejecución en la hoja. */
export type WorkActivity = { kind: "steps"; steps: Step[] } | Extract<Line, { kind: "reasoning" }>;

export type ActivityObservation = { kind: "step"; step: Step } | { kind: "thinking"; text?: string } | { kind: "responding" };

export type WorkLine = { latest?: ActivityObservation; activity: WorkActivity[]; key: string; kind: "work"; run: string; at: number; steps: Step[]; durationMs: number | null; live: boolean; hits: WorkHit[] };

export type ChatLine = Exclude<Line, { kind: "steps" }> | WorkLine;

export type WorkThread = { lines: ChatLine[]; live: ChatLine[]; runs: WorkRun[] };

const opensRun = (turn: Turn) => turn.role === "user" && !turn.permission && !turn.answers?.length && !turn.shell;
const isSegment = (turn: Turn) => turn.role !== "user" && turn.role !== "system" && turn.role !== "shell";
const isEmpty = (line: Line) =>
  line.kind === "message" && !line.text && !line.images.length && !line.attachments.length && !line.refs?.length && line.meta !== "fallo" && line.meta !== "cupo" && !line.fallo && !line.status_class;

function decisionOf(turn: Turn): Step | null {
  if (!turn.permission) return null;
  const { tool, target, allow } = turn.permission;
  return { kind: "permission", name: tool, target: target ?? null, ok: null, running: false, allowed: allow, by: turn.agent ?? turn.from_task?.title ?? null };
}

/** Los pasos y notas de una ejecución, con la identidad de cada fila: clase, objetivo y n.º de aparición. */
function itemsOf(flow: readonly (Step | { note: string })[]): WorkItem[] {
  const items: WorkItem[] = [];
  const seen = new Map<string, number>();
  const idOf = (step: Step) => {
    const base = `${step.kind}\n${step.target ?? ""}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}\n${n}`;
  };
  let notes = 0;
  let at = 0;
  let pending: Step[] = [];
  const flush = () => {
    for (const row of groupSteps(pending)) {
      items.push({ kind: "row", id: row.steps.map(idOf)[0], at, row });
      at += row.steps.length;
    }
    pending = [];
  };
  for (const entry of flow) {
    if ("note" in entry) {
      flush();
      items.push({ kind: "note", id: `note\n${notes++}`, at, text: entry.note });
    } else pending.push(entry);
  }
  flush();
  return items;
}

type Stretch = { key: string; at: number | null; turns: readonly { turn: Turn; index: number }[] };

/**
 * Una ejecución en renglones. Sus avances entran siempre al grupo, abierta o cerrada, y
 * solo la respuesta queda a la vista. Una
 * decisión guardada no parte nada: entra al grupo de lo que sigue, aunque siga vivo.
 */
function deriveRun(stretch: Stretch, pieces: readonly LivePiece[], open: boolean, imagesOf: (turn: Turn) => string[], observations: readonly LivePiece[] = pieces) {
  const live = open || pieces.length > 0;
  const lines: ChatLine[] = [];
  const tail: ChatLine[] = [];
  const steps: Step[] = [];
  const flow: (Step | { note: string })[] = [];
  let answers: string[] = [];
  let target = lines;
  let groups = 0;
  let workedMs = 0;
  let worked = false;
  let latest: ActivityObservation | undefined;
  const reasoning: Extract<Line, { kind: "reasoning" }>[] = [];
  let group: { at: number; steps: Step[]; activity: WorkActivity[]; notes: { line: ChatLine; hit: WorkHit }[]; hits: WorkHit[] } | null = null;

  const seal = (ending = false) => {
    if (!group) return;
    const { at, steps: shown, activity, notes, hits } = group;
    group = null;
    if (!activity.length) return void target.push(...notes.map((n) => n.line));
    target.push({ key: `${stretch.key}:w${groups++}`, kind: "work", activity, latest, run: stretch.key, at, steps: shown, durationMs: worked ? workedMs : null, live: ending && open, hits });
    workedMs = 0;
    worked = false;
  };
  const opened = () => (group ??= { at: steps.length, steps: [], activity: [], notes: [], hits: [] });
  const keep = () => {
    flow.push(...answers.map((note) => ({ note })));
    answers = [];
  };
  const addStep = (step: Step) => {
    keep();
    const now = opened();
    if (step.target) now.hits.push({ at: steps.length, text: step.target });
    latest = { kind: "step", step };
    steps.push(step);
    now.steps.push(step);
    const last = now.activity.at(-1);
    if (last?.kind === "steps") last.steps.push(step);
    else now.activity.push({ kind: "steps", steps: [step] });
    flow.push(step);
  };
  const addNote = (line: Extract<Line, { kind: "progress" }>) => {
    keep();
    flow.push({ note: line.text });
    // Lo que el agente dice a mitad del turno es razonamiento, vivo o cerrado: entra al grupo
    // y solo la respuesta final queda a la vista.
    const hit = { at: steps.length, text: line.text };
    const now = opened();
    now.notes.push({ line, hit });
    now.hits.push(hit);
    now.activity.push({ key: `${line.key}:narration`, kind: "reasoning", text: line.text, durationMs: null, live: false });
  };
  const addLine = (line: Line, segment: boolean) => {
    if (line.kind === "steps") return line.rows.forEach((row) => row.steps.forEach(addStep));
    if (line.kind === "progress") return addNote(line);
    if (line.kind === "reasoning") { latest = { kind: "thinking", text: line.text }; reasoning.push(line); opened().activity.push(line); return; }
    if (isEmpty(line)) return;
    seal();
    // La línea del cupo cierra el fallo que ya resolvió: la tarea siguió.
    if (line.kind === "message" && line.meta === "cupo") {
      const previous = target.at(-1);
      if (previous?.kind === "message" && quotaResolves(previous.fallo?.clase)) target.pop();
    }
    target.push(line);
    if (segment && line.kind === "message" && line.text) answers.push(line.text);
  };

  const seenReasoningKeys = new Set<string>();
  const savedReasoningBySegment = new Map<string, number>();
  const lastTurn = stretch.turns.at(-1)?.index;
  let launch: Pick<Turn, "reported_model" | "model_vendor"> | null = null;
  const turns = stretch.turns.map(({ turn }) => turn);
  for (const [at, { turn, index }] of stretch.turns.entries()) {
    if (turn.role === "user") launch = turn;
    // La lista del aviso anterior ya salió con su frase.
    if (at > 0 && mcpNoticeAt(turns, at - 1)?.names) continue;
    const mcpNotice = mcpNoticeAt(turns, at);
    const decision = decisionOf(turn);
    if (decision) {
      addStep(decision);
      continue;
    }
    if (typeof turn.duration_ms === "number" && isSegment(turn)) {
      workedMs += turn.duration_ms;
      worked = true;
    }
    if (turn.id && turn.reasoning?.length) savedReasoningBySegment.set(turn.id, turn.reasoning.length);
    const key = turn.id ?? String(index);
    const stillRunning = open && index === lastTurn;
    for (const line of linesOfTurn(turn, key, imagesOf(turn), launch)) {
      if (line.kind === "reasoning") seenReasoningKeys.add(line.key);
      if (mcpNotice && line.kind === "message") line.mcpNotice = mcpNotice;
      addLine(line.kind === "reasoning" && stillRunning ? { ...line, live: true } : line, isSegment(turn));
    }
  }
  if (pieces.length) target = tail;
  for (const line of linesOfLive(pieces)) {
    if (line.kind === "message") {
      seal();
      tail.push(line);
    } else if (line.kind === "reasoning") {
      const prefix = line.segmentId ?? "live";
      let idx = line.segmentId ? (savedReasoningBySegment.get(line.segmentId) ?? 0) : 0;
      let candidate = `${prefix}:reasoning:${idx}`;
      while (seenReasoningKeys.has(candidate)) candidate = `${prefix}:reasoning:${++idx}`;
      if (line.segmentId) savedReasoningBySegment.set(line.segmentId, idx + 1);
      seenReasoningKeys.add(candidate);
      addLine({ key: candidate, kind: "reasoning", text: line.text, durationMs: null, live: true }, false);
    } else addLine(line, false);
  }
  const observed = observations.reduce<LivePiece | undefined>((last, piece) => !last || (piece.order ?? 0) >= (last.order ?? 0) ? piece : last, undefined);
  if (observed) latest = "step" in observed ? { kind: "step", step: observed.step } : "reasoning" in observed ? { kind: "thinking", text: observed.reasoning.text } : { kind: "responding" };
  seal(true);
  const durations = stretch.turns.flatMap(({ turn }) => (typeof turn.duration_ms === "number" && isSegment(turn) ? [turn.duration_ms] : []));
  const run: WorkRun = { key: stretch.key, at: stretch.at, live: open, steps, latest, reasoning, items: itemsOf(flow), durationMs: durations.length ? durations.reduce((a, b) => a + b, 0) : null };
  return { lines, tail, run };
}

function stretchesOf(turns: readonly Turn[], base: number): Stretch[] {
  const out: { key: string; at: number | null; turns: { turn: Turn; index: number }[] }[] = [];
  turns.forEach((turn, index) => {
    if (opensRun(turn)) out.push({ key: turn.id ?? String(base + index), at: turn.at ?? null, turns: [] });
    else if (!out.length) out.push({ key: "start", at: null, turns: [] });
    out.at(-1)!.turns.push({ turn, index: base + index });
  });
  return out;
}

type Sealed = { lines: ChatLine[]; runs: WorkRun[]; last: Stretch | null };
const sealedOf = new WeakMap<readonly Turn[], Sealed>();

/**
 * La conversación con sus ejecuciones: la única derivación que leen el chat y la hoja.
 * Solo la última ejecución cambia con lo vivo; las anteriores se calculan una vez por
 * lectura, porque esto corre con cada pedazo de texto que llega. `base`: la posición del
 * primer turno en la transcripción entera; identifica a los turnos sin `id` entre páginas.
 */
export function workRuns(turns: readonly Turn[], live: readonly LivePiece[], running: boolean, imagesOf: (turn: Turn) => string[] = () => [], base = 0): WorkThread {
  // La caché `sealedOf` vive sobre el arreglo `turns` original: superponer deltas
  // solo en el último tramo conserva O(1) para toda la historia anterior.
  let sealed = sealedOf.get(turns);
  if (!sealed) {
    const stretches = stretchesOf(turns, base);
    const done = stretches.slice(0, -1).map((stretch) => deriveRun(stretch, [], false, imagesOf));
    sealed = { lines: done.flatMap((d) => d.lines), runs: done.map((d) => d.run), last: stretches.at(-1) ?? null };
    sealedOf.set(turns, sealed);
  }
  const observations = live;
  let activeStretch: Stretch = sealed.last ?? { key: "start", at: null, turns: [] };
  let activeLive = live;
  if (live.length && activeStretch.turns.length) {
    const stretchTurns = activeStretch.turns.map((entry) => entry.turn);
    const overlaid = overlaySavedActivity(stretchTurns, live);
    if (overlaid.turns !== stretchTurns) {
      activeStretch = {
        ...activeStretch,
        turns: activeStretch.turns.map((entry, idx) => ({ ...entry, turn: overlaid.turns[idx] })),
      };
      activeLive = overlaid.live;
    }
  }
  const last = deriveRun(activeStretch, activeLive, running, imagesOf, observations);
  const empty = !sealed.last && !live.length && !running;
  return { lines: [...sealed.lines, ...last.lines], live: last.tail, runs: empty ? sealed.runs : [...sealed.runs, last.run] };
}

/** Si un renglón dice lo que se busca; `needle` ya en minúsculas. Un grupo busca en sus comandos, rutas y avances. */
export function lineMatches(line: ChatLine, needle: string): boolean {
  if (line.kind === "reasoning") return false;
  if (line.kind === "work") return hitOf(line, needle) !== null;
  return (line.kind === "shell" ? `${line.command}\n${line.output}` : line.text).toLowerCase().includes(needle);
}

export const hitOf = (line: WorkLine, needle: string): WorkHit | null => line.hits.find((hit) => hit.text.toLowerCase().includes(needle)) ?? null;

/** Lo último que sigue corriendo de una ejecución. */
export const runningStep = (run: WorkRun | undefined): Step | null => run?.steps.findLast((step) => step.running) ?? null;

/** Desde cuándo corre el turno: `started_at` de la máquina, nunca antes del mensaje que abrió la ejecución. */
export const runClock = (startedAt: number | null, runAt: number | null): number | null => (startedAt === null ? null : Math.max(startedAt, runAt ?? 0));

/** Lo que lleva, sin bajar de cero: el teléfono y la máquina pueden no coincidir. */
export const elapsed = (since: number, now: number) => Math.max(0, now - since);
