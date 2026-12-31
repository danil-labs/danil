/**
 * La bienvenida de la primera vez: un recorrido corto que se ve **una sola vez
 * por persona**, no por organización ni por computadora. Lo guarda identity
 * (`welcome_seen_at` en `GET /v1/identity/me`, `POST /v1/identity/me/welcome`)
 * para que no se repita entre la web, `/m` y Desk.
 *
 * Regla 10: si `me` todavía no trae el campo o el POST responde 404/501, la
 * marca queda en este navegador (`danil.onboarding.welcome_seen:<persona>`) y
 * se vuelve a mandar en la próxima carga. Nunca bloquea la app.
 *
 * Cada paso señala una pieza que ya existe en la interfaz vigente (riel de
 * #1395, barra de consumo y composer) con un foco gris; los pasos y sus textos
 * cambian con el plan y el rol (decisiones de Mauricio, 2026-12-01).
 */
const WELCOME_SEEN_KEY = "danil.onboarding.welcome_seen";

export const welcomeSeenKey = (person: string) => `${WELCOME_SEEN_KEY}:${person}`;

/** Los pasos del recorrido, en orden. `channels` solo sale en Business y Enterprise. */
const WELCOME_STEPS = ["projects", "inbox", "agents", "channels", "credits", "composer"] as const;
export type WelcomeStep = (typeof WELCOME_STEPS)[number];

/** Dónde apunta cada paso: atributos de la UI vigente, no maquetas. */
export const STEP_TARGETS: Record<WelcomeStep, string> = {
  projects: "[data-sidebar-projects]",
  inbox: "[data-plugin-rail-id='inbox']",
  agents: "[data-sidebar-bots]",
  channels: "[data-mcp-trigger]",
  credits: "[data-sidebar-usage-bar]",
  composer: "[data-composer]",
};

/**
 * A quién se le enseña. `tier` sale del plan visible (Business = Team con edición Business, o Enterprise);
 * `member`, de que en un equipo no sea quien paga. `unknown`: no se pudo saber; textos generales y sin canales.
 */
export type TourAudience = { tier: "personal" | "team" | "business" | "unknown"; member: boolean };
export const PERSONAL_AUDIENCE: TourAudience = { tier: "personal", member: false };

export const UNKNOWN_AUDIENCE: TourAudience = { tier: "unknown", member: false };

/** Lo que la sesión ya dice de la organización activa: el plan base (sin edición) y si es la cuenta personal. */
export type SessionPlan = { plan?: string | null; personal?: boolean | null };

/**
 * `plan` es la lectura de cobro. Si falla no quiere decir «sin plan»: vale el plan base de la sesión, que no
 * distingue Team de Business, y sin él la audiencia es desconocida.
 */
export function tourAudience(plan: { plan_key: string; payer: boolean | null } | null, business: boolean, session: SessionPlan | null = null): TourAudience {
  if (!plan) {
    if (session?.personal === true || session?.plan === "free" || session?.plan === "pro") return PERSONAL_AUDIENCE;
    if (session?.plan === "enterprise" || session?.plan === "business") return { tier: "business", member: true };
    return session?.plan === "team" ? { tier: "team", member: true } : UNKNOWN_AUDIENCE;
  }
  const tier = business ? "business" : plan.plan_key === "team" ? "team" : "personal";
  return { tier, member: tier !== "personal" && plan.payer !== true };
}

/** Los pasos para esa audiencia, en orden; `present` deja fuera los que hoy no están en pantalla. */
export function tourSteps(audience: TourAudience, present: (step: WelcomeStep) => boolean = () => true): WelcomeStep[] {
  return WELCOME_STEPS.filter((step) => (step !== "channels" || audience.tier === "business") && present(step));
}

type Copy = { title: string; body: string };

/** Las llaves de i18n del título y el texto de cada paso según plan y rol. */
export function stepCopy(step: WelcomeStep, audience: TourAudience): Copy {
  const team = audience.tier === "team" || audience.tier === "business";
  switch (step) {
    case "projects":
      if (audience.member) return { title: "onboarding.welcome.projects.member.title", body: "onboarding.welcome.projects.member.body" };
      return team
        ? { title: "onboarding.welcome.projects.team.title", body: "onboarding.welcome.projects.team.body" }
        : { title: "onboarding.welcome.projects.title", body: "onboarding.welcome.projects.body" };
    case "inbox":
      return { title: "onboarding.welcome.inbox.title", body: "onboarding.welcome.inbox.body" };
    case "agents":
      return audience.tier === "business"
        ? { title: "onboarding.welcome.agents.business.title", body: "onboarding.welcome.agents.business.body" }
        : { title: "onboarding.welcome.agents.title", body: "onboarding.welcome.agents.body" };
    case "channels":
      return { title: "onboarding.welcome.channels.title", body: "onboarding.welcome.channels.body" };
    case "credits":
      return team
        ? { title: "onboarding.welcome.credits.team.title", body: "onboarding.welcome.credits.team.body" }
        : { title: "onboarding.welcome.credits.title", body: "onboarding.welcome.credits.body" };
    case "composer":
      return { title: "onboarding.welcome.composer.title", body: "onboarding.welcome.composer.body" };
  }
}

/**
 * Un ejemplo que se puede probar desde el paso. `expand` despliega una sección del riel y el recorrido sigue;
 * `open` pulsa el control señalado y `prompt` escribe en el composer: los dos cierran el recorrido para
 * dejar a la persona usarlo.
 */
export type TourExample =
  | { label: string; kind: "expand"; section: string }
  | { label: string; kind: "open"; target: string }
  | { label: string; kind: "prompt"; text: string };

export function stepExamples(step: WelcomeStep, audience: TourAudience): TourExample[] {
  switch (step) {
    case "projects":
      return [{ label: "onboarding.welcome.example.projects", kind: "expand", section: "projects" }];
    case "inbox":
      return [{ label: "onboarding.welcome.example.inbox", kind: "open", target: STEP_TARGETS.inbox }];
    case "agents":
      return [{ label: "onboarding.welcome.example.agents", kind: "expand", section: "agents" }];
    case "channels":
      return [{ label: "onboarding.welcome.example.channels", kind: "open", target: STEP_TARGETS.channels }];
    case "credits":
      return [{ label: "onboarding.welcome.example.credits", kind: "open", target: '[data-provider-usage="danil"]' }];
    case "composer":
      if (audience.tier === "business") {
        return [
          { label: "onboarding.welcome.prompt.quote.label", kind: "prompt", text: "onboarding.welcome.prompt.quote.text" },
          { label: "onboarding.welcome.prompt.replies.label", kind: "prompt", text: "onboarding.welcome.prompt.replies.text" },
        ];
      }
      if (audience.tier === "team") return [{ label: "onboarding.welcome.prompt.weekly.label", kind: "prompt", text: "onboarding.welcome.prompt.weekly.text" }];
      return [
        { label: "onboarding.welcome.prompt.summary.label", kind: "prompt", text: "onboarding.welcome.prompt.summary.text" },
        { label: "onboarding.welcome.prompt.deck.label", kind: "prompt", text: "onboarding.welcome.prompt.deck.text" },
      ];
  }
}

export type Box = { top: number; left: number; width: number; height: number };
export type Placement = { top: number; left: number; side: "right" | "top" | "bottom" | "center" };

/** Separación entre el foco y la tarjeta, y margen con el borde de la ventana. */
const GAP = 12;
const EDGE = 12;
/** Por debajo de este ancho la tarjeta va abajo, a lo ancho, sin flecha. */
const NARROW_PX = 640;

/**
 * Dónde va la tarjeta: a la derecha del riel si cabe, si no encima (composer y barra de consumo) o debajo;
 * siempre dentro de la ventana. Sin foco, o en pantallas angostas, centrada o abajo.
 */
export function placeCard(target: Box | null, viewport: { width: number; height: number }, card: { width: number; height: number }): Placement {
  const clampLeft = (left: number) => Math.max(EDGE, Math.min(left, viewport.width - card.width - EDGE));
  const clampTop = (top: number) => Math.max(EDGE, Math.min(top, viewport.height - card.height - EDGE));
  if (viewport.width < NARROW_PX) return { top: Math.max(EDGE, viewport.height - card.height - EDGE), left: clampLeft((viewport.width - card.width) / 2), side: "center" };
  if (!target) return { top: clampTop((viewport.height - card.height) / 2), left: clampLeft((viewport.width - card.width) / 2), side: "center" };
  const right = target.left + target.width + GAP;
  if (right + card.width + EDGE <= viewport.width && target.width < viewport.width / 2) return { top: clampTop(target.top), left: right, side: "right" };
  if (target.top - GAP - card.height >= EDGE) return { top: target.top - GAP - card.height, left: clampLeft(target.left), side: "top" };
  return { top: clampTop(target.top + target.height + GAP), left: clampLeft(target.left), side: "bottom" };
}

/**
 * Lo que dijo el servidor: una fecha (ya la vio), `null` (no la ha visto) o
 * `undefined` (identity todavía no publica el campo: no se sabe).
 */
export type ServerSeen = string | null | undefined;

/** `welcome_seen_at` del cuerpo de `me`, solo si viene bien formado. */
export function serverSeen(body: unknown): ServerSeen {
  if (!body || typeof body !== "object" || !("welcome_seen_at" in body)) return undefined;
  const value = (body as { welcome_seen_at: unknown }).welcome_seen_at;
  if (value === null) return null;
  return typeof value === "string" && value ? value : undefined;
}

/** Se muestra si ni el servidor ni este navegador la tienen marcada. */
export const shouldShowWelcome = (server: ServerSeen, local: boolean) => typeof server !== "string" && !local;

/** Ya se vio aquí pero el servidor no lo sabe: se le vuelve a mandar. */
export const needsWelcomeSync = (server: ServerSeen, local: boolean) => local && typeof server !== "string";

export function localWelcomeSeen(store: Pick<Storage, "getItem"> | null, person: string): boolean {
  try {
    return !!store?.getItem(welcomeSeenKey(person));
  } catch {
    return false;
  }
}

export function rememberWelcomeSeen(store: Pick<Storage, "setItem"> | null, person: string, at: string) {
  try {
    store?.setItem(welcomeSeenKey(person), at);
  } catch {
    // Sin almacenamiento solo queda el servidor; si tampoco responde, puede volver a salir.
  }
}
