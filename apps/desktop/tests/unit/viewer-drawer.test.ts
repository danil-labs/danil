import assert from "node:assert/strict";
import test from "node:test";
import { createViewerDrawer, screenViewerId, siteViewerId } from "../../../../packages/ui/src/lib/viewerDrawer.ts";

test("sites deduplicate by task session and url, while browser views are distinct", () => {
  const drawer = createViewerDrawer();
  const s1 = drawer.openSite({ url: "http://localhost:3000", project: "p", session: "t1" });
  assert.equal(s1, siteViewerId("t1", "http://localhost:3000"));
  assert.equal(drawer.open(), true);
  assert.equal(drawer.activeId(), s1);

  drawer.openSite({ url: "http://localhost:3000", project: "p", session: "t1" });
  assert.equal(drawer.items().length, 1);

  const b1 = drawer.openBrowser();
  const b2 = drawer.openBrowser("https://example.com");
  assert.notEqual(b1, b2);
  assert.equal(drawer.items().length, 3);
  assert.equal(drawer.activeId(), b2);

  drawer.navigate(b1, "https://danil.ai");
  const updated = drawer.items().find((item) => item.id === b1);
  assert.equal(updated?.kind === "site" ? updated.url : null, "https://danil.ai");
});

test("screens deduplicate by machine, update title, and coexist with sites", () => {
  const drawer = createViewerDrawer();
  const siteId = drawer.openSite({ url: "http://localhost:5173", project: "p", session: "t1" });
  const screenId = drawer.openScreen("vm-1", "vm-1 screen");
  assert.equal(screenId, screenViewerId("vm-1"));
  assert.equal(drawer.items().length, 2);
  assert.equal(drawer.activeId(), screenId);

  drawer.activate(siteId);
  assert.equal(drawer.activeId(), siteId);

  drawer.openScreen("vm-1", "Renamed vm-1 screen");
  assert.equal(drawer.items().length, 2);
  assert.equal(drawer.activeId(), screenId);
  const current = drawer.activeItem();
  assert.equal(current?.kind === "screen" ? current.title : null, "Renamed vm-1 screen");
});

test("closing selects a neighbor, collapses expanded when empty, and closeSession keeps browsers and screens", () => {
  const drawer = createViewerDrawer();
  const site1 = drawer.openSite({ url: "http://localhost:3000", project: "p", session: "t1" });
  const browser = drawer.openBrowser("https://example.com");
  const screen = drawer.openScreen("vm-1", "vm-1 screen");
  drawer.setExpanded(true);
  assert.equal(drawer.expanded(), true);

  drawer.closeSession("t1");
  assert.deepEqual(drawer.items().map((item) => item.id), [browser, screen]);

  drawer.close(screen);
  assert.equal(drawer.activeId(), browser);
  assert.equal(drawer.expanded(), true);

  drawer.close(browser);
  assert.equal(drawer.open(), false);
  assert.equal(drawer.activeId(), null);
  assert.equal(drawer.expanded(), false);

  assert.equal(site1, siteViewerId("t1", "http://localhost:3000"));
});

test("reset clears all open sites and screens", () => {
  const drawer = createViewerDrawer();
  drawer.openScreen("vm-1", "vm-1 screen");
  drawer.openBrowser("https://example.com");
  drawer.setExpanded(true);
  drawer.reset();
  assert.equal(drawer.open(), false);
  assert.equal(drawer.items().length, 0);
  assert.equal(drawer.activeId(), null);
  assert.equal(drawer.expanded(), false);
});
