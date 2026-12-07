import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot, } from "solid-js";
import { forgetRosters, lastRoster, watchRoster } from "../../src/lib/handlerRoster.ts";
import type { HandlerDefinition } from "../../src/lib/model.ts";

const luego = () => new Promise((listo) => setTimeout(listo, 0));

const encargado = (name: string): HandlerDefinition => ({
  name,
  description: "",
  instructions: "",
  tools: [],
  model: null,
  origin: "repo",
  folder: null,
  providers: [],
  own: false,
  own_scope: null,
});

test("una lista que falla se vuelve a pedir: el dock aparece cuando el motor contesta", async () => {
  forgetRosters();
  await createRoot(async (dispose) => {
    let llamadas = 0;
    const roster = watchRoster(
      "app",
      async () => {
        llamadas += 1;
        if (llamadas < 3) throw new Error("engine_down");
        return [encargado("ada")];
      },
      () => 0,
      [0, 0],
    );
    for (let i = 0; i < 10 && roster().length === 0; i += 1) await luego();
    assert.equal(llamadas, 3);
    assert.deepEqual(roster().map((a) => a.name), ["ada"]);
    assert.deepEqual(lastRoster("app")?.map((a) => a.name), ["ada"]);
    dispose();
  });
});

