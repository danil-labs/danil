import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { elegirLengua, registrarCatalogo, saltillo, type Manifiesto } from "../../src/lib/i18n.ts";
import { SIN_ESPACIO } from "../../src/lib/no-space.ts";
import { asFailure, claveDe, detalleDe, explicacionDelMotor, prosaDe } from "../../src/lib/failure.ts";
import { mensajeDeFallo } from "../../../../packages/features/chat/src/model/failures.ts";
import { prosa } from "../../src/lib/prose.ts";
import "../helpers/catalog.ts";
import { lengua, lenguasDisponibles, manifiesto, sumarFrases, t } from "../../src/lib/i18n.ts";
import { df, nf } from "../../src/lib/format.ts";
import { unknownCommand } from "../../src/lib/errorCode.ts";
import { clavesConocidas, registrarPaquete } from "../../src/lib/i18n.ts";
import { modoInicial, siguienteModo } from "../../../../packages/features/chat/src/model/modes.ts";
import type { ModoDePermiso } from "../../src/lib/model.ts";

{
{
// El control en español evita que un respaldo fijo en inglés pase como traducción.

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * El catálogo tal cual está en disco. Se compara contra `saltillo(…)` porque el
 * motor normaliza el apóstrofo al registrarlo: el saltillo maya es `U+02BC` y
 * llegan las tres variantes según con qué se escriba (`lib/i18n.ts`).
 */
function catalogo(codigo: string): Record<string, string> {
  const dir = join(RAIZ, "src/locales", codigo);
  const frases: Record<string, string> = {};
  for (const nombre of readdirSync(dir)) {
    if (!nombre.endsWith(".json") || nombre === "manifiesto.json") continue;
    Object.assign(frases, JSON.parse(readFileSync(join(dir, nombre), "utf8")));
  }
  return frases;
}

function manifiesto(codigo: string): Manifiesto {
  return JSON.parse(
    readFileSync(join(RAIZ, "src/locales", codigo, "manifiesto.json"), "utf8"),
  );
}

/** Las claves que manda el motor: su código no vive aquí, el contrato las lista. */
function _clavesDelBackend(): string[] {
  const contrato = JSON.parse(readFileSync(join(RAIZ, "src-tauri/crates/engine-protocol/phrase-keys.json"), "utf8"));
  return [...new Set<string>(contrato.keys)].sort();
}

const es = catalogo("es");
const en = catalogo("en");
registrarCatalogo(manifiesto("es"), es);
registrarCatalogo(manifiesto("en"), en);

// Sin cifras, la falta de espacio se dice con su frase sin números.
const _sinDatos = (cat: Record<string, string>, clave: string) =>
  saltillo(cat[clave === SIN_ESPACIO ? "common.install.no_space_plain" : clave]);

test("los errores desconocidos ofrecen una salida y conservan el diagnóstico", () => {
  elegirLengua("es");
  const errors = [{ message: "rpc failed", code: 500 }, new Error("socket closed"), null, undefined,
    { what: null, detail: "bad envelope" }, { what: {}, detail: "bad phrase" },
    { clave: "future.error", datos: {} }, "[object Object]", "", 42];
  for (const error of errors) {
    assert.ok(prosaDe(error).includes(saltillo(es["common.failure.generic"])));
    const failure = asFailure(error);
    assert.equal(prosa(failure.what), saltillo(es["common.failure.generic"]));
    assert.doesNotMatch(failure.detail, /\[object Object\]/);
  }
  assert.match(prosaDe(errors[0]), /rpc failed/);
  assert.match(prosaDe(errors[1]), /socket closed/);
  assert.match(detalleDe(errors[0]), /rpc failed/);
  assert.match(detalleDe(errors[0]), /500/);
  assert.match(detalleDe(errors[1]), /socket closed/);
  assert.match(detalleDe(errors[1]), /stack/);
  assert.match(detalleDe(new Error("outer", { cause: new Error("inner") })), /inner/);
});

test("las frases estructuradas conservan sus datos y su instrucción", () => {
  elegirLengua("es");
  const phrase = { clave: "mcp.error.no_binary", datos: { agent: "Claude Code" } };
  for (const error of [phrase, { what: phrase, detail: "ENOENT" }]) {
    assert.equal(prosaDe(error), prosa(phrase));
    assert.equal(claveDe(error), phrase.clave);
  }
  assert.equal(prosaDe("mcp.error.no_binary", { agent: "Codex" }), prosa({ ...phrase, datos: { agent: "Codex" } }));
  assert.equal(detalleDe({ what: phrase, detail: "" }), prosa(phrase));
  assert.equal(detalleDe({ what: phrase, detail: { code: "ENOENT" } }), '{"code":"ENOENT"}');
  assert.equal(prosaDe("Una instrucción del motor. Revisa la cuenta."), "Una instrucción del motor. Revisa la cuenta.");
  const raw = "git rev-parse failed";
  assert.equal(prosa(asFailure(raw).what), saltillo(es["common.failure.generic"]));
  assert.equal(asFailure(raw).detail, raw);
});

test("el diagnóstico admite ciclos y el respaldo cambia con la lengua", () => {
  const circular: Record<string, unknown> = { code: "broken", bytes: 12n };
  circular.cause = circular;
  assert.match(detalleDe(circular), /broken/);
  assert.match(detalleDe(circular), /12/);
  elegirLengua("en");
  assert.equal(prosaDe(circular), saltillo(en["common.failure.generic"]));
  elegirLengua("es");
  assert.equal(prosaDe(circular), saltillo(es["common.failure.generic"]));
});

test("la falta de espacio conserva las cifras del motor o las del evento", () => {
  elegirLengua("es");
  const datos = { needed: 1048576, free: 1024 };
  const expected = prosa({ clave: SIN_ESPACIO, datos });
  assert.equal(prosaDe({ clave: SIN_ESPACIO, datos }), expected);
  assert.equal(prosaDe({ what: { clave: SIN_ESPACIO, datos }, detail: "" }), expected);
  assert.equal(prosaDe(SIN_ESPACIO, datos), expected);
  assert.equal(prosaDe(SIN_ESPACIO), saltillo(es["common.install.no_space_plain"]));
});

// danil-labs/danil-engine#329: el encargado que no arranca se leía como «[object Object]».
test("el rechazo del motor pinta su frase y su motivo, nunca la ficha", () => {
  elegirLengua("es");
  const detail = {
    handler: "qa",
    reason: "El motor todavía no tiene un adaptador certificado que aplique estos límites. No se inicia el proveedor.",
    recovery: "Elige un proveedor configurado que garantice el límite o crea una copia con otro nombre y sin ese límite.",
    alternatives: [],
  };
  const raw = { code: "handler_limit_unenforceable", message_key: "cli.error.handler_limit_unenforceable", detail };
  const proxied = { what: { clave: raw.message_key }, detail: { code: raw.code, detail } };
  const phrase = saltillo(es["cli.error.handler_limit_unenforceable"]);
  for (const error of [raw, proxied]) {
    for (const text of [prosaDe(error), prosa(asFailure(error).what), mensajeDeFallo(error).text]) {
      assert.ok(text.startsWith(phrase), text);
      assert.ok(text.includes(detail.reason), text);
      assert.ok(text.includes(detail.recovery), text);
      assert.doesNotMatch(text, /\[object Object\]|\{/);
    }
    assert.equal(claveDe(error), raw.message_key, "la clave sigue sirviendo para decidir");
    assert.match(asFailure(error).detail, /handler_limit_unenforceable/, "el código queda en el detalle");
  }
  // Una ficha con `message` y sin frase conocida lo enseña antes del genérico.
  const future = { code: "future_error", message_key: "cli.error.future_error", message: "Algo nuevo que la ventana no conoce." };
  assert.ok(prosaDe(future).startsWith(future.message), prosaDe(future));
  // Las claves y los códigos no son explicación; el `message` de un Error es del cliente.
  assert.equal(explicacionDelMotor({ code: "io", detail: "timeout" }), null);
  assert.equal(explicacionDelMotor({ what: { clave: "x" }, detail: { message: "cli.error.io" } }), null);
  assert.equal(explicacionDelMotor(new Error("socket closed now")), null);
  // Sin repetir lo que la frase ya dice.
  assert.equal(prosaDe({ what: "Ya se explicó aquí.", detail: { reason: "Ya se explicó aquí." } }), "Ya se explicó aquí.");
});

test("TimeoutError from createResource localizes cleanly without leaking raw English text", () => {
  const timeout = new DOMException("Resource deadline exceeded", "TimeoutError");
  elegirLengua("es");
  assert.equal(prosaDe(timeout), saltillo(es["shell.service.failed"]));
  assert.ok(!prosaDe(timeout).includes("Resource deadline exceeded"));
  elegirLengua("en");
  assert.equal(prosaDe(timeout), saltillo(en["shell.service.failed"]));
  elegirLengua("es");
});
}

// Merged from builtin-yua-locale.test.ts
{
test("Maayatʼaan (yua) ships as a built-in locale alongside es and en", () => {
  const disponibles = lenguasDisponibles();
  const codigos = disponibles.map((m) => m.codigo);
  assert.ok(codigos.includes("es"), "es is built-in");
  assert.ok(codigos.includes("en"), "en is built-in");
  assert.ok(codigos.includes("yua"), "yua is built-in");
  const yua = disponibles.find((m) => m.codigo === "yua");
  assert.equal(yua?.endonimo, "Maayatʼaan");
  assert.equal(yua?.formato, "es-MX");
  assert.equal(yua?.direccion, "ltr");
});

test("switching to yua renders Maayatʼaan phrases and falls back cleanly to es/en", () => {
  elegirLengua("yua");
  assert.equal(lengua(), "yua");
  assert.equal(manifiesto().formato, "es-MX");
  assert.equal(t("settings.language.title"), "Tʼaan");
  assert.equal(t("settings.language.system"), "Jeʼex le computadoraaʼ");

  // Keys not translated in yua fall back to es without returning raw keys.
  assert.equal(t("settings.language.app"), "Lengua de la app");

  // Keys missing in both yua and es fall back to en before returning the key.
  sumarFrases("en", { "test.only_en_fallback": "English fallback" });
  assert.equal(t("test.only_en_fallback"), "English fallback");

  // Intl formatting uses es-MX cleanly under yua.
  assert.equal(df({ month: "long" }).format(new Date(2026, 8, 20)), "septiembre");
  assert.ok(nf().format(1234).includes("1"));

  elegirLengua("es");
});

}
}

// Merged from error-code.test.ts
{
test("unknown command recognizes the pinned legacy transport literal only", () => {
  assert.equal(unknownCommand("service.error.command"), true);
  assert.equal(unknownCommand({ what: { clave: "shell.service.failed" }, detail: "service.error.command" }), true);
  assert.equal(unknownCommand({ detail: { code: "command", detail: "keep_awake_status" } }), true);
  for (const error of [
    "service.error.io",
    "command",
    "unsupported",
    "message mentions service.error.command",
    { detail: "io" },
    { detail: "permission_denied" },
  ]) {
    assert.equal(unknownCommand(error), false);
  }
});
}

// Merged from workdir-icon.test.ts
{
const _PROVIDERS = ["google_drive", "one_drive", "icloud", "dropbox", "box", "other"];

}

// Merged from language-pack-lazy-phrases.test.ts
{
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = (code: string): Manifiesto =>
  JSON.parse(readFileSync(join(ROOT, "src/locales", code, "manifiesto.json"), "utf8"));
const CLAVE = "settings.accounts.title";

test("a disk pack keeps the translation of a key whose lazy chunk loads later", () => {
  registrarCatalogo(manifest("es"), { "common.cancel": "Cancelar" });
  const yua: Manifiesto = { ...manifest("en"), codigo: "yua", endonimo: "Maayatʼaan", formato: "es-MX" };
  const ignoradas = registrarPaquete(yua, { [CLAVE]: "Cuentas (yua)", "common.cancel": "Xuʼulsik" });
  assert.equal(ignoradas, 1, "at startup the key is unknown, and only the count says so");

  sumarFrases("es", { [CLAVE]: "Cuentas" });
  assert.ok(clavesConocidas().has(CLAVE));
  elegirLengua("yua");
  assert.equal(t(CLAVE), "Cuentas (yua)");

  assert.equal(registrarPaquete(yua, { [CLAVE]: "Cuentas (yua)" }), 0, "once the chunk loaded, the key counts as known");
});
}

// Merged from telegram-section.test.ts
{
// Lo que `proxy` (`cli/service/mod.rs`) rechaza cuando la ventana ya tiene su
// tope de órdenes en vuelo: la orden no llegó al servicio.
const saturated = { what: { clave: "shell.service.busy" }, detail: "service_busy" };

type Call = { command: string; args: unknown };

// El `invoke` de Tauri llama a esto; así se prueba el camino real de la ventana.
function window(busyFor: number) {
  const calls: Call[] = [];
  const saved = new Map<string, boolean>();
  (globalThis as { window?: unknown }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: { project: string; name: string }) => {
        calls.push({ command, args });
        if (calls.filter((c) => c.command === command).length <= busyFor) throw saturated;
        const key = `${args.project}/${args.name}`;
        if (command === "telegram_set_token") saved.set(key, true);
        if (command === "telegram_set_token" || command === "telegram_status") {
          return { token_saved: saved.get(key) ?? false, pairing: null };
        }
        throw new Error(`orden inesperada: ${command}`);
      },
    },
  };
  return { calls, saved };
}

test("saving the token of an agent with no conversation survives a saturated window", async () => {
  const { calls, saved } = window(2);
  const { invoke } = await import("../../../../packages/engine-client/src/client.ts");
  const agent = { project: "gfe8ehsg", name: "daneel-po" };
  await invoke("telegram_set_token", { ...agent, token: "123:abc" });
  const status = await invoke<{ token_saved: boolean }>("telegram_status", agent);
  assert.equal(saved.get("gfe8ehsg/daneel-po"), true);
  assert.equal(status.token_saved, true);
  assert.equal(calls.filter((c) => c.command === "telegram_set_token").length, 3);
});
}

// Merged from modes.test.ts
{
/** Los tres, en el orden en que los manda el backend. */
const tres = (falta: Record<string, string> = {}, omision = "auto"): ModoDePermiso[] =>
  // `label` y `falta` son `Frase` —clave, no palabra—, como los manda el
  // backend de verdad; el chequeo de tipos de scripts/ cazó que este arnés
  // los fabricaba como cadenas.
  [
    { id: "manual", label: { clave: "agents.mode.manual" } },
    { id: "ediciones", label: { clave: "agents.mode.edits" } },
    { id: "auto", label: { clave: "agents.mode.auto" } },
  ].map((m) => ({
    ...m,
    falta: falta[m.id] ? { clave: falta[m.id] } : null,
    por_omision: m.id === omision,
  }));

/**
 * **Lo que el agente no sostiene no entra en el ciclo.**
 *
 * Es la mitad del atajo que no se ve al probarlo con Claude delante: con Codex
 * o Antigravity, `shift+tab` pasaría por un estado que el desplegable enseña
 * apagado, y el turno fallaría al mandarse con el motivo de la fila. Un atajo
 * que lleva a un sitio del que no se puede salir enviando es peor que un atajo
 * que no hace nada.
 */

/**
 * **Y si el modo actual no está en la lista, el ciclo empieza por el
 * principio.**
 *
 * Pasa de verdad al cambiar de agente: el modo elegido puede quedarse sin
 * sostén un instante antes de que llegue la lista nueva. Sin esto, `findIndex`
 * devuelve `-1`, `(-1 + 1) % n` es `0` y **acierta por casualidad**; se fija
 * aquí para que siga siendo cierto si alguien cambia la aritmética.
 */
test("un modo que ya no está deja el ciclo en el primero utilizable", () => {
  const modos = tres({ manual: "no lo sostiene" });
  assert.equal(siguienteModo(modos, "manual"), "ediciones");
  assert.equal(siguienteModo(modos, "inventado"), "ediciones");
});

/**
 * Con qué arranca la tarea que no dice con qué.
 *
 * Lo que se ve al día siguiente es lo contrario: quien puso «automático» ayer
 * abre hoy y se encuentra aprobando cada acción, sin nada que lo explique.
 */

/**
 * Un recuerdo que este agente no sostiene no arrastra el arranque: con Codex
 * delante, «manual» dejaría el turno negado al mandarse.
 */
test("un recuerdo sin sostén cae al que el backend resolvió y a auto si ninguno viene marcado", () => {
  const modos = tres({ manual: "Codex no devuelve aprobaciones" });
  assert.equal(modoInicial(modos, "manual"), "auto");
  assert.equal(modoInicial(tres({}, ""), ""), "auto");
});
}
