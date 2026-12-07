import assert from "node:assert/strict";
import test from "node:test";
import { toolMarkId } from "../src/toolMarkNames.ts";

test("Excalidraw no longer has a mark; a server that names it gets none", () => {
  assert.equal(toolMarkId("excalidraw"), null);
  assert.equal(toolMarkId("excalidraw-mcp"), null);
});

test("the marks that stay still resolve", () => {
  assert.equal(toolMarkId("figma"), "figma");
  assert.equal(toolMarkId("figma-escritorio"), "figma");
  assert.equal(toolMarkId("notion"), "notion");
});
