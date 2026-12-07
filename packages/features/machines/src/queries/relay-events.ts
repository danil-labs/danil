/**
 * La suscripción a eventos de una sesión de relay: desde qué cursor (y de qué arranque del motor) se
 * pide, qué página ya se entregó y cuándo una página es un replay. Movido tal cual de `relay.ts`.
 */
import { EventRecovery } from "../model/event-recovery.ts";
import { type EventsPage, requestId } from "../model/relay-frames.ts";

export class EventCursor {
  subscribed = false;
  private after: number | null = null;
  private replaying = false;
  private replayId: string | undefined;
  private deliveredCheckpoint: { runtime: string; cursor: number } | null = null;
  private readonly eventRecovery = new EventRecovery();
  private afterRuntime: string | null = null;

  subscribe(after: number | null) {
    this.subscribed = true;
    if (this.after !== after) this.afterRuntime = null;
    this.after = after;
  }

  /** El frame `subscribe` de un socket nuevo (o de otra suscripción): la recuperación empieza de cero. */
  frame(): object {
    this.eventRecovery.reset();
    this.deliveredCheckpoint = null;
    this.replaying = true;
    this.replayId = requestId();
    return { type: "subscribe", after: this.after, recovery: 1, ...(this.afterRuntime ? { runtime: this.afterRuntime } : {}) };
  }

  /** La página que se entrega por un frame `events`, o `null` si no se entrega (ya entregada o en recuperación). */
  receive(message: Record<string, unknown>): EventsPage | null {
    const restored = this.eventRecovery.receive(message as unknown as EventsPage);
    let page = message as unknown as EventsPage;
    if (restored.handled) {
      if (!restored.page) return null;
      page = restored.page;
    }
    const cursor = typeof page.cursor === "number" && Number.isSafeInteger(page.cursor) && page.cursor >= 0 ? page.cursor : null;
    const runtime = typeof page.runtime === "string" && page.runtime.length ? page.runtime : null;
    const previous = this.deliveredCheckpoint;
    const failed = message.error !== undefined && message.error !== null;
    const restarted = runtime !== null && previous !== null && runtime !== previous.runtime;
    // A subscription's first checkpoint is admissible even when it equals its resume cursor.
    if (!failed && !page.gap && runtime && cursor !== null && previous?.runtime === runtime && cursor <= previous.cursor) return null;
    if (!failed && runtime && cursor !== null && (!previous || restarted || cursor > previous.cursor)) {
      this.deliveredCheckpoint = { runtime, cursor };
      this.after = cursor;
      this.afterRuntime = runtime;
    } else if (!failed && !previous && cursor !== null) this.after = cursor;
    if (failed) return page;
    if (restored.handled) {
      this.replaying = false;
      return { ...page, replay: true, replayId: JSON.stringify([this.replayId, page.recovery?.id]) };
    }
    if (runtime && previous?.runtime === runtime && page.events) page.events = page.events.filter(event => !Number.isSafeInteger(event.seq) || event.seq! > previous.cursor);
    if (restarted || page.gap) { this.replaying = true; this.replayId = requestId(); }
    if (!this.replaying && page.replay === true) this.replayId = requestId();
    const replay = this.replaying || page.replay === true;
    this.replaying = page.replay === true;
    return { ...page, replay, replayId: replay ? this.replayId : undefined };
  }
}
