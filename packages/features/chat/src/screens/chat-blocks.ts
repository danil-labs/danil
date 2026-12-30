import type { ObservedTurnActivity as TurnActivity } from "../model/activityObservation";
import { t } from "../../../../ui/src/lib/i18n";
import { stripNextSteps } from "../../../../ui/src/lib/chat/nextSteps";
import { pasoDe, pasoDeSistema } from "../../../../ui/src/lib/steps";
import { visibleActivityMessages } from "../model/activityBlocks";
import { createChatBlocksCache } from "../model/chatBlocksCache";
import type { Msg } from "../model/messageTypes";
import { createBlockKeys } from "../model/threadRows";
import type { Lectura } from "../model/threadWindow";
import type { createChatComposerState } from "./chat-composer-state";
import { claseDeSistema, claveDeBloque, esInterrupcion, textoDeSistema, textoVisible, type Bloque } from "./chat-model";
import type { ChatProps } from "./chat-props";
import { createEffect, createMemo, on, untrack } from "solid-js";

const EMPTY_ACTIVITY_OWNERS = new Map<Msg, TurnActivity<Msg>>();

/** Lo que el bloque usa del cuerpo de Chat. */
export type ChatBlocksDeps = { razonamientos: ReturnType<typeof createChatComposerState>["razonamientos"]; setRazonamientos: ReturnType<typeof createChatComposerState>["setRazonamientos"]; setTrabajos: ReturnType<typeof createChatComposerState>["setTrabajos"]; trabajos: ReturnType<typeof createChatComposerState>["trabajos"] };

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatBlocks(props: ChatProps, deps: ChatBlocksDeps) {
  const { razonamientos, setRazonamientos, setTrabajos, trabajos } = deps;
  /**
   * El turno que no cerró se queda fuera: un fallo es lo único de esa
   * tira que cambia lo que hay que hacer después, no entra en nada plegable.
   */
  const handoffStarting = () => Boolean(props.handoff && props.handoff.phase !== "waiting-close");
  const activityBlocked = () => Boolean(handoffStarting() || props.permission || props.esperando || props.reintento || props.enFondo || props.machineWait);
  const isCurrentActivity = (activity: TurnActivity<Msg> | undefined) => !!activity && (activity.active || activity.key === props.activities?.at(-1)?.key);
  const activityOwners = createMemo(() => {
    const list = props.activities;
    if (!list?.length) return EMPTY_ACTIVITY_OWNERS;
    return new Map(list.flatMap(activity => activity.messages.map(message => [message, activity] as const)));
  });
  const blocksCache = createChatBlocksCache();
  const blockHelpers = {
    isInterruption: esInterrupcion,
    systemStep: (m: Msg) => (m.meta === "usó" ? pasoDe(m.text) : pasoDeSistema(claseDeSistema(m.meta), textoDeSistema(m))),
  };
  // Mismo objeto mientras no cambie el idioma: la caché de bloques lo compara.
  const mcpNoticeLabels = createMemo(() => ({
    "chat.notice.free_router_mcp_unavailable": t("chat.notice.free_router_mcp_unavailable"),
    "chat.notice.mcp_reserved_env": t("chat.notice.mcp_reserved_env"),
  }));
  const bloques = createMemo<Bloque[]>((prev) =>
    blocksCache.build(
      {
        msgs: props.msgs,
        activities: props.activities ?? [],
        activityOwners: activityOwners(),
        busy: Boolean(props.busy),
        hasHandoff: Boolean(props.handoff),
        mcpNoticeLabels: mcpNoticeLabels(),
        helpers: blockHelpers,
      },
      prev,
    ),
  );
  const searchMessages = () => bloques().flatMap((block, index) => {
    const messages = visibleActivityMessages(block).filter(message => ["user", "agent"].includes(message.role) && !message.shell && !message.permission);
    const message = messages.at(-1);
    if (!message || !["user", "agent"].includes(message.role) || message.shell || message.permission) return [];
    const named = message.author?.name?.trim() || message.encargado || message.fromTask?.title || "";
    const speaker = named || (message.role === "agent" && message.agent
      ? (props.agents.find((agent) => agent.id === message.agent)?.label ?? message.agent)
      : null);
    return [{
      block: index,
      text: messages.map(message => message.role === "agent" ? stripNextSteps(textoVisible(message.text)) : message.text).join("\n\n"),
      markdown: message.role === "agent",
      role: message.role as "user" | "agent",
      speaker,
      at: typeof message.at === "number" ? message.at : undefined,
    }];
  });

  type ClavesCache = {
    gen: number;
    bloques: readonly Bloque[];
    rawKeys: (string | null)[];
    result: { lista: string[]; deBloque: Map<Bloque, string>; deClave: Map<string, Bloque> };
  };
  const clavesDeBloques = createBlockKeys();
  let clavesGen = 0;
  let clavesCache: ClavesCache | null = null;
  const claves = createMemo(on(() => props.conversacion, (conversacion, anterior) => {
    if (anterior !== undefined && anterior !== conversacion) {
      clavesDeBloques.reset();
      blocksCache.reset();
      clavesGen++;
      clavesCache = null;
    }
  }));
  const rawKeyOf = (b: Bloque) => (b.activity ? `activity:${b.activity.key}` : props.msgs[b.i]?.clave ?? null);
  const clavesDelHilo = createMemo(() => {
    claves();
    const lista = bloques();
    if (clavesCache && clavesCache.gen === clavesGen && clavesCache.bloques.length === lista.length) {
      let keysSame = true;
      for (let k = 0; k < lista.length; k++) {
        if (lista[k] === clavesCache.bloques[k]) continue;
        if (rawKeyOf(lista[k]) !== clavesCache.rawKeys[k]) {
          keysSame = false;
          break;
        }
      }
      if (keysSame) {
        const { deBloque, deClave } = clavesCache.result;
        for (let k = 0; k < lista.length; k++) {
          const oldB = clavesCache.bloques[k];
          const newB = lista[k];
          if (oldB === newB) continue;
          const assignedKey = clavesCache.result.lista[k];
          deBloque.delete(oldB);
          deBloque.set(newB, assignedKey);
          deClave.set(assignedKey, newB);
        }
        clavesCache.bloques = lista;
        return clavesCache.result;
      }
    }
    const rawKeys = lista.map(rawKeyOf);
    const asignadas = clavesDeBloques.assign(rawKeys);
    // Por clave y no por índice: al anteponer, un índice viejo sobre los bloques nuevos es otra fila y su contenido se rehace.
    const result = { lista: asignadas, deBloque: new Map(lista.map((b, k) => [b, asignadas[k]])), deClave: new Map(lista.map((b, k) => [asignadas[k], b])) };
    clavesCache = { gen: clavesGen, bloques: lista, rawKeys, result };
    return result;
  });
  // La fila que nace viva hereda su pliegue al cerrarse el turno: su clave deja
  // de ser provisional y, sin esto, el bloque se cerraba solo al guardarse.
  const heredarPliegues = (renombradas: readonly [string, string][]) => {
    const trabajosAntes = untrack(trabajos);
    const razonamientosAntes = untrack(razonamientos);
    const siguientesTrabajos: Record<string, boolean> = { ...trabajosAntes };
    const siguientesRazonamientos: Record<string, boolean> = { ...razonamientosAntes };
    let tocaTrabajos = false;
    let tocaRazonamientos = false;
    for (const [vieja, nueva] of renombradas) {
      const antes = claveDeBloque(vieja);
      const despues = claveDeBloque(nueva);
      if (antes in trabajosAntes) {
        siguientesTrabajos[despues] = trabajosAntes[antes];
        tocaTrabajos = true;
      }
      for (const clave of Object.keys(razonamientosAntes)) {
        if (clave !== antes && !clave.startsWith(`${antes}:razonamiento:`)) continue;
        siguientesRazonamientos[despues + clave.slice(antes.length)] = razonamientosAntes[clave];
        tocaRazonamientos = true;
      }
    }
    if (tocaTrabajos) setTrabajos(siguientesTrabajos);
    if (tocaRazonamientos) setRazonamientos(siguientesRazonamientos);
  };
  createEffect(() => {
    clavesDelHilo();
    const renombradas = clavesDeBloques.takeRenames();
    if (renombradas.length) heredarPliegues(renombradas);
  });
  const claveFila = (b: Bloque) => claveDeBloque(b.activity ? `activity:${b.activity.key}` : props.msgs[b.i]?.clave ?? clavesDelHilo().deBloque.get(b) ?? String(b.i));
  const bloqueDeLectura = (lectura: Lectura) => {
    const at = clavesDelHilo().lista.indexOf(lectura.clave);
    return at < 0 ? null : at;
  };
  return { activityBlocked, bloqueDeLectura, bloques, claveFila, clavesDelHilo, handoffStarting, isCurrentActivity, searchMessages };
}
