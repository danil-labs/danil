import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { reasoningHeadline, narrateCommand, narrateStep } from "../src/lib/chat/activityNarration.ts";
import { currentActivityAction, presentActivity, type ActivityStep } from "../src/lib/chat/activityPresentation.ts";
import { word, type WordKey, WORDS } from "../src/words.ts";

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

test("reasoning headline prefers explicit headings and keeps incomplete prose out", () => {
  const blocks = [{ text: "**Revisando dependencias**\nEsto todavía no está completo" }];
  assert.equal(reasoningHeadline(blocks, { latest: true, allowSentence: true }), "Revisando dependencias");
  assert.equal(reasoningHeadline([{ text: "Una oración que todavía no termina" }], { allowSentence: true }), null);
  assert.equal(reasoningHeadline([{ text: "Texto privado completo." }]), null);
});
