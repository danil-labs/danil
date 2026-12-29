/**
 * La cuenta del teléfono en la web, por el borde (`EXPO_PUBLIC_DANIL_EDGE_ORIGIN`), igual que la
 * web y Desk: la sesión es la cookie HttpOnly del borde y ningún token llega a JS. El estado lo
 * lleva `edgeSession.ts`: solo un 401 es «sin sesión», y salir solo cuenta si el borde lo confirma.
 */
import type { EdgeDeployment } from "../../../../packages/platform-client/src/edge.ts";
import { createOrganizationSelection, type OrganizationState } from "../../../../packages/platform-client/src/organizations.ts";
import { sessionEndedChannel } from "../../../../packages/session/src/session-ended.ts";
import { clearSessionCopies, hasSessionCopies } from "../../../../packages/session/src/session-storage.ts";
import { sealSessionCopies } from "../../../../packages/ui/src/lib/session-copies.ts";
import { readCompatStorage, removeCompatStorage, writeCompatStorage } from "../../../../packages/ui/src/lib/legacyCompat.ts";
import { useCallback, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import type { Account, AccountSession } from "./account";
import { edgeMachinesPlane } from "./controlPlane";
import { edgeControlPlane, relayOriginsOf } from "./edge";
import { callContext, chosenOrgOf, chosenOrgText, reloadsAfterChoosing } from "./edge-sessions";
import { type EdgeSession, type EdgeSessionState, edgeSession } from "./edgeSession";
import { closeSession } from "./free-router-pass";
import { clearMobileGithubCache } from "./githubCache";
import { LEGACY_SW_RELOADED, clearLegacyServiceWorkers } from "./update";
import { WEB_BASE } from "./alpha-mode";

/** Marca de «salió a propósito»: la entrada no vuelve a abrir WorkOS sola (`signin.tsx`). */
export const SIGNED_OUT = "danil.web.signed-out";
/** La última organización elegida en esta pestaña: si identity no la deja por omisión, la recarga vuelve a ella. */
const CHOSEN_ORG = "danil.web.chosen-org";
const chosenOrg = () => chosenOrgOf(readCompatStorage(window.sessionStorage, CHOSEN_ORG));
/** Cuándo se abrió WorkOS sola por última vez, hasta que alguien entra (`opensLoginAlone`). */
export const AUTO_LOGIN = "danil.web.auto-login";

export function EdgeAccountProvider({ children, context: Provided, deployment }: { children: ReactNode; context: Context<Account | null>; deployment: EdgeDeployment }) {
  const [state, setState] = useState<EdgeSessionState>({ kind: "loading" });
  const [session, setSession] = useState<EdgeSession | null>(null);
  const current = useRef<EdgeSession | null>(null);
  current.current = session;
  const contextRef = useRef<string | null>(null);
  const orgRef = useRef<string | null>(null);
  const [contextId, setContextId] = useState<string | null>(null);
  const [contexts, setContexts] = useState<readonly string[]>([]);
  const [sessionsReady, setSessionsReady] = useState(false);
  const reportSelection = useRef<() => void>(() => {});
  contextRef.current = contextId;
  // Un 401 de cualquier llamada vuelve a preguntar a identity: solo él decide si la sesión terminó.
  const edge = useMemo(
    () =>
      edgeControlPlane(deployment, {
        relayOrigins: relayOriginsOf(process.env.EXPO_PUBLIC_DANIL_RELAY_ORIGINS),
        onUnauthorized: () => void current.current?.recheck(),
        context: () => contextRef.current,
        organization: () => orgRef.current,
        onSelectionRequired: () => reportSelection.current(),
        entered: () => current.current?.context() ?? null,
      }),
    [deployment],
  );
  const plane = useMemo(() => edgeMachinesPlane(edge, contextId), [edge, contextId]);

  useEffect(() => {
    const made = edgeSession(
      { ...edge.identity, signedIn: edge.signedIn },
      { copies: hasSessionCopies, remembered: chosenOrg, initialAttempts: 3 },
    );
    // La sesión pudo terminar en otra pestaña o con la página oculta: al avisar o al volver, se pregunta.
    const ended = sessionEndedChannel(() => void made.check());
    let before: string | null = null;
    // Se borra aquí, antes de publicar el estado: con él, `/signin` se va al login y la página se descarga.
    const forget = (who: string[] | null, person: string | null) => {
      if (who && !who.length) clearSessionCopies();
      else if (who && person && !who.includes(person)) clearSessionCopies(person);
    };
    const off = made.subscribe(() => {
      const next = made.state();
      const person = next.kind === "signed_in" ? next.person.id : null;
      if (next.kind === "signed_out" || (person && before && before !== person)) {
        clearMobileGithubCache();
        if (next.kind === "signed_out") {
          removeCompatStorage(window.sessionStorage, CHOSEN_ORG);
          forget(next.people, before);
        }
        // `me` pudo pasar a otra cuenta con la anterior viva: solo se borra lo de quien ya no está.
        else { const gone = before; void made.people().then((who) => forget(who, gone)); }
        if (before) ended.announce();
      }
      if (person) {
        removeCompatStorage(window.sessionStorage, SIGNED_OUT);
        removeCompatStorage(window.sessionStorage, AUTO_LOGIN);
        sealSessionCopies(false);
      }
      before = person;
      setState(next);
    });
    setSession(made);
    void made.load();
    // Si una instalación previa (PWA vieja en raíz) dejó otro Service Worker controlando la ventana, se retira.
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void clearLegacyServiceWorkers(navigator.serviceWorker, `${WEB_BASE}m/`, window.location.origin).then((cleaned) => {
        if (!cleaned) return;
        try {
          if (window.sessionStorage.getItem(LEGACY_SW_RELOADED)) return;
          window.sessionStorage.setItem(LEGACY_SW_RELOADED, "1");
        } catch {}
        window.location.reload();
      });
    }
    const onVisible = () => { if (document.visibilityState === "visible") void made.resume(); };
    const onOnline = () => void made.resume();
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void made.resume(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
      ended.close();
      off();
      made.stop();
    };
  }, [edge]);

  const person = state.kind === "signed_in" ? state.person : null;
  const unauthorized = useCallback(async () => (session ? session.recheck() : true), [session]);
  const retry = useCallback(() => (session ? session.retry() : Promise.resolve()), [session]);
  const signOut = useCallback(async () => {
    await closeSession(session);
    writeCompatStorage(window.sessionStorage, SIGNED_OUT, "1");
  }, [session]);

  // El selector compartido con la web y Desk: con una sola organización la elige; al cambiar, la página se relee entera.
  const personId = person?.id ?? null;
  const selection = useMemo(() => {
    if (!personId) return null;
    const made = createOrganizationSelection(edge.organizations, {
      onSelected: (organization) => {
        const chosen = { sub: personId, org: organization.id };
        const before = chosenOrg();
        const now = made.state();
        writeCompatStorage(window.sessionStorage, CHOSEN_ORG, chosenOrgText(chosen));
        if (reloadsAfterChoosing(chosen, before, now.kind === "ready" ? now.items.length : 0)) window.location.reload();
      },
    });
    return made;
  }, [edge, personId]);
  const [orgState, setOrgState] = useState<OrganizationState>({ kind: "hidden" });
  useEffect(() => {
    setOrgState({ kind: "hidden" });
    if (!selection) return;
    const off = selection.subscribe(() => setOrgState(selection.state()));
    void selection.load();
    return () => {
      off();
      selection.stop();
    };
  }, [selection]);
  const organizations = useMemo(() => (selection ? { state: orgState, choose: (id: string) => void selection.choose(id) } : null), [selection, orgState]);
  reportSelection.current = () => selection?.report({ status: 403, code: "organization_selection_required" });

  const activeOrg = orgState.kind === "ready" ? orgState.active : null;
  useEffect(() => {
    if (!personId) {
      contextRef.current = null;
      orgRef.current = null;
      setContextId(null);
      setContexts([]);
      setSessionsReady(false);
      return;
    }
    let gone = false;
    setSessionsReady(false);
    void edge.sessions().then((set) => {
      if (gone) return;
      const entered = current.current?.context() ?? null;
      const next = callContext(set, { person: personId, activeOrg, entered });
      contextRef.current = next;
      orgRef.current = next ? ((set?.contexts ?? [entered]).find((context) => context?.id === next)?.org ?? null) : null;
      setContextId(next);
      setContexts([...new Set([next, ...(set?.contexts.map((context) => context.id) ?? [])])].filter((id) => id !== null));
      setSessionsReady(true);
    });
    return () => {
      gone = true;
    };
  }, [edge, personId, activeOrg]);

  // El borde no da portador a JS: lo que lo pide no se ofrece (`plane.bearerServices`).
  const getToken = useCallback(async (): Promise<string> => {
    throw new Error("bearer_unavailable");
  }, []);

  const accountSession = useMemo<AccountSession | null>(() => (person ? { user: { id: person.id, email: person.email ?? undefined } } : null), [person]);
  const value = useMemo<Account>(
    () => ({
      ready: state.kind !== "loading" && (state.kind !== "signed_in" || sessionsReady),
      session: accountSession,
      unavailable: state.kind === "unavailable",
      retry,
      email: person?.email ?? null,
      name: person?.name ?? null,
      contexts,
      plane,
      organizations,
      loginUrl: edge.identity.loginUrl,
      signOut,
      getToken,
      unauthorized,
    }),
    [state, sessionsReady, accountSession, retry, person, contexts, plane, organizations, edge, signOut, getToken, unauthorized],
  );
  return <Provided.Provider value={value}>{children}</Provided.Provider>;
}
