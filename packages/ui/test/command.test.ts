import assert from "node:assert/strict";
import { test } from "node:test";
import { bareCommand, commandMarkProgram, commandProgram, commandSummary } from "../src/lib/chat/command.ts";
import { accountPresentation, type Account } from "../src/lib/accounts.ts";
import { astroBlink, astroMotion } from "../src/astroMotion.ts";
import { TOOL_LABELS, commandMarkId, commandName, toolLabel, toolMarkId, toolMonogram } from "../src/toolMarkNames.ts";
import { TOOL_MARKS } from "../src/toolMarksData.ts";
import { commandSource, mcpCallFromName, readableToolName, toolSource } from "../src/lib/chat/tools.ts";
import { replaceSlash, slashAt, slashTokens } from "../src/lib/chat/slash.ts";
import { readFileSync } from "node:fs";
import { reasoningHeadline, narrateCommand, narrateStep } from "../src/lib/chat/activityNarration.ts";
import { currentActivityAction, presentActivity, type ActivityStep } from "../src/lib/chat/activityPresentation.ts";
import { word, type WordKey, WORDS } from "../src/words.ts";

{
{
{
const summary = (command: string) => commandSummary(command);
const program = (command: string) => commandProgram(command);

test("el intérprete que lanzó el comando no es el acto", () => {
  assert.equal(summary("/bin/bash -lc 'pnpm verify'"), "pnpm verify");
  assert.equal(program("/bin/bash -lc 'pnpm verify'"), "pnpm");
  assert.equal(summary('zsh -lc "git status"'), "git status");
  assert.equal(summary("bash -lc $'pnpm test'"), "pnpm test");
  assert.equal(summary('/bin/sh -c "ls -la | wc -l"'), "ls -la");
});

test("los envoltorios se saltan hasta el programa de verdad", () => {
  assert.equal(summary('/usr/bin/env FOO=1 bash -lc "pnpm test"'), "pnpm test");
  assert.equal(summary("env -i PATH=/usr/bin pnpm build"), "pnpm build");
  assert.equal(summary("sudo -u root timeout 30 systemctl restart x"), "systemctl restart x");
  assert.equal(summary("command pnpm lint"), "pnpm lint");
  assert.equal(summary("nohup ./run.sh --fast"), "./run.sh --fast");
  assert.equal(summary("time -p pnpm test"), "pnpm test");
});

test("lo que solo prepara el terreno no se nombra", () => {
  assert.equal(summary("cd /repo && git status"), "git status");
  assert.equal(summary('cd "/a b" && pnpm test'), "pnpm test");
  assert.equal(summary("set -e; pnpm build"), "pnpm build");
  assert.equal(summary("cd /repo"), "cd /repo");
  assert.equal(summary("export A=1"), "export A=1");
});

test("la marca mira a través de los lanzadores; el texto no", () => {
  assert.equal(commandMarkProgram("npx playwright test"), "playwright");
  assert.equal(commandMarkProgram("npx -y wrangler@3 deploy"), "wrangler");
  assert.equal(commandMarkProgram("bunx supabase start"), "supabase");
  assert.equal(commandMarkProgram("uvx --from x psql"), "psql");
  assert.equal(commandMarkProgram("pnpm exec wrangler deploy"), "wrangler");
  assert.equal(commandMarkProgram("pnpm dlx vercel"), "vercel");
  assert.equal(commandMarkProgram("yarn dlx playwright install"), "playwright");
  assert.equal(commandMarkProgram("pnpm install"), "pnpm");
  assert.equal(commandMarkProgram("yarn add x"), "yarn");
  assert.equal(commandMarkProgram("npx"), "npx");
  assert.equal(commandMarkProgram("cd /x && gh pr view 12"), "gh");
  assert.equal(summary("npx playwright test"), "npx playwright test");
});

// Merged from accounts.test.ts
{
const base = (overrides: Partial<Account> = {}): Account => ({
  id: "acc-1",
  label: "Cuenta 1",
  created_at: 1,
  identity: null,
  authenticated_at: 1,
  ...overrides,
});

}

// Merged from astroMotion.test.ts
{
test("el cuerpo gira en nueve segundos y la corona en sentido contrario en 24", () => {
  assert.equal(astroMotion("astro-gira", 2250).transform, "rotate(90 32 32)");
  assert.equal(astroMotion("astro-corona", 6000).transform, "rotate(-90 32 32)");
  assert.equal(astroMotion("astro-gira", 9000).transform, "rotate(0 32 32)");
});

test("el anillo oscila y las orejas conservan el anclaje y el sentido opuesto", () => {
  assert.equal(astroMotion("astro-columpio", 2000).transform, "rotate(15 32 32)");
  assert.equal(astroMotion("astro-columpio", 4000).transform, "rotate(-15 32 32)");
  assert.equal(astroMotion("astro-orejas astro-orejas-inv", 500, { "transform-origin": "52px 26px" }).transform, "rotate(-8 52 26)");
});

test("reducir movimiento conserva cuerpo y ojos abiertos sin partículas", () => {
  for (const name of ["gira", "corona", "columpio", "estela", "fotones", "orejas", "cola", "bigotes"]) assert.deepEqual(astroMotion(`astro-${name}`, 0), {});
  assert.deepEqual(astroMotion("astro-particula", 0), { opacity: 0 });
  assert.equal(astroBlink(0), undefined);
});

test("el parpadeo sólo comprime los ojos en el tramo de seis segundos", () => {
  assert.equal(astroBlink(5700), undefined);
  assert.match(astroBlink(5750)!, /scale\(1 0.08\)/);
  assert.equal(astroBlink(5850), undefined);
});

test("la caída respeta el ángulo y desfase de los trazos compartidos", () => {
  assert.equal(astroMotion("astro-caida", 1000, { "--astro-ang": "58deg" }).transform, "rotate(58 32 32)");
  assert.equal(astroMotion("astro-particula", 1000).opacity, 0.75);
  assert.equal(astroMotion("astro-particula", 1000, { "animation-delay": "0.5s" }).opacity, 0.95);
});
}

// Merged from toolMarks.test.ts
{

test("la baldosa de un servidor sin marca lleva su inicial", () => {
  assert.equal(toolMonogram("acme-analytics"), "A");
  assert.equal(toolMonogram("  _zulú"), "Z");
  assert.equal(toolMonogram(""), "");
});

test("un programa de shell lleva marca solo por coincidencia exacta", () => {
  for (const cli of ["$DANIL_CLI", "${DANIL_CLI}", "$TERMINUS_CLI", "${TERMINUS_CLI}", "danil", "dn"]) assert.equal(commandMarkId(cli), "danil", cli);
  assert.equal(commandMarkId("gh"), "github");
  assert.equal(commandMarkId("wrangler"), "cloudflare");
  assert.equal(commandMarkId("gcloud"), "googlecloud");
  assert.equal(commandMarkId("gsutil"), "googlecloud");
  assert.equal(commandMarkId("psql"), "postgresql");
  // `git` lleva la marca de Git, nunca la de GitHub.
  assert.equal(commandMarkId("git"), "git");
  for (const cli of ["supabase", "vercel", "docker", "stripe", "aws", "playwright"]) assert.equal(commandMarkId(cli), cli);
  // Sin sufijo ni primera palabra: inventarían dueños.
  for (const cli of ["aws-vault", "docker-compose-x", "ls", "npm", "pnpm", "cargo", "$OTHER_CLI", "", null]) assert.equal(commandMarkId(cli), null, String(cli));
});

}
}

// Merged from tools.test.ts
{

test("lo que no es de un MCP no tiene servidor", () => {
  assert.equal(mcpCallFromName("Read"), undefined);
  assert.equal(mcpCallFromName("mcp__solo"), undefined);
  assert.equal(mcpCallFromName("mcp__a_b"), undefined);
  assert.equal(mcpCallFromName("mcp_solo"), undefined);
  assert.equal(mcpCallFromName("mcp_danil_"), undefined);
  assert.equal(mcpCallFromName(""), undefined);
});

test("un comando de un CLI conocido trae la marca de su servicio", () => {
  const mark = (cmd: string) => commandSource(cmd)?.mark ?? null;
  assert.deepEqual(commandSource('"$DANIL_CLI" task show qx1q8d3m --json'), { program: "$DANIL_CLI", mark: "danil", label: "Danil" });
  assert.equal(mark("gh pr list"), "github");
  assert.equal(mark("wrangler deploy"), "cloudflare");
  assert.equal(mark("gcloud run deploy"), "googlecloud");
  assert.equal(mark("gsutil ls"), "googlecloud");
  assert.equal(mark("cd /repo && git status"), "git");
  assert.equal(mark("psql -c 'select 1'"), "postgresql");
  assert.equal(mark("npx playwright test"), "playwright");
  assert.equal(mark("pnpm exec wrangler deploy"), "cloudflare");
  assert.equal(mark("cd /x && gh pr view 12"), "github");
  assert.equal(mark("bash -lc 'gh pr view 12'"), "github");
  assert.equal(mark("/usr/local/bin/gh api x"), "github");
  assert.equal(mark("env FOO=1 supabase db push"), "supabase");
});

test("un programa sin marca sigue con el icono de terminal", () => {
  for (const cmd of ["aws-vault exec x", "ls -la", "npm test", "cargo build", "pnpm install", "", null]) assert.equal(commandSource(cmd), null, String(cmd));
});
}
}

// Merged from slash.test.ts
{
const at = (text: string) => slashAt(text, text.length);

test("a slash inside a mention, a URL or a path does not open", () => {
  assert.equal(at("@src/a/b"), null);
  assert.equal(at("mira @src/a/b"), null);
  assert.equal(at("https://x/y"), null);
  assert.equal(at("abre https://x/y"), null);
  assert.equal(at("a/b"), null);
  assert.equal(at("mira /usr/bin"), null);
  assert.equal(at('mira @"mi carpeta /cod'), null);
  assert.equal(at('mira @"mi carpeta" /cod')?.name, "cod");
});

test("choosing replaces only the token and keeps the rest", () => {
  const text = "revisa /co y dime";
  const token = slashAt(text, 10)!;
  assert.deepEqual(replaceSlash(text, token, "code-review"), { text: "revisa /code-review y dime", caret: 20 });
  assert.deepEqual(replaceSlash("/sta", slashAt("/sta", 4)!, "status"), { text: "/status ", caret: 8 });
});

test("every complete token is found for painting", () => {
  assert.deepEqual(slashTokens("/goal usa /code-review. y @src/a/b https://x/y").map((t) => [t.name, t.inline]),
    [["goal", false], ["code-review", true]]);
});
}

// Merged from activity-narration.test.ts
{
for (const lang of ["es", "en"] as const) {
  const translate = (key: string, vars?: Record<string, string | number>) => word(lang, key as WordKey, vars);
  test(`narration uses the same ${lang} phrases as desktop without loading its UI`, () => {
    const desktop = JSON.parse(readFileSync(new URL(`../../../apps/desktop/src/locales/${lang}/chat.json`, import.meta.url), "utf8"));
    for (const key of Object.keys(WORDS[lang]).filter(key => key.startsWith("chat.narration."))) assert.deepEqual(WORDS[lang][key as WordKey], desktop[key]);
    assert.equal(narrateCommand("git status --short", true, translate), desktop["chat.narration.live.git_changes"]);
    assert.equal(narrateStep({ kind: "run", target: "git status", summary: "Revisando configuración" }, { live: true }, translate), "Revisando configuración…");
  });
  test(`activity preserves parallel tools, retained titles and terminal states in ${lang}`, () => {
    const running: ActivityStep = { kind: "run", target: "custom", running: true, fallbackLabel: "Custom command" };
    const done = { ...running, running: false };
    assert.equal(currentActivityAction({ kind: "step", step: done }, [running, done])?.kind, "step");
    assert.deepEqual(currentActivityAction({ kind: "step", step: done }, [done]), { kind: "thinking" });
    const input = { active: true, action: { kind: "thinking" as const }, fallbackLabel: "Revisando configuración…" };
    assert.equal(presentActivity(input, translate).label, input.fallbackLabel);
    assert.equal(presentActivity({ ...input, blocked: true }, translate).animate, false);
    assert.equal(presentActivity({ ...input, active: false, outcome: "done" }, translate).animate, false);
    assert.equal(presentActivity({ ...input, action: { kind: "step", step: running } }, translate).label, "Custom command");
  });
}

}
}

// Merged from accounts.test.ts
{
const base = (overrides: Partial<Account> = {}): Account => ({
  id: "acc-1",
  label: "Cuenta 1",
  created_at: 1,
  identity: null,
  authenticated_at: 1,
  ...overrides,
});

}
