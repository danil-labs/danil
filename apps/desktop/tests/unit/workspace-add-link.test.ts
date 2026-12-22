import assert from "node:assert/strict";
import { test } from "node:test";
import { keepWorkspaceAddLink, openWorkspaceAddLink } from "../../../../packages/session/src/workspace-add-link.ts";

function tab() {
  const store = new Map<string, string>();
  return (href: string) => ({
    location: { href },
    history: { state: null, at: "", replaceState(_: unknown, __: string, url: string) { this.at = url; } },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
}
const SEARCH = "add_workspace=42&org=org_acme&workspace=ws_1&account=user_1";
const LINK = { accountId: "42", organization: "org_acme", workspace: "ws_1", person: "user_1" };

test("el enlace sobrevive al inicio de sesión, que vuelve sin query, y se restaura una sola vez", () => {
  const page = tab();
  keepWorkspaceAddLink(openWorkspaceAddLink(page(`https://app.danil.ai/?${SEARCH}`)), page("https://app.danil.ai/"));
  const back = page("https://app.danil.ai/?error=callback_failed");
  assert.deepEqual(openWorkspaceAddLink(back), LINK);
  assert.equal(back.history.at, `/?error=callback_failed&${SEARCH}`, "un reintento conserva el enlace");
  assert.equal(openWorkspaceAddLink(page("https://app.danil.ai/")), null);
});

test("un enlace nuevo gana al que esperaba, y sin enlace no se guarda nada", () => {
  const page = tab();
  keepWorkspaceAddLink(LINK, page("https://app.danil.ai/"));
  assert.equal(openWorkspaceAddLink(page("https://app.danil.ai/?add_workspace=7&org=org_b"))?.accountId, "7");
  assert.equal(openWorkspaceAddLink(page("https://app.danil.ai/")), null, "el viejo no reaparece");
  keepWorkspaceAddLink(null, page("https://app.danil.ai/"));
  assert.equal(openWorkspaceAddLink(page("https://app.danil.ai/")), null);
});

test("lo guardado se valida igual que la dirección; sin almacenamiento, vale la dirección", () => {
  const page = tab();
  page("https://app.danil.ai/").sessionStorage.setItem("danil.web.add-link", "add_workspace=../x&org=org_acme");
  assert.equal(openWorkspaceAddLink(page("https://app.danil.ai/")), null);
  const blocked = { ...page(`https://app.danil.ai/?${SEARCH}`), get sessionStorage(): Storage { throw new Error("denied"); } };
  assert.deepEqual(openWorkspaceAddLink(blocked), LINK);
  keepWorkspaceAddLink(LINK, blocked);
});
