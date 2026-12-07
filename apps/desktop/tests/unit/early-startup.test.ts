import assert from "node:assert/strict";
import test from "node:test";

import { listaBasta } from "../../../../packages/features/settings/src/model/early-startup.ts";
import { classifyApply, reconciliar } from "../../../../packages/features/workspace/src/model/apply-kind.ts";
import { mountAfterLanguagePacks, planStartupLanguagePacks } from "../../src/locales/startup.ts";
import "../helpers/catalog.ts";
import { aplicarLenguaDeWorkspace, elegirLengua, lengua, refreshLanguage } from "../../src/lib/i18n.ts";

/**
 * La ventana no espera a `workspaces_startup`. El arranque migra dentro y
 * ha tardado minutos; la lista ligera abre la ventana y el arranque la
 * confirma. Lo que no se adelanta es el alta ni la negativa (`bloqueo`).
 */

const ws = (...ids: string[]) => ids.map((id) => ({ id }));

test("en web con lengua empotrada se omite list_language_packs al arrancar; Desk e idioma externo lo conservan", () => {
  assert.equal(planStartupLanguagePacks(true, false), "skip");
  assert.equal(planStartupLanguagePacks(true, true), "idle");
  assert.equal(planStartupLanguagePacks(false, false), "wait");
  assert.equal(planStartupLanguagePacks(false, true), "wait");
});

test("el catálogo tardío conserva la lengua del workspace elegida tras montar", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  } });
  try {
    elegirLengua("en");
    let finish!: () => void;
    const packs = new Promise<void>((done) => { finish = done; }).then(refreshLanguage);
    await mountAfterLanguagePacks(packs, () => aplicarLenguaDeWorkspace("es"), 20);
    finish();
    await packs;
    assert.equal(lengua(), "es");
    assert.equal(values.get("harness:lengua:ultima"), "es");
    assert.equal(values.get("harness:lengua"), "en");
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("un activo que no está en la lista no se adelanta", () => {
  assert.equal(listaBasta({ workspaces: ws("b"), active: "a" }), false);
});

test("otro activo, otros workspaces o una migración nueva reaplican", () => {
  const lista = { workspaces: ws("a"), active: "a", migrations: [1] };
  assert.equal(reconciliar(lista, { ...lista, active: "b", workspaces: ws("a", "b") }), "aplicar");
  assert.equal(reconciliar(lista, { ...lista, workspaces: ws("a", "c") }), "aplicar");
  assert.equal(reconciliar(lista, { ...lista, migrations: [1, 2] }), "aplicar");
});

test("classifyApply: otro activo, otro contexto, sin activo o un activo fuera de la lista es switch", () => {
  const applied = { context: "ctx_a", workspaces: ws("a", "b"), active: "a" };
  assert.equal(classifyApply(null, applied), "switch", "nada aplicado todavía");
  assert.equal(classifyApply(applied, { ...applied, active: "b" }), "switch", "otro workspace");
  assert.equal(classifyApply(applied, { ...applied, context: "ctx_b" }), "switch", "el mismo id en otra organización");
  assert.equal(classifyApply(applied, { ...applied, active: null }), "switch", "sin activo");
  assert.equal(classifyApply(applied, { ...applied, workspaces: ws("b") }), "switch", "el activo ya no está");
});

test("classifyApply: en Desk el contexto que llega al mismo workspace es refresh; en la web sigue siendo otra organización", () => {
  const applied = { context: null, workspaces: ws("a", "b"), active: "a" };
  const arrived = { context: "ctx_a", workspaces: ws("a", "b"), active: "a" };
  assert.equal(classifyApply(applied, arrived, { contextArrives: true }), "refresh", "null → organización, el mismo workspace");
  assert.equal(classifyApply(applied, arrived), "switch", "la web: otra organización");
  assert.equal(classifyApply(applied, { ...arrived, active: "b" }, { contextArrives: true }), "switch", "con otro workspace es mudanza");
  assert.equal(classifyApply(applied, { ...arrived, workspaces: ws("b") }, { contextArrives: true }), "switch", "el activo ya no está");
  assert.equal(classifyApply(arrived, { ...arrived, context: "ctx_b" }, { contextArrives: true }), "switch", "de una organización a otra");
  assert.equal(classifyApply(arrived, applied, { contextArrives: true }), "switch", "perder el contexto es mudanza");
});

test("classifyApply: en Desk el contexto que llega al mismo workspace es refresh; en la web sigue siendo otra organización", () => {
  const applied = { context: null, workspaces: ws("a", "b"), active: "a" };
  const arrived = { context: "ctx_a", workspaces: ws("a", "b"), active: "a" };
  assert.equal(classifyApply(applied, arrived, { contextArrives: true }), "refresh", "null → organización, el mismo workspace");
  assert.equal(classifyApply(applied, arrived), "switch", "la web: otra organización");
  assert.equal(classifyApply(applied, { ...arrived, active: "b" }, { contextArrives: true }), "switch", "con otro workspace es mudanza");
  assert.equal(classifyApply(applied, { ...arrived, workspaces: ws("b") }, { contextArrives: true }), "switch", "el activo ya no está");
  assert.equal(classifyApply(arrived, { ...arrived, context: "ctx_b" }, { contextArrives: true }), "switch", "de una organización a otra");
  assert.equal(classifyApply(arrived, applied, { contextArrives: true }), "switch", "perder el contexto es mudanza");
});
