/**
 * The queue of one task as `danil-engine` keeps it (215ae5b, `crates/existing-runtime/src/runtime/chat`), for a
 * browser build behind `fake-relay.mjs`. Only what decides whether a queued message goes out:
 * - `save_queue`: queue.rs:445-506; written to an empty queue it is armed (468, 496), and `known` keeps what was not seen.
 * - `load_queue`: queue.rs:401-404 marks `held` what is not armed.
 * - `stop_turn`: control.rs:4153-4155 holds the queue; the turn closes later, with `close()`.
 * - the close: queue.rs:903-920 sends only an armed queue, and holds it after a failure.
 * - `queue_resume`: queue.rs:864-897; refused with `service.error.command` when the engine does not send that queue.
 * - `send_message`: launch.rs:1966-1970 answers the task WITHOUT a turn while the key is still in the queue
 *   (queue.rs:624-665, which looks at the file and not at who sends it); busy, it queues behind (2012-2022, 2071-2093);
 *   a key already sent answers the same without another turn (client_message.rs:184-222).
 */
import { engine } from "./fake-relay.mjs";

const FEATURES = ["chat_queue_v1", "chat_queue_dispatch_v1", "chat_queue_known_v1", "provider_handoff_v1", "session_model_v1"];

/** Another task of the same engine, quiet and with nothing queued: only to look elsewhere and come back. */
const QUIET = {
  load_queue: () => [], save_queue: () => null, stop_turn: () => null, get_turn: () => ({ state: "idle" }),
  load_session: ({ id }) => ({ id, provider: "codex", sources: [], model: "gpt-5.6", effort: null, permission_mode: null, can_hand_over: true, turns: [{ role: "user", id: `${id}-u1`, at: 1, text: `encargo de ${id}` }] }),
};

/** `dispatch: false` is an engine started with `DANIL_QUEUE_DISPATCH=0`: it announces no dispatch and sends no queue. */
export function queueEngine({ dispatch = true, session = {}, queued = [], live = true } = {}) {
  const S = "t1", W = "11";
  let queue = [...queued], armed = false, turn = live ? "u1" : null, stopped = false, resident = false, seq = 1, push = () => {};
  const turns = [{ role: "user", id: "u1", at: 1, text: "primer encargo" }, ...(live ? [] : [{ role: "agent", id: "a1", at: 2, text: "hecho", duration_ms: 5 }])];
  const keys = new Map(), launched = [], calls = [];
  /** Test hooks: `gate[command]` runs before the order and may wait or throw; `late[command]` holds only its answer. */
  const gate = {}, late = {};
  const emit = (kind, more = {}) => push({ name: "chat", payload: { kind, session: S, workspace: W, text: "", ...more } });
  const hold = () => { armed = false; };
  const launch = (text, by, key) => {
    const id = `u${++seq}`;
    turns.push({ role: "user", id, at: Date.now(), text });
    launched.push({ text, by, key });
    turn = id; stopped = false;
    emit("started", { input_turn_id: id });
  };
  const isCommand = (item) => /^[!/]/.test(item.text.trimStart());
  const send = () => {
    if (!armed || !queue.length || queue[0].text.trimStart().startsWith("!")) return;
    // A busy resident refuses the turn: the queue stays armed and goes out when it is free (queue.rs:957-983).
    if (resident) return;
    let cut = 1;
    if (!isCommand(queue[0])) while (cut < queue.length && !isCommand(queue[cut])) cut++;
    const batch = queue.slice(0, cut);
    queue = queue.slice(cut);
    if (!queue.length) hold();
    for (const item of batch) keys.set(item.id, S);
    launch(batch.map((item) => item.text).join("\n\n"), "engine", batch.map((item) => item.id).join("+"));
    emit("queue");
  };
  const orders = {
    load_queue: () => queue.map((item) => (dispatch && !armed ? { ...item, held: true } : item)),
    save_queue: ({ queued: next, engineDispatch, known }) => {
      const items = next.map(({ held: _, ...item }) => item), owns = dispatch && engineDispatch === true;
      if (!owns) hold();
      const fresh = owns && queue.length === 0;
      const kept = known ? queue.filter((item) => !items.some((row) => row.id === item.id) && !known.includes(item.id)) : [];
      const back = known ? items.filter((item) => queue.some((row) => row.id === item.id) || !known.includes(item.id)) : items;
      queue = [...back, ...kept];
      if (!queue.length) hold();
      else if (fresh) armed = true;
      return null;
    },
    stop_turn: () => { hold(); if (turn) stopped = true; return null; },
    queue_resume: () => {
      if (!dispatch) throw "service.error.command";
      armed = true;
      emit("queue");
      if (!turn) send();
      return null;
    },
    send_message: ({ prompt, clientMessageId: key, ...rest }) => {
      if (key && queue.some((item) => item.id === key)) return S;
      if (key && keys.has(key)) return keys.get(key);
      if (turn || resident || (dispatch && armed && queue.length)) {
        if (!dispatch) throw "history.error.busy";
        const first = queue.length === 0;
        queue.push({ id: key, text: prompt, provider: rest.provider, model: rest.model, effort: null, permission_mode: null, attachments: [] });
        if (first) armed = true;
        emit("queue");
        return S;
      }
      if (key) keys.set(key, S);
      launch(prompt, "window", key);
      return S;
    },
    list_active_turns: () => (turn ? [S] : []),
    list_live_turns: () => [],
    get_turn: () => (turn ? { state: "running", turn_id: turn } : { state: "idle" }),
    load_session: () => ({ id: S, provider: "codex", sources: [], model: "gpt-5.6", effort: null, permission_mode: null, can_hand_over: true, turns: [...turns], ...session }),
    pending_requests: { questions: [], permissions: [] },
    turn_authors: { agent: null, person: null },
  };
  const table = { ...engine };
  for (const [command, answer] of Object.entries(orders)) table[command] = (args) => {
    if (QUIET[command] && (args?.session ?? args?.id ?? S) !== S) return QUIET[command](args);
    calls.push({ command, args });
    const run = () => {
      const value = typeof answer === "function" ? answer(args) : answer;
      return late[command] ? late[command]().then(() => value) : value;
    };
    const wait = gate[command]?.(args);
    return wait instanceof Promise ? wait.then(run) : run();
  };
  return {
    table, gate, late, calls, launched, features: dispatch ? FEATURES : FEATURES.filter((f) => f !== "chat_queue_dispatch_v1"),
    count: (command) => calls.filter((call) => call.command === command).length,
    /** How many times that text went out, also twice in the same turn. */
    sent: (text) => launched.flatMap((row) => row.text.split("\n\n")).filter((part) => part === text).length,
    connect: (next) => { push = next; },
    /** Another window left the queue like this. */
    replace: (next) => { queue = [...next]; emit("queue"); },
    /** Another window released the queue: armed, it goes out when the task is free. */
    release: () => { orders.queue_resume(); },
    /** The engine does not know whether what is queued went out (queue.rs:162-170). */
    doubt: () => { queue = queue.map((item) => ({ ...item, uncertain: true })); emit("queue"); },
    queued: () => queue.map((item) => item.text),
    /** The live turn closes: `done`, and then the queue the close lets out. */
    close: ({ ok = !stopped } = {}) => {
      const interrupted = stopped;
      turns.push({ role: "agent", id: `a${++seq}`, at: Date.now(), text: "respuesta", duration_ms: 5 });
      turn = null; stopped = false;
      emit("done", { ok });
      if (!ok && !interrupted) hold();
      else send();
    },
    /** A resident that keeps the task without a visible turn, and lets the queue go when it is free. */
    occupy: () => { resident = true; },
    vacate: () => { resident = false; if (!turn) send(); },
  };
}
