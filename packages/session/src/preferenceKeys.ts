export const NS = "harness.layout.";
// En la web, de la persona y no del navegador; se releen al cambiar de persona.
export const PER_PERSON: ReadonlySet<string> = new Set(["machines.run_on", "machines.known_names", "workspaces.hidden", "workspaces.removed", "projects.last_picked", "projects.hidden", "chat.outbox", "sidebar.plugins.rail.v1"]);
export const REREAD: ReadonlySet<string> = new Set(["machines.run_on", "workspaces.hidden", "projects.last_picked", "projects.hidden", "sidebar.plugins.rail.v1"]);
// Copias de lo que contestó la sesión, sin el nombre de la persona: se borran al cerrarla (`session-storage.ts`).
export const SESSION_COPIES: ReadonlySet<string> = new Set(["machines.last_answer"]);
