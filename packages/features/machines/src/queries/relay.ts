/**
 * El cliente del socket de sesión de Danil Machines (protocolo v1,
 * «Navegador/escritorio ↔ relay»): call/result, subscribe/events, state y
 * ping/pong sobre un WebSocket que se reconecta con un token fresco.
 *
 * Sin APIs del DOM: el WebSocket se inyecta (el global de React Native o del
 * navegador sirve tal cual).
 */
import type { MachineState } from "../../../../platform-client/src/machine.ts";
import { relayArgs } from "../model/mcp-block.ts";
import { ADMISSION_RENEW_BEFORE, ADMISSION_RENEW_WAIT, admissionStep, BACKOFF, type Blocked, CALL_TIMEOUT, type Cached, type CallResult, type DeferredAction, type DeferredFrame, defaultFactory, type EngineInfo, type EventsPage, MACHINE_SESSION_PROTOCOL, OPEN, type OutboundFrame, type OutboundIntent, type Pending, RENEW_BEFORE, RENEW_RETRY, REPLACED, REVOKED, type RelayAdmission, type RelayConfig, type RelayFailure, reconnectDelayMs, type SocketFactory, type SocketLike, STABLE_SESSION_MS, SUBPROTOCOL, sessionUrl, TICKET_CONTEXT_REVOKED, timeOf, tokenExpiry } from "../model/relay-frames.ts";
import { EventCursor } from "./relay-events.ts";
import { connectDeadline, Liveness } from "./relay-liveness.ts";

export type { Blocked, CallResult, DeferredFrame, EngineInfo, EventsPage, OutboundFrame, RelayAdmission, RelayConfig, SocketFactory, SocketLike, TicketAdmissionReply } from "../model/relay-frames.ts";
export { classifyTicketAdmissionFailure, sessionUrl } from "../model/relay-frames.ts";

export class RelaySession {
  private socket: SocketLike | null = null;
  private pending = new Map<string, Pending>();
  private readonly cursor = new EventCursor();
  private attempt = 0;
  private boundedRetries = 0;
  private readonly live = new Liveness(() => this.send({ type: "ping", t: Date.now() }), () => this.dead());
  /** Se cayó el socket y la sesión espera otro (`reconnecting`); `paused`, la página está en el bfcache. */
  private dropped = false;
  private paused = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private connectEpoch = 0;
  private prefetchedAdmission: RelayAdmission | null = null;
  private machine: MachineState = "unknown";
  private engineInfo: EngineInfo | null = null;
  private stopped: Blocked | null = null;
  private blockedListeners = new Set<(blocked: Blocked | null) => void>();
  private closeListeners = new Set<() => void>();
  /** El token de la sesión abierta y cuándo vence, para renovarlo con `auth` antes. */
  private token: string | null = null;
  private renew: ReturnType<typeof setTimeout> | undefined;
  private admissionEpoch = 0;
  private renewalGen = 0;
  private activeRenewal: {
    kind: "periodic" | "explicit";
    gen: number;
    promise: Promise<boolean>;
    waiters: Array<(ok: boolean) => void>;
  } | null = null;
  private queuedRefresh: {
    promise: Promise<boolean>;
    waiters: Array<(ok: boolean) => void>;
  } | null = null;
  private engineListeners = new Set<(engine: EngineInfo) => void>();
  private stateListeners = new Set<(state: MachineState) => void>();
  private eventListeners = new Set<(page: EventsPage) => void>();
  private linkListeners = new Set<(open: boolean) => void>();
  private deferredListeners = new Set<(frame: DeferredFrame) => void>();
  private queue: DeferredFrame = { actions: [], done: [] };
  private outboundListeners = new Set<(frame: OutboundFrame) => void>();
  private outboundQueue: OutboundFrame = { items: [], done: [] };

  private readonly config: RelayConfig;
  private readonly factory: SocketFactory;

  constructor(config: RelayConfig, factory: SocketFactory = defaultFactory) {
    this.config = config;
    this.factory = factory;
  }

  start() {
    void this.connect();
  }

  state(): MachineState {
    return this.machine;
  }

  connected(): boolean {
    return this.socket?.readyState === OPEN;
  }

  /** Se cayó el socket y la sesión espera otro: una lectura con copia no lo espera. */
  reconnecting(): boolean {
    return this.dropped && !this.closed && !this.stopped && !this.connected();
  }

  /**
   * Al volver a la ventana (visible, en línea, foco o bfcache): en la espera del backoff (o en pausa) reconecta
   * ya, con el backoff a cero; con el socket abierto, lo prueba con un ping que contesta en `PROBE_DEADLINE`.
   */
  kick() {
    if (this.closed || this.stopped) return;
    if (this.connected()) return this.live.check();
    // Abriendo un socket o pidiendo un ticket: ya va, otro lo cancelaría.
    if (!this.paused && this.retryTimer === undefined) return;
    this.paused = false;
    this.cancelRetry();
    this.attempt = 0;
    void this.connect();
  }

  /** La página entra al bfcache: suelta los sockets sin cerrar la sesión; `kick()` la reabre. */
  pause() {
    if (this.closed || this.paused) return;
    this.paused = true;
    this.lost(this.halt());
  }

  onState(listener: (state: MachineState) => void): () => void {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  }

  onEvents(listener: (page: EventsPage) => void): () => void {
    this.eventListeners.add(listener);
    return () => void this.eventListeners.delete(listener);
  }

  /** Por qué la sesión está detenida (`license_required`), o `null`. */
  blocked(): Blocked | null {
    return this.stopped;
  }

  onBlocked(listener: (blocked: Blocked | null) => void): () => void {
    this.blockedListeners.add(listener);
    return () => void this.blockedListeners.delete(listener);
  }

  /** «Reintentar»: vuelve a abrir una sesión detenida o aprovecha un ticket recién emitido por `wake`. */
  retry(admission?: RelayAdmission, options?: { preserveBackoff?: boolean }): boolean {
    if (this.closed) return false;
    if (admission) {
      // Si el canal ya está abierto en línea (o recién abierto esperando su primer `state`), descartamos el ticket
      // prefijado para no consumirlo vencido en otro reconnect. Si está abierto en espejo apagado/encendiendo,
      // usamos el ticket fresco del `wake` para hacer relevo inmediato al canal en línea.
      if (this.connected() && (this.machine === "online" || this.machine === "unknown")) return true;
      this.prefetchedAdmission = admission;
      this.cancelRetry();
      this.clearStableTimer();
      this.setBlocked(null);
      this.attempt = 0;
      this.boundedRetries = 0;
      // Un ticket de `wake` (o «Reintentar», abajo) también saca la sesión de la pausa del bfcache.
      this.paused = false;
      void this.connect();
      return true;
    }
    if (!this.stopped) return false;
    this.setBlocked(null);
    if (!options?.preserveBackoff) {
      this.attempt = 0;
      this.boundedRetries = 0;
    }
    this.clearStableTimer();
    this.paused = false;
    void this.connect();
    return true;
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => void this.closeListeners.delete(listener);
  }

  /** El motor de la computadora según su último `hello`; `null` si el relay aún no lo dijo. */
  engine(): EngineInfo | null {
    return this.engineInfo;
  }

  /** Cada `hello` nuevo del motor: el cliente vuelve a comparar su contrato. */
  onEngine(listener: (engine: EngineInfo) => void): () => void {
    this.engineListeners.add(listener);
    return () => void this.engineListeners.delete(listener);
  }

  /** Las acciones aplazadas de esta máquina según el último frame del relay. */
  deferred(): DeferredFrame {
    return this.queue;
  }

  onDeferred(listener: (frame: DeferredFrame) => void): () => void {
    this.deferredListeners.add(listener);
    return () => void this.deferredListeners.delete(listener);
  }

  /** Intenciones durables (mensajes en cola) en el relay para esta máquina. */
  outbound(): OutboundFrame {
    return this.outboundQueue;
  }

  onOutbound(listener: (frame: OutboundFrame) => void): () => void {
    this.outboundListeners.add(listener);
    return () => void this.outboundListeners.delete(listener);
  }

  onLink(listener: (open: boolean) => void): () => void {
    this.linkListeners.add(listener);
    return () => void this.linkListeners.delete(listener);
  }

  /**
   * Resuelve con `value` (y `cached` si el relay contestó desde su copia) o
   * rechaza con `error`. Sin socket abierto sale al abrir el próximo; si el socket
   * por el que salió se cae, falla con `machine_lost` (`lost`).
   */
  call(id: string, command: string, workspace: string | null, folder: string | null, args: unknown, timeoutMs = CALL_TIMEOUT): Promise<CallResult> {
    const checked = relayArgs(command, args);
    if ("code" in checked) return Promise.reject({ code: checked.code });
    args = checked.args;
    const request = (args as { history_request?: { kind?: string } } | null)?.history_request;
    const history = command === "load_session" && !!request && request.kind !== "state";
    if (history && [...this.pending.values()].filter(call => call.history).length >= 4) return Promise.reject({ code: "service_busy" });
    const message = JSON.stringify({ type: "call", id, command, workspace, folder, args: args ?? {} });
    if (this.stopped) return Promise.reject({ code: this.stopped });
    // Cerrada (revocada, reemplazada o cancelada) es definitiva: una llamada no espera un socket que no vendrá.
    if (this.closed) return Promise.reject({ code: "app_unavailable" });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject({ code: "io", detail: "timeout" });
      }, timeoutMs);
      const on = this.connected() ? this.socket : null;
      this.pending.set(id, { message, resolve, reject, timer, history, on, sentEpoch: on ? this.admissionEpoch : undefined });
      on?.send(message);
    });
  }

  subscribe(after: number | null) {
    this.cursor.subscribe(after);
    if (this.connected()) this.send(this.cursor.frame());
  }

  private clearStableTimer() {
    clearTimeout(this.stableTimer);
    this.stableTimer = undefined;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.halt();
    for (const [id, call] of this.pending) {
      clearTimeout(call.timer);
      call.reject({ code: "app_unavailable" });
      this.pending.delete(id);
    }
    for (const listener of [...this.closeListeners]) listener();
  }

  /** Detiene timers y sockets (cerrar o pausar); devuelve el socket que estaba vivo. */
  private halt(): SocketLike | null {
    this.connectEpoch += 1;
    this.prefetchedAdmission = null;
    this.cancelRetry();
    this.clearStableTimer();
    clearTimeout(this.renew);
    clearTimeout(this.waiting?.timer);
    this.waiting = null;
    this.failAllRefreshes();
    this.live.stop();
    const socket = this.socket;
    this.socket = null;
    socket?.close(1000);
    this.next?.close(1000);
    this.next = null;
    return socket;
  }

  private cancelRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /**
   * Se cayó `socket`: la sesión queda reconectando. Lo que ya salió por él falla con `machine_lost` y quien llama
   * decide si reintenta (la flota: una vez, con el mismo id si es una acción; R10); lo que no salió espera al próximo.
   */
  private lost(socket: SocketLike | null) {
    this.dropped = true;
    const code =
      this.machine === "suspended"
        ? "machine_suspended"
        : this.machine === "stopped"
          ? "machine_stopped"
          : this.machine === "starting"
            ? "machine_starting"
            : "machine_lost";
    if (socket) for (const [id, call] of this.pending) {
      if (call.on !== socket) continue;
      clearTimeout(call.timer);
      this.pending.delete(id);
      call.reject({ code, detail: "link_down" });
    }
    for (const listener of this.linkListeners) listener(false);
  }

  private send(message: object) {
    this.socket?.send(JSON.stringify(message));
  }

  private async connect() {
    if (this.closed || this.stopped || this.paused) {
      this.failAllRefreshes();
      return;
    }
    const epoch = ++this.connectEpoch;
    const prefetched = this.prefetchedAdmission;
    this.prefetchedAdmission = null;
    if (!prefetched && this.attempt > 0 && this.config.beforeReconnect) {
      const go = await this.config.beforeReconnect().catch(() => true);
      if (this.closed || epoch !== this.connectEpoch) return;
      if (!go) return this.close();
    }
    let token: string;
    let protocol = SUBPROTOCOL;
    let sessionExpires: number | null = null;
    let target = sessionUrl(this.config.endpoint, this.config.computerId, this.config.contracts);
    try {
      if (prefetched || this.config.getAdmission) {
        const admission = prefetched ?? await this.config.getAdmission!();
        if (this.closed || epoch !== this.connectEpoch) return;
        token = admission.ticket;
        // La URL validada del ticket viene sin query: se le suma `?contracts=` (opcional en machine-session.v1).
        const query = target.includes("?") ? target.slice(target.indexOf("?")) : "";
        target = admission.url + query;
        protocol = admission.protocol ?? MACHINE_SESSION_PROTOCOL;
        sessionExpires = timeOf(admission.session_expires_at);
        if (protocol !== MACHINE_SESSION_PROTOCOL) throw new Error("unsupported_machine_protocol");
      } else if (this.config.getToken) {
        token = await this.config.getToken();
        if (this.closed || epoch !== this.connectEpoch) return;
      } else throw new Error("relay_admission_required");
    } catch (error) {
      if (this.closed || epoch !== this.connectEpoch) return;
      this.failAllRefreshes();
      const step = admissionStep(error, this.boundedRetries);
      this.boundedRetries = step.bounded;
      if (step.state) this.setMachine(step.state);
      return step.blocked ? this.setBlocked(step.blocked) : this.reconnectLater(step.retryAfterMs);
    }
    if (this.closed || epoch !== this.connectEpoch) return;
    // Un WebSocket de navegador no puede poner Authorization; el relay rechaza el token en la query.
    const protocols = [protocol, `${this.config.getAdmission ? "ticket" : "bearer"}.${token}`];
    let socket: SocketLike;
    try {
      socket = this.factory(target, protocols);
    } catch {
      this.failAllRefreshes();
      return this.reconnectLater();
    }
    // Si una admisión de encendido toma el control mientras un socket viejo sigue en CONNECTING, lo sustituimos directo.
    if (prefetched && this.socket !== null && this.socket.readyState !== OPEN) {
      const stale = this.socket;
      this.socket = null;
      this.clearStableTimer();
      stale.close(1000);
    }
    // Relevo (machine-session.v1, «sin renovación»): el socket vivo sigue recibiendo hasta que el nuevo abre.
    const handover = this.socket !== null;
    if (handover) {
      this.next?.close(1000);
      this.next = socket;
    } else this.socket = socket;
    let opened = false;
    const stopDeadline = connectDeadline(socket);
    socket.onopen = () => {
      if (this.socket !== socket && this.next !== socket) return;
      stopDeadline();
      if (this.config.getAdmission && socket.protocol !== protocol) return this.close();
      opened = true;
      if (this.next === socket) {
        const previous = this.socket;
        this.next = null;
        this.socket = socket;
        this.clearStableTimer();
        this.live.stop();
        clearTimeout(this.waiting?.timer);
        this.waiting = null;
        previous?.close(1000);
      }
      this.clearStableTimer();
      const stableMs = this.config.stableSessionMs ?? STABLE_SESSION_MS;
      if (stableMs <= 0) {
        this.attempt = 0;
        this.boundedRetries = 0;
      } else {
        this.stableTimer = setTimeout(() => {
          this.stableTimer = undefined;
          if (this.closed || this.socket !== socket) return;
          this.attempt = 0;
          this.boundedRetries = 0;
        }, stableMs);
      }
      this.dropped = false;
      this.token = token;
      this.admissionEpoch += 1;
      if (!this.config.getAdmission) this.scheduleRenew(tokenExpiry(token));
      else if (sessionExpires !== null) {
        // Antes de `session_expires_at`: renueva en el canal si el relay lo anuncia; si no, ticket nuevo y socket nuevo.
        clearTimeout(this.renew);
        const end = sessionExpires;
        const remaining = end - Date.now();
        const margin = Math.min(ADMISSION_RENEW_BEFORE, Math.max(100, remaining / 10));
        this.renew = setTimeout(() => void this.renewAdmission(socket, end), Math.max(1, remaining - margin));
      }
      this.live.start();
      if (this.cursor.subscribed) this.send(this.cursor.frame());
      for (const call of this.pending.values()) {
        if (call.awaitingRefresh) continue;
        socket.send(call.message);
        call.on = socket;
        call.sentEpoch = this.admissionEpoch;
      }
      this.finishActiveRenewal(true);
      for (const listener of this.linkListeners) listener(true);
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.receive(event.data);
    };
    socket.onerror = () => {};
    socket.onclose = (event) => {
      stopDeadline();
      // Revocación, licencia o reemplazo: terminales también en el socket de relevo (machine-session.v1, «Vida del socket»).
      const terminal = event.code === REVOKED || event.code === REPLACED || (this.config.getAdmission !== undefined && event.code === TICKET_CONTEXT_REVOKED);
      if (this.next === socket) {
        this.next = null;
        if (terminal) {
          const previous = this.socket;
          this.socket = null;
          this.clearStableTimer();
          this.live.stop();
          clearTimeout(this.renew);
          clearTimeout(this.waiting?.timer);
          this.waiting = null;
          if (previous) {
            previous.close(1000);
            this.lost(null);
          }
          if (event.code === REVOKED && event.reason === "license_required") return this.setBlocked("license_required");
          if (event.code === REVOKED || (this.config.getAdmission && event.code === TICKET_CONTEXT_REVOKED)) this.config.onUnauthorized?.();
          return this.close();
        }
        // El relevo falló antes de abrir por causa no terminal: la sesión viva sigue y se reintenta con otro ticket.
        this.clearStableTimer();
        this.failAllRefreshes();
        if (this.socket) return this.reconnectLater();
      } else if (this.socket !== socket) return;
      if (terminal && this.next) {
        this.next.close(1000);
        this.next = null;
      }
      if (this.next && this.socket === socket) {
        // El viejo cerró durante el relevo por otra causa: el nuevo toma la sesión al abrir.
        this.socket = null;
        this.clearStableTimer();
        this.live.stop();
        return this.lost(socket);
      }
      this.socket = null;
      this.clearStableTimer();
      this.live.stop();
      clearTimeout(this.renew);
      clearTimeout(this.waiting?.timer);
      this.waiting = null;
      this.failAllRefreshes();
      // Lo que estaba en vuelo dice por qué si la sesión termina aquí (licencia, revocación, reemplazo).
      this.lost(event.code === REPLACED || event.code === REVOKED && (event.reason === "license_required" || !!this.config.getAdmission) || (!!this.config.getAdmission && event.code === TICKET_CONTEXT_REVOKED) ? null : socket);
      // Sin licencia no se reintenta en bucle: la sesión espera a `retry()`.
      if (event.code === REVOKED && event.reason === "license_required") return this.setBlocked("license_required");
      if (this.config.getAdmission && (event.code === TICKET_CONTEXT_REVOKED || event.code === REVOKED)) {
        this.config.onUnauthorized?.();
        return this.close();
      }
      if (event.code === REVOKED) this.config.onUnauthorized?.();
      if (!opened && this.config.probe) return void this.afterFailedUpgrade();
      // 4005: el token venció sin renovarse; la reconexión pide uno nuevo.
      // Otra sesión ocupó el lugar de esta computadora: reconectar la echaría a su vez.
      // Con ticket, `4005` (vencimiento de la sesión del puente) cae en `reconnectLater`: otro ticket y otra conexión.
      if (event.code === REPLACED) return this.close();
      this.reconnectLater();
    };
  }

  /**
   * Antes de que venza el token de la sesión manda uno nuevo por `auth`, sin
   * reconectar: el token de cliente del escritorio dura 10 min.
   */
  private scheduleRenew(expires: number | null) {
    clearTimeout(this.renew);
    if (expires === null || this.closed) return;
    const wait = Math.max(1_000, expires - Date.now() - RENEW_BEFORE);
    this.renew = setTimeout(() => void this.renewNow(expires), wait);
  }

  private async renewNow(expires: number) {
    if (this.closed || !this.connected()) return;
    let next: string;
    try {
      next = this.config.getToken ? await this.config.getToken() : "";
    } catch {
      next = this.token ?? "";
    }
    if (this.closed || !this.connected()) return;
    // Quien da el token aún tiene el mismo: se vuelve a pedir en un rato, mientras no venza.
    if (!next || next === this.token) {
      if (Date.now() + RENEW_RETRY < expires) this.renew = setTimeout(() => void this.renewNow(expires), RENEW_RETRY);
      return;
    }
    this.token = next;
    this.send({ type: "auth", token: next });
    // Hasta que el relay confirme, el plazo es el del token nuevo.
    this.scheduleRenew(tokenExpiry(next));
  }

  private async afterFailedUpgrade() {
    const why = await this.config.probe?.().catch(() => null);
    if (this.closed) return;
    if (why) return this.setBlocked(why);
    this.reconnectLater();
  }

  private setBlocked(blocked: Blocked | null) {
    if (this.stopped === blocked) return;
    this.stopped = blocked;
    if (blocked) {
      this.cancelRetry();
      this.clearStableTimer();
      this.failAllRefreshes();
      for (const [id, call] of this.pending) {
        clearTimeout(call.timer);
        call.reject({ code: blocked });
        this.pending.delete(id);
      }
    }
    for (const listener of this.blockedListeners) listener(blocked);
  }

  private waiting: { socket: SocketLike; gen: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** El socket de un relevo, abierto mientras `socket` sigue vivo; toma la sesión cuando abre. */
  private next: SocketLike | null = null;

  private failAllRefreshes() {
    const active = this.activeRenewal;
    const queued = this.queuedRefresh;
    this.activeRenewal = null;
    this.queuedRefresh = null;
    if (active) for (const resolve of active.waiters) resolve(false);
    if (queued) for (const resolve of queued.waiters) resolve(false);
  }

  private finishActiveRenewal(ok: boolean) {
    const active = this.activeRenewal;
    this.activeRenewal = null;
    if (active) for (const resolve of active.waiters) resolve(ok);
    const queued = this.queuedRefresh;
    if (!queued) return;
    this.queuedRefresh = null;
    if (!ok || this.closed || this.stopped || this.paused || !this.connected() || !this.socket) {
      for (const resolve of queued.waiters) resolve(false);
      return;
    }
    const socket = this.socket;
    const gen = ++this.renewalGen;
    this.activeRenewal = { kind: "explicit", gen, promise: queued.promise, waiters: queued.waiters };
    void this.runAdmissionRenewal(socket, gen, null);
  }

  /**
   * Renueva ahora la admisión de la sesión abierta (en el canal si el relay lo anuncia; si no, relevo con ticket nuevo).
   * Llamadas concurrentes comparten una sola petición de ticket; si ya corre una renovación periódica anterior,
   * encadena una renovación fresca al terminar para no resolver con permisos previos a esta llamada.
   */
  refreshAdmission(): Promise<boolean> {
    if (this.closed || this.stopped || this.paused || !this.config.getAdmission) return Promise.resolve(false);
    this.prefetchedAdmission = null;
    if (!this.connected() || !this.socket) return Promise.resolve(false);
    if (this.activeRenewal?.kind === "explicit") return this.activeRenewal.promise;
    if (this.activeRenewal?.kind === "periodic") {
      if (!this.queuedRefresh) {
        const waiters: Array<(ok: boolean) => void> = [];
        const promise = new Promise<boolean>((resolve) => {
          waiters.push(resolve);
        });
        this.queuedRefresh = { promise, waiters };
      }
      return this.queuedRefresh.promise;
    }
    const socket = this.socket;
    const gen = ++this.renewalGen;
    const waiters: Array<(ok: boolean) => void> = [];
    const promise = new Promise<boolean>((resolve) => {
      waiters.push(resolve);
    });
    this.activeRenewal = { kind: "explicit", gen, promise, waiters };
    void this.runAdmissionRenewal(socket, gen, null);
    return promise;
  }

  /** Antes de `session_expires_at`: renueva dentro del canal si el relay lo anuncia; si no, o si falla, reabre. */
  private renewAdmission(socket: SocketLike, end: number) {
    if (this.closed || this.stopped || this.paused || this.socket !== socket || !this.connected()) return;
    if (this.activeRenewal) return;
    const gen = ++this.renewalGen;
    this.activeRenewal = { kind: "periodic", gen, promise: Promise.resolve(true), waiters: [] };
    void this.runAdmissionRenewal(socket, gen, end);
  }

  private async runAdmissionRenewal(socket: SocketLike, gen: number, end: number | null) {
    if (this.closed || this.stopped || this.paused || this.socket !== socket || !this.connected()) {
      if (this.activeRenewal?.gen === gen) this.failAllRefreshes();
      return;
    }
    if (!this.config.renewInChannel?.() || !this.config.getAdmission) {
      this.reopen(socket);
      return;
    }
    let ticket: string;
    try {
      ticket = (await this.config.getAdmission()).ticket;
    } catch {
      if (this.activeRenewal?.gen !== gen) return;
      if (end !== null) this.reopen(socket);
      else this.failAllRefreshes();
      return;
    }
    if (this.closed || this.stopped || this.paused || this.socket !== socket || !this.connected()) {
      if (this.activeRenewal?.gen === gen) this.failAllRefreshes();
      return;
    }
    if (this.activeRenewal?.gen !== gen) return;
    clearTimeout(this.waiting?.timer);
    this.send({ type: "auth", ticket });
    // Un relay que no contesta (o contesta con error) no deja caer la sesión: se reabre antes del fin.
    const wait =
      end !== null
        ? Math.max(500, Math.min(ADMISSION_RENEW_WAIT, end - Date.now() - 1_000))
        : ADMISSION_RENEW_WAIT;
    this.waiting = {
      socket,
      gen,
      timer: setTimeout(() => {
        if (this.waiting?.gen !== gen) return;
        this.waiting = null;
        this.reopen(socket);
      }, wait),
    };
  }

  /** La respuesta del relay a una renovación en el canal: `{auth, expires_at}` o `{auth, error}`. */
  private admissionAnswered(message: { expires_at?: unknown; error?: unknown }) {
    const waiting = this.waiting;
    if (!waiting || this.socket !== waiting.socket || this.activeRenewal?.gen !== waiting.gen) return;
    clearTimeout(waiting.timer);
    this.waiting = null;
    const end = timeOf(message.expires_at);
    if (message.error || end === null) return this.reopen(waiting.socket);
    this.admissionEpoch += 1;
    clearTimeout(this.renew);
    const remaining = end - Date.now();
    const margin = Math.min(ADMISSION_RENEW_BEFORE, Math.max(100, remaining / 10));
    this.renew = setTimeout(() => void this.renewAdmission(waiting.socket, end), Math.max(1, remaining - margin));
    this.finishActiveRenewal(true);
  }

  /** Cambia de sesión del puente antes de que venza: cierra esta (sin avisar de un corte) y abre otra con un ticket nuevo. */
  /** Ticket nuevo y socket nuevo; el viejo sigue vivo hasta que el nuevo abre y entonces se cierra con `1000` (machine-session.v1). */
  private reopen(socket: SocketLike) {
    if (this.closed || this.stopped || this.paused || this.socket !== socket) {
      this.failAllRefreshes();
      return;
    }
    clearTimeout(this.waiting?.timer);
    this.waiting = null;
    void this.connect();
  }

  private reconnectLater(retryAfterMs?: number) {
    if (this.closed || this.paused) return;
    const effectiveAttempt = this.config.isHidden?.() ? Math.max(this.attempt, BACKOFF.length - 1) : this.attempt;
    const wait = reconnectDelayMs(effectiveAttempt, retryAfterMs, this.config.random);
    this.attempt += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect();
    }, wait);
  }

  /** El socket vivo dejó de contestar (pings, o la prueba al volver): se cierra y se reconecta. */
  private dead() {
    const socket = this.socket;
    this.socket = null;
    this.clearStableTimer();
    clearTimeout(this.waiting?.timer);
    this.waiting = null;
    this.failAllRefreshes();
    socket?.close(4000, "ping");
    this.lost(socket);
    this.reconnectLater();
  }

  private setMachine(state: MachineState) {
    this.machine = state;
    for (const listener of this.stateListeners) listener(state);
  }

  private receive(data: unknown) {
    this.live.heard();
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (message.type) {
      case "result": {
        const id = String(message.id);
        const call = this.pending.get(id);
        if (!call) return;
        const failure = message.error !== undefined && message.error !== null ? (message.error as RelayFailure) : null;
        if (
          failure?.code === "workspace_forbidden" &&
          !call.retriedWorkspaceForbidden &&
          this.config.getAdmission &&
          !this.closed &&
          !this.stopped
        ) {
          // El relay rechaza `workspace_forbidden` antes de enviar la llamada al motor: renovar una sola vez y repetir es seguro.
          call.retriedWorkspaceForbidden = true;
          call.on = null;
          call.awaitingRefresh = true;
          const alreadyRefreshed = call.sentEpoch !== undefined && this.admissionEpoch > call.sentEpoch;
          const refresh = alreadyRefreshed ? Promise.resolve(true) : this.refreshAdmission();
          void refresh.then((ok) => {
            if (this.pending.get(id) !== call) return;
            call.awaitingRefresh = false;
            if (!ok || this.closed || this.stopped || !this.connected()) {
              this.pending.delete(id);
              clearTimeout(call.timer);
              call.reject(failure);
              return;
            }
            call.on = this.socket;
            call.sentEpoch = this.admissionEpoch;
            this.socket!.send(call.message);
          });
          return;
        }
        this.pending.delete(id);
        clearTimeout(call.timer);
        if (failure) call.reject(failure);
        else {
          const cached = message.cached as Cached | undefined;
          const deferred = message.deferred as { queued_at: string } | undefined;
          call.resolve({
            value: message.value ?? null,
            cached: cached && typeof cached === "object" ? cached : null,
            deferred: deferred && typeof deferred === "object" ? deferred : null,
          });
        }
        return;
      }
      case "events": {
        const page = this.cursor.receive(message);
        if (page) for (const listener of this.eventListeners) listener(page);
        return;
      }
      case "state":
        return this.setMachine(String(message.state) as MachineState);
      case "deferred": {
        const actions = Array.isArray(message.actions) ? (message.actions as DeferredAction[]) : [];
        const done = Array.isArray(message.done) ? (message.done as DeferredFrame["done"]) : [];
        this.queue = { actions, done };
        for (const listener of this.deferredListeners) listener(this.queue);
        return;
      }
      case "outbound": {
        const items = Array.isArray(message.items) ? (message.items as OutboundIntent[]) : [];
        const done = Array.isArray(message.done) ? (message.done as OutboundFrame["done"]) : [];
        this.outboundQueue = { items, done };
        for (const listener of this.outboundListeners) listener(this.outboundQueue);
        return;
      }
      case "engine": {
        const text = (v: unknown) => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
        this.engineInfo = {
          contract: text(message.contract), host_version: text(message.host_version),
          ...(Array.isArray(message.service_features) ? { service_features: message.service_features.filter((feature): feature is string => typeof feature === "string") } : {}),
        };
        for (const listener of this.engineListeners) listener(this.engineInfo);
        return;
      }
      case "auth":
        if (this.config.getAdmission) return this.admissionAnswered(message);
        this.scheduleRenew(timeOf(message.expires_at) ?? (this.token ? tokenExpiry(this.token) : null));
        return;
      case "ping":
        this.send({ type: "pong", t: message.t });
        return;
    }
  }
}
