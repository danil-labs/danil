import assert from "node:assert/strict";
import { test } from "node:test";
import { grupos, idsDeGrupos, opcionesDeAlta, routers, sinCuentas, visibles, type EstadoDeProveedor } from "../../../../packages/features/settings/src/model/ai-providers-groups.ts";
import { SUPPORTED_AGENTS } from "../../../../packages/features/settings/src/model/ai-providers-view.ts";
import type { Superficie } from "../../../../packages/ui/src/lib/surfaces.ts";
import "../helpers/catalog.ts";
import { aiProvidersView } from "../../../../packages/features/settings/src/model/ai-providers-view.ts";
import { left, type Window } from "../../src/lib/limits.ts";

{
const sup = (provider: string, extra: Partial<Superficie> = {}): Superficie => ({
  id: provider, provider, label: provider, catalogo: "todo", usable: true, marca: null, porque: null, ...extra,
});
const est = (o: Partial<EstadoDeProveedor> = {}): EstadoDeProveedor => ({ cuentas: 0, vivo: false, bloqueoAlta: null, falloDeLectura: false, ...o });
const FRASE = { clave: "settings.accounts.shared_remove_first" };

test("P2 S2: una instancia sin contestar nunca dice «sin cuentas»", () => {
  const dos = [sup("claude"), sup("codex")];
  assert.deepEqual(visibles(dos, { claude: est({ cuentas: null }), codex: est() }), { ids: [], vacio: "cargando" });
  assert.deepEqual(visibles(dos, { codex: est() }), { ids: [], vacio: "cargando" }, "sin aviso aún = no contestó");
  assert.equal(sinCuentas({ claude: est() }, []), false, "sin proveedores no hay nada que decir");
});

test("P16: gratuitos y Free Router nunca son grupo ni opción; van al bloque Danil", () => {
  const todas = [sup("claude"), sup("opencode", { catalogo: "gratuitos" }), sup("free-router-opencode"), sup("codex")];
  assert.deepEqual(idsDeGrupos(todas), ["claude", "codex"]);
  assert.deepEqual(opcionesDeAlta(todas, {}).map((o) => o.id), ["claude", "codex"]);
  assert.deepEqual(routers(todas, "free-router-opencode"), ["free-router-opencode"]);
  assert.deepEqual(routers([sup("claude")], "free-router-opencode"), ["free-router-opencode"], "sin Free Router declarado, el de por defecto");
});

test("grupos: varias superficies del mismo proveedor comparten grupo, en orden de aparición", () => {
  const g = grupos([sup("claude", { id: "a" }), sup("codex"), sup("claude", { id: "b" })]);
  assert.deepEqual(g.map((x) => x.map((s) => s.id)), [["a", "b"], ["codex"]]);
});

test("visibles: si todos los proveedores dejaron de cargar sin cuentas ni fallo, nunca se queda en vacio='cargando'", () => {
  const dos = [sup("claude"), sup("codex")];
  assert.deepEqual(
    visibles(dos, { claude: est({ cuentas: null, cargando: false }), codex: est({ cuentas: 0, cargando: false }) }),
    { ids: [], vacio: null },
  );
  assert.deepEqual(
    visibles(dos, { claude: est({ cuentas: null, cargando: true }), codex: est({ cuentas: 0, cargando: false }) }),
    { ids: [], vacio: "cargando" },
  );
});

// ---- PROP-T1: generador con semilla, 500 secuencias de hasta 12 pasos ----
// El oráculo lleva sus propias señales por proveedor (cuántas cuentas, qué está
// vivo, si la lectura falló) y afirma las dos direcciones de I1/I2 por separado,
// sin repetir la fórmula de `visible`.
function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let x = s; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
type Paso = { op: string; id: string; n?: number } | { op: "superficies"; orden: string[] };
const PROVS = ["claude", "codex", "antigravity", "grok", "kimi"];
type Senales = { cuentas: number | undefined; falloLectura: boolean; alta: boolean; aviso: boolean; esperando: number; segunda: boolean; externo: boolean };
const nuevas = (): Senales => ({ cuentas: undefined, falloLectura: false, alta: false, aviso: false, esperando: 0, segunda: false, externo: false });

/** Lo que `Accounts` avisaría dadas las señales: la traducción, no la regla. */
function avisoDe(s: Senales): EstadoDeProveedor {
  return {
    cuentas: s.cuentas ?? null,
    falloDeLectura: s.falloLectura,
    vivo: s.alta || s.aviso || s.esperando > 0,
    bloqueoAlta: s.alta ? { k: "ocupado" } : s.segunda ? { k: "segunda", porque: FRASE } : s.externo ? { k: "externo" } : null,
  };
}

function aplicar(m: Record<string, Senales>, orden: string[], p: Paso): string[] {
  if (p.op === "superficies") return p.orden;
  const s = (m[p.id] ??= nuevas());
  switch (p.op) {
    case "listaOk": s.cuentas = p.n!; s.falloLectura = false; break;
    case "listaFalla": s.cuentas = undefined; s.falloLectura = true; break;
    case "altaEmpieza": s.alta = true; break;
    case "loginDone": s.alta = false; s.cuentas = p.n! > 0 ? p.n! : 0; if (p.n === 0) s.aviso = true; break;
    case "descartar": s.alta = false; break;
    case "cerrarAviso": s.aviso = false; break;
    case "quitar": s.cuentas = Math.max(0, (s.cuentas ?? 0) - 1); break;
    case "esperaCambia": s.esperando = p.n!; break;
    case "segundaCambia": s.segunda = p.n! > 0; break;
    case "externoCambia": s.externo = p.n! > 0; break;
  }
  return orden;
}

function revisar(m: Record<string, Senales>, orden: string[]): string | null {
  const estados = Object.fromEntries(Object.entries(m).map(([id, s]) => [id, avisoDe(s)]));
  const surfs = orden.map((id) => sup(id));
  const v = visibles(surfs, estados);
  const ids = orden.length ? orden : [...SUPPORTED_AGENTS];
  for (const id of ids) {
    const s = m[id];
    const dentro = v.ids.includes(id);
    // I1/I2: cada señal por separado obliga a verlo.
    if (s && (s.cuentas ?? 0) > 0 && !dentro) return `${id} con ${s.cuentas} cuentas no se ve`;
    if (s?.alta && !dentro) return `${id} con alta en curso no se ve`;
    if (s?.aviso && !dentro) return `${id} con aviso abierto no se ve`;
    if (s && s.esperando > 0 && !dentro) return `${id} con espera no se ve`;
    if (s && s.cuentas === undefined && s.falloLectura && !dentro) return `${id} con fallo de lectura no se ve`;
    // Sin ninguna señal, no se ve.
    if (dentro && (!s || ((s.cuentas ?? 0) === 0 && !s.alta && !s.aviso && s.esperando === 0 && !(s.cuentas === undefined && s.falloLectura)))) return `${id} sin señal aparece`;
  }
  if (new Set(v.ids).size !== v.ids.length) return "duplicados";
  const orden2 = ids.filter((i) => v.ids.includes(i));
  if (v.ids.some((x, i) => x !== orden2[i]) || v.ids.length !== orden2.length) return `orden roto ${v.ids} vs ${ids}`;
  // El selector ofrece los mismos ids y copia cada bloqueo.
  const op = opcionesDeAlta(surfs, estados);
  if (JSON.stringify(op.map((o) => o.id)) !== JSON.stringify(ids)) return `opciones ${op.map((o) => o.id)} vs ${ids}`;
  for (const o of op) {
    const s = m[o.id];
    const esperada = s?.alta ? { id: o.id, accion: "bloqueada", motivo: "ocupado" }
      : s?.segunda ? { id: o.id, accion: "bloqueada", motivo: "segunda", porque: FRASE }
      : s?.externo ? { id: o.id, accion: "abrir" }
      : { id: o.id, accion: "agregar" };
    if (JSON.stringify(o) !== JSON.stringify(esperada)) return `opción de ${o.id}: ${JSON.stringify(o)} vs ${JSON.stringify(esperada)}`;
  }
  // I5
  if (v.ids.length === 0) {
    if (v.vacio !== "cargando" && v.vacio !== "sin-cuentas") return "vacío sin razón";
    if (v.vacio === "sin-cuentas" && ids.some((i) => m[i]?.cuentas === undefined)) return "sin-cuentas con un proveedor sin contestar";
  } else if (v.vacio !== null) return "vacío con visibles";
  return null;
}

function fallaCon(pasos: Paso[]): string | null {
  const m: Record<string, Senales> = {};
  let orden = [...PROVS];
  for (const p of pasos) {
    orden = aplicar(m, orden, p);
    const r = revisar(m, orden);
    if (r) return r;
  }
  return null;
}

test("PROP-T1: sobre 500 secuencias aleatorias visibles cumple I1, I2, I5, sin duplicados y en orden", () => {
  const OPS = ["listaOk", "listaFalla", "altaEmpieza", "loginDone", "descartar", "cerrarAviso", "quitar", "esperaCambia", "segundaCambia", "externoCambia", "superficies"];
  for (let seed = 1; seed <= 500; seed++) {
    const r = prng(seed);
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
    let pasos: Paso[] = Array.from({ length: 1 + Math.floor(r() * 12) }, () => {
      const op = pick(OPS);
      if (op === "superficies") {
        const orden = PROVS.filter(() => r() > 0.25);
        for (let i = orden.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [orden[i], orden[j]] = [orden[j], orden[i]]; }
        return { op, orden } as Paso;
      }
      return { op, id: pick(PROVS), n: Math.floor(r() * 4) } as Paso;
    });
    const mal = fallaCon(pasos);
    if (mal) {
      for (let i = 0; i < pasos.length; ) { // recorte: quitar pasos mientras siga fallando
        const menos = pasos.filter((_, k) => k !== i);
        if (fallaCon(menos)) pasos = menos; else i++;
      }
      assert.fail(`semilla ${seed}: ${mal}\n${JSON.stringify(pasos)}`);
    }
  }
});
}

// Merged from ai-providers-view.test.ts
{
test("Cuentas de IA is never blank: loading, failed, the supported agents or the list", () => {
  const failed = { k: "failed" as const, f: { what: "x", detail: "" } };
  assert.equal(aiProvidersView({ k: "loading" }, 0), "loading");
  assert.equal(aiProvidersView(failed, 0), "failed");
  assert.equal(aiProvidersView({ k: "ready" }, 0), "supported");
  assert.equal(aiProvidersView({ k: "ready" }, 3), "list");
  assert.equal(aiProvidersView(failed, 3), "list", "a failed refresh keeps what is on screen");
});

}

// Merged from limits-window-left.test.ts
{
const ventana = (used_pct: number, resets_at: number | null): Window => ({ label: "5h", used_pct, resets_at });

test("una ventana cuyo reset ya pasó se ve entera, no con el uso viejo", () => {
  assert.equal(left(ventana(100, Date.now() - 60_000)), 100);
  assert.equal(left(ventana(100, Date.now() + 3_600_000)), 0);
  assert.equal(left(ventana(37.6, null)), 62);
});

}
