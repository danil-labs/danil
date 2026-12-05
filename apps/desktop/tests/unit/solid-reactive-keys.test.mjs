// Autoprueba del guard solid-reactive-keys: 6 claves inestables que debe ver y 6 estables que no.
import assert from "node:assert/strict";
import test from "node:test";
import { NEVER_IN_BASELINE, regressions, scan } from "../../scripts/guards/solid-reactive-keys.mjs";

const rules = (source, file = "Component.tsx") => scan(source, file).map((hit) => `${hit.fn}::${hit.rule}`);

const POSITIVE = [
  [
    "R1: createResource keyed by an inline object",
    `function Plan(props) { const [plan] = createResource(() => ({ ctx: props.ctx, ws: props.ws }), read); return plan; }`,
    ["Plan::R1"],
  ],
  [
    "R1: createResource keyed by an inline tuple in a block body",
    `const Files = (props) => { const [rows] = createResource(() => { return [props.project, props.session] as const; }, load); return rows; };`,
    ["Files::R1"],
  ],
  [
    "R1: createResource keyed by a new instance in one branch",
    `function Tip(props) { const [t] = createResource(() => props.open ? new Set([props.id]) : null, read); return t; }`,
    ["Tip::R1"],
  ],
  [
    "R2: on() over an inline object inside createEffect",
    `function Menu(props) { createEffect(on(() => ({ ctx: props.ctx(), ws: props.ws() }), () => void load())); }`,
    ["Menu::R2"],
  ],
  [
    "R2: on() over a template, JSON.stringify or a concatenation inside effects",
    `function createMutations(s) {
       createRenderEffect(on(() => \`\${s.ctx()}|\${s.ws()}\`, reload));
       createComputed(on(() => JSON.stringify(s.machines()), reload));
       createEffect(on(() => s.ctx() + "|" + s.ws(), reload));
     }`,
    ["createMutations::R2", "createMutations::R2", "createMutations::R2"],
  ],
  [
    "R3: the same async read on mount and on opening a Popover",
    `export function ConexionesMenu() {
       const [open, setOpen] = createSignal(false);
       async function cargar() { await fetch("/x"); }
       onMount(() => { void cargar(); });
       return <Popover open={open()} onOpenChange={(v) => { setOpen(v); if (v) void cargar(); }} />;
     }`,
    ["ConexionesMenu::R3"],
  ],
];

const NEGATIVE = [
  [
    "createResource keyed by a primitive memo",
    `function Plan(props) { const key = createMemo(() => \`\${props.ctx}|\${props.ws}\`); const [plan] = createResource(key, read); return plan; }`,
  ],
  [
    "createResource with only a fetcher (no source)",
    `function Plan() { const [plan] = createResource(async () => ({ ok: true })); return plan; }`,
  ],
  [
    "createResource keyed by an inline primitive",
    `function Plan(props) { const [plan] = createResource(() => props.ctx ?? null, read); return plan; }`,
  ],
  [
    "on() over an array of accessors and over a memo",
    `function Menu(props) { const key = createMemo(() => ({ a: props.a() }), undefined, { equals: same }); createEffect(on([props.a, props.b], run)); createEffect(on(key, run)); }`,
  ],
  [
    "on() with a fresh object outside any effect (createMemo/createSelector)",
    `function Menu(props) { const m = createMemo(on(() => ({ a: props.a() }), (v) => v.a)); return m; }`,
  ],
  [
    "Popover that reads only on opening, and closes synchronously from an effect",
    `export function Picker(props) {
       async function load() {}
       const hide = () => {};
       createEffect(() => { if (props.disabled) hide(); });
       return <Popover open={props.open} onOpenChange={(v) => { if (!v) hide(); else void load(); }} />;
     }`,
  ],
];

for (const [name, source, expected] of POSITIVE) {
  test(`detects ${name}`, () => {
    assert.deepEqual(rules(source), expected);
  });
}

for (const [name, source] of NEGATIVE) {
  test(`accepts ${name}`, () => {
    assert.deepEqual(rules(source), []);
  });
}

test("the baseline is a ratchet: a new key or a higher count fails, a lower one passes", () => {
  const baseline = { "a.tsx::A::R1": 2 };
  assert.deepEqual(regressions({ "a.tsx::A::R1": 1 }, baseline), []);
  assert.deepEqual(regressions({ "a.tsx::A::R1": 3 }, baseline), ["a.tsx::A::R1: 3 > 2"]);
  assert.deepEqual(regressions({ "b.ts::B::R2": 1 }, baseline), ["b.ts::B::R2: 1 > 0"]);
});

test("the incident sites can never sit in the baseline", () => {
  assert.deepEqual(NEVER_IN_BASELINE, ["ToolsMenu", "PlanNotice", "OrganizationWorkspaceTooltip", "session-mutations"]);
  for (const key of [
    "packages/features/settings/src/screens/ToolsMenu.tsx::ConexionesMenu::R3",
    "packages/features/chat/src/screens/PlanNotice.tsx::PlanNotice::R1",
    "packages/shell/src/shell/OrganizationWorkspaceTooltip.tsx::OrganizationWorkspaceTooltip::R1",
    "packages/features/projects/src/queries/session-mutations.ts::createSessionMutations::R2",
  ]) {
    assert.equal(regressions({}, { [key]: 1 }).length, 1, key);
  }
});
