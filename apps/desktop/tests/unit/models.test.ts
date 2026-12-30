import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";

import type { ModelOption } from "../../src/lib/model.ts";
import {  agruparModelos,
  effortAlCambiarDeModelo,
  effortOptions,
  effortValue,
  favoritosDeModelos,
  modelBrand,
  nombreDeModelo,
  opcionesDeModelos,
  seccionDeModelo,
} from "../../src/lib/models.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

const model = (id: string, label: string): ModelOption => ({  id,
  label,
  note: null,
  efforts: [],
  default_effort: null,
  gratis: false,
});

test("los resultados conservan la sección que desambigua modelos parecidos", () => {  const superficies: Superficie[] = [
    {      id: "claude", provider: "claude", label: "Claude", catalogo: "todo",
      usable: true, marca: null, porque: null,
    },
    {      id: "codex", provider: "codex", label: "Codex", catalogo: "todo",
      usable: true, marca: null, porque: null,
    },
    {      id: "opencode", provider: "opencode", label: "OpenCode", catalogo: "todo",
      usable: true, marca: null, porque: null,
    },
    {      id: "free-router-opencode", provider: "free-router-opencode", label: "Free Router · OpenCode",
      catalogo: "gratuitos", usable: true, marca: null, porque: null,
    },
  ];
  const opciones = opcionesDeModelos(superficies, {    claude: { provider: "x", fallback: false, models: [model("gpt-5", "GPT 5")] },
    codex: { provider: "x", fallback: false, models: [model("gpt-5", "GPT 5")] },
    opencode: { provider: "x", fallback: false,      models: [
        model("opencode/gpt-5", "GPT 5"),
        model("opencode-go/gpt-5", "GPT 5"),
      ],
    },
    "free-router-opencode": { provider: "x", fallback: false, models: [{ ...model("danil-free/reflection/beam-free", "GPT 5"), gratis: true }] },
  });
  const grupos = agruparModelos(opciones, "gpt5");

  assert.deepEqual(
    grupos.map((grupo) => [
      grupo.label,
      grupo.models.map((item) => [item.agent, item.model.id]),
    ]),
    [
      ["Claude", [["claude", "gpt-5"]]],
      ["Codex", [["codex", "gpt-5"]]],
      ["OpenCode", [["opencode", "opencode-go/gpt-5"]]],
      ["Router IA gratis", [["free-router-opencode", "danil-free/reflection/beam-free"]]],
    ],
  );
  assert.deepEqual(grupos.map((grupo) => grupo.logo), [
    "claude", "codex", "opencode", "danil",
  ]);
});

test("the default effort is listed once and still means letting the agent decide", () => {
  const rows = effortOptions(["low", "medium", "high", "xhigh"], "medium");
  assert.deepEqual(rows.map((r) => r.label), ["low", "medium", "high", "xhigh"]);
  assert.equal(rows.find((r) => r.label === "medium")?.value, "");
  assert.equal(effortValue("medium", "medium"), "");
  assert.equal(effortValue("high", "medium"), "high");
  assert.deepEqual(effortOptions(["low", "max"], null), [
    { value: "", label: null },
    { value: "low", label: "low" },
    { value: "max", label: "max" },
  ]);
});

test("cambiar de modelo conserva el nivel de razonamiento solo si el nuevo lo admite", () => {
  const con = (efforts: string[], default_effort: string | null = null): ModelOption => ({
    ...model("m", "M"),
    efforts,
    default_effort,
  });

  assert.equal(effortAlCambiarDeModelo("high", con(["low", "high", "max"])), "high");
  // Un nivel que el modelo nuevo no conoce llegaría al CLI como argumento inválido.
  assert.equal(effortAlCambiarDeModelo("max", con(["low", "high"])), "");
  assert.equal(effortAlCambiarDeModelo("high", con([])), "");
  // Dejar decidir al agente no se convierte en el nivel por omisión del modelo nuevo.
  assert.equal(effortAlCambiarDeModelo("", con(["low", "high"], "high")), "");
});

test("la fila de acciones nombra el modelo con su versión", () => {
  const catalogo = {
    provider: "claude",
    fallback: false,
    models: [{ id: "opus", label: "Claude Opus 5.5", note: null, efforts: [], default_effort: null, gratis: null }],
  };
  assert.equal(nombreDeModelo("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(nombreDeModelo("claude-opus-5-5[1m]"), "Claude Opus 5.5");
  assert.equal(nombreDeModelo("claude-haiku-4-5-20251001"), "Claude Haiku 4.5");
  assert.equal(nombreDeModelo("opus", catalogo), "Claude Opus 5.5");
  assert.equal(nombreDeModelo("grok-4.7"), "grok-4.7");
});

test("OpenCode es un solo proveedor: el login por Go deja fuera el saldo de Zen", () => {
  const surface: Superficie = { id: "opencode", provider: "opencode", label: "OpenCode", catalogo: "de_pago", usable: true, marca: null, porque: null };
  const options = opcionesDeModelos([surface], {
    "opencode": {
      provider: "opencode",
      fallback: false,
      models: [model("opencode-go/kimi", "Kimi"), model("opencode/deepseek-v4.1-flash", "DeepSeek")],
    },
  });
  // Zen (saldo) ya no se ofrece; Go conserva su id y su login.
  assert.deepEqual(options.map((option) => option.model.id), ["opencode-go/kimi"]);
  const groups = agruparModelos(options, "");
  assert.deepEqual(groups.map((grupo) => grupo.id), ["opencode"]);
  assert.equal(groups[0].label, "OpenCode");
  assert.equal(options[0].proveedor.id, "opencode-go");
  assert.equal(options[0].key, "opencode\u0000opencode-go/kimi");
  assert.deepEqual(agruparModelos(options, "OpenCode")[0].models, [options[0]]);
  assert.deepEqual(favoritosDeModelos(options, [options[0].key]), [options[0]]);
  // Abrir el selector con un modelo Go elegido lleva a una sección que existe
  // aunque el proveedor del catálogo se llame distinto.
  assert.equal(seccionDeModelo(groups, options[0].key), "opencode");
  assert.equal(seccionDeModelo(groups, "opencode\u0000no-existe"), null);
});

test("Free conserva la marca Danil en turnos observados y OpenCode pagado conserva su logo", () => {
  assert.equal(modelBrand("opencode", "danil-free/reflection/beam-free"), "danil");
  assert.equal(modelBrand("opencode", "opencode-go/kimi"), "opencode");
  assert.equal(modelBrand("opencode", "opencode/claude"), "opencode");
  assert.equal(modelBrand("opencode"), "opencode");
  // Una tarea de un motor anterior guarda `opencode-zen`: su marca es la de la fila nueva.
  assert.equal(modelBrand("opencode-zen", "opencode-go/kimi"), "opencode");
  assert.equal(modelBrand("free-router-opencode"), "danil");
  assert.equal(modelBrand("opencode", "legacy-free", { provider: "opencode", fallback: false, models: [{ ...model("legacy-free", "Free"), gratis: true }] }), "danil");
  // Danil Credits corrido sobre Claude Code o OpenCode conserva el logo de Danil aunque `reported_model` sea el label del tier.
  assert.equal(modelBrand("claude", "danil-credits/danil/ligero"), "danil");
  assert.equal(modelBrand("claude", "Danil Light", null, "Danil Credits"), "danil");
  assert.equal(modelBrand("opencode", "Danil Balanced", null, "Danil Credits"), "danil");
  assert.equal(modelBrand("claude", "claude-sonnet-5", null, "Claude Code"), "claude");
  assert.equal(modelBrand("codex", "gpt-5.6", null, "Codex"), "codex");
});

import { availableDanilCredits, DANIL_CREDITS } from "../../../../packages/features/chat/src/model/danil-credits.ts";

const billingOrg = "org_test";
const response = (amount: unknown, currency = "MXN") => ({
  organization_id: billingOrg,
  available: { currency, amount_micro: amount },
});

test("Danil Credits conserva el ejecutor y los niveles que anuncia el engine", () => {
  const surface: Superficie = { id: "danil-credits", provider: "opencode", label: "Danil Credits", catalogo: "todo", usable: true, marca: null, porque: null };
  const options = opcionesDeModelos([surface], {
    "opencode": {
      provider: "opencode",
      fallback: false,
      models: [
        model("danil-credits/danil/rapido", "Rápido"),
        model("danil-credits/danil/ligero", "Ligero"),
        model("danil-credits/danil/equilibrado", "Equilibrado"),
        model("danil-credits/danil/avanzado", "Avanzado"),
      ],
    },
  });
  assert.equal(options.length, 4);
  for (const option of options) {
    assert.equal(option.agent, "opencode");
    assert.equal(option.proveedor.id, "danil-credits");
    assert.equal(option.proveedor.logo, "danil");
    assert.equal(modelBrand("opencode", option.model.id), "danil");
  }
  assert.deepEqual(options.map((o) => o.model.id), [
    "danil-credits/danil/rapido",
    "danil-credits/danil/ligero",
    "danil-credits/danil/equilibrado",
    "danil-credits/danil/avanzado",
  ]);
  assert.equal(agruparModelos(options, "Danil Credits")[0].id, "danil-credits");
  assert.equal(opcionesDeModelos([surface], {}).length, 0);
});

test("missing, failed or incompatible balance data never becomes zero", () => {
  for (const value of [undefined, null, {}, { balance: 99 },
    response(1), response("01"), response("-1"), response("1e3"),
    response("9223372036854775808"), response("1", "USD"),
    { ...response("0"), available: null },
    { ...response("996000000"), balance: null },
    { ...response("996000000"), balance: { currency: "USD", amount_micro: "998500000" } }]) {
    assert.equal(availableDanilCredits(value, billingOrg), null);
  }
  // Stable single `balance` field wins when present (never does front-end math on holds);
  // falls back to `available` only when `balance` is absent on older Treasury deploys.
  assert.equal(
    availableDanilCredits(
      { ...response("996000000"), balance: { currency: "MXN", amount_micro: "998500000" } },
      billingOrg,
    ),
    998.5,
  );
  assert.equal(availableDanilCredits(response("996000000"), billingOrg), 996);
  assert.equal(DANIL_CREDITS.modelId, "danil-credits/danil/equilibrado");
});

test("Credits no habilita BYOK ni Free y sus permisos no heredan otra superficie", () => {
  const credits: Superficie = { id: "danil-credits", provider: "opencode", label: "Danil Credits", catalogo: "todo", usable: true, marca: null, porque: null };
  const byok: Superficie = { ...credits, id: "opencode", label: "OpenCode", catalogo: "de_pago", usable: false };
  const free: Superficie = { ...credits, id: "opencode-free", label: "Free", catalogo: "gratuitos", usable: false };
  const catalog = { "opencode": { provider: "opencode", fallback: false, models: [
    model(DANIL_CREDITS.modelId, "Equilibrado"),
    model("byok/model", "Own key"),
    { ...model("danil-free/reflection/beam-free", "Beam"), gratis: true },
    model("danil-credits/other", "Unapproved"),
    model("danil-credits/deepseek/deepseek-v4.1-flash", "Retired pilot"),
  ] } };
  const options = opcionesDeModelos([credits, byok, free], catalog);
  assert.deepEqual(options.filter((option) => option.usable).map((option) => [option.superficie, option.model.id]), [["danil-credits", DANIL_CREDITS.modelId]]);
  const inverse = opcionesDeModelos([{ ...credits, usable: false }, { ...byok, usable: true }, { ...free, usable: true }], catalog);
  assert.equal(inverse.find((option) => option.model.id === DANIL_CREDITS.modelId)?.usable, false);
  assert.ok(inverse.filter((option) => option.usable).every((option) => !option.model.id.startsWith("danil-credits/")));
});

test("propaga estado stale cuando el motor devuelve copia en disco sin refrescar y detecta cuentas sin modelos", async () => {
  const { proveedoresSinModelos } = await import("../../../../packages/ui/src/lib/models.ts");
  const claude: Superficie = { id: "claude", provider: "claude", label: "Claude", catalogo: "todo", usable: true, marca: null, porque: null };
  const codex: Superficie = { id: "codex", provider: "codex", label: "Codex", catalogo: "todo", usable: true, marca: null, porque: null };
  const catalogos = {
    claude: { provider: "claude", fallback: true, models: [model("opus", "Claude Opus 5.6")] },
    codex: { provider: "codex", fallback: true, models: [] },
  };
  const opciones = opcionesDeModelos([claude, codex], catalogos);
  assert.equal(opciones.length, 1);
  assert.equal(opciones[0].stale, true);
  assert.deepEqual(proveedoresSinModelos([claude, codex], catalogos), [{ id: "codex", label: "Codex", logo: "codex" }]);
});
