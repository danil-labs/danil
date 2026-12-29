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

test("Google's services keep their own logo, by key or by name", () => {
  assert.equal(toolMarkId("google-calendar"), "googlecalendar");
  assert.equal(toolMarkId("Google Calendar"), "googlecalendar");
  assert.equal(toolMarkId("claude_ai_Google_Calendar"), "googlecalendar");
  assert.equal(toolMarkId("Google Drive"), "drive");
  assert.equal(toolMarkId("gmail"), "gmail");
  assert.equal(toolMarkId("google"), "google");
  assert.equal(toolMarkId("google-cloud"), "googlecloud");
});
