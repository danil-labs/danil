/**
 * Si el socket de una sesión de relay sigue vivo. Un ping cada `PING_EVERY`; sin ningún frame en
 * `MISSED_PINGS` vueltas, el socket está muerto.
 */
import { MISSED_PINGS, PING_EVERY } from "../model/relay-frames.ts";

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

  private tick() {
    if (this.missed >= MISSED_PINGS) {
      this.stop();
      return this.dead();
    }
    this.missed += 1;
    this.ping();
  }
}

