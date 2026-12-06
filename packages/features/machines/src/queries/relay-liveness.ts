/**
 * Si el socket de una sesión de relay sigue vivo. Un ping cada `PING_EVERY`; sin ningún frame en
 * `MISSED_PINGS` vueltas, el socket está muerto. Al volver a la ventana, `check()` manda un ping que
 * debe contestarse en `PROBE_DEADLINE`. Abrir también tiene plazo (`connectDeadline`).
 */
import { CONNECT_DEADLINE, MISSED_PINGS, PING_EVERY, PROBE_DEADLINE, type SocketLike } from "../model/relay-frames.ts";

export class Liveness {
  private missed = 0;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private probe: ReturnType<typeof setTimeout> | undefined;
  private readonly ping: () => void;
  private readonly dead: () => void;

  /** `ping` manda el frame; `dead`, el socket no contestó a tiempo. */
  constructor(ping: () => void, dead: () => void) {
    this.ping = ping;
    this.dead = dead;
  }

  /** El socket abrió (o tomó la sesión en un relevo): empieza a contar desde cero. */
  start() {
    this.stop();
    this.pinger = setInterval(() => this.tick(), PING_EVERY);
  }

  /** Llegó un frame: el socket vive. */
  heard() {
    this.missed = 0;
    clearTimeout(this.probe);
    this.probe = undefined;
  }

  stop() {
    clearInterval(this.pinger);
    clearTimeout(this.probe);
    this.pinger = undefined;
    this.probe = undefined;
    this.missed = 0;
  }

  /** Prueba el socket ya: sin un frame en `PROBE_DEADLINE`, está muerto. Una prueba en curso no se repite. */
  check() {
    if (this.pinger === undefined || this.probe !== undefined) return;
    this.ping();
    this.probe = setTimeout(() => {
      this.stop();
      this.dead();
    }, PROBE_DEADLINE);
  }

  private tick() {
    if (this.missed >= MISSED_PINGS) {
      this.stop();
      return this.dead();
    }
    this.missed += 1;
    this.ping();
  }
}

/**
 * Un handshake que no abre en `CONNECT_DEADLINE` se cierra y se trata como un cierre sin abrir
 * (`1006`): la sesión sigue su backoff. Un handshake colgado retiene los demás al mismo host
 * (RFC 6455 § 4.1). Devuelve cómo cancelar el plazo (al abrir o al cerrar).
 */
export function connectDeadline(socket: SocketLike): () => void {
  const timer = setTimeout(() => {
    if (socket.readyState === 1) return;
    const onclose = socket.onclose;
    socket.close();
    // El navegador avisa el cierre después; la sesión no lo espera (un segundo aviso del mismo socket se ignora).
    onclose?.({ code: 1006, reason: "connect_timeout" });
  }, CONNECT_DEADLINE);
  return () => clearTimeout(timer);
}
