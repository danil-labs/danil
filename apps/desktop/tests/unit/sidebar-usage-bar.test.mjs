import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/sidebar-usage-bar-fixture.tsx");
const TICK = () => new Promise((resolve) => setTimeout(resolve, 40));

async function withDom(fn) {
  const dir = await mkdtemp(join(tmpdir(), "danil-sidebar-usage-"));
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const keys = [
    "window", "document", "navigator", "localStorage", "HTMLElement",
    "Element", "HTMLHeadElement", "SVGElement", "DocumentFragment", "Node", "MutationObserver", "Event", "MouseEvent",
    "KeyboardEvent", "PointerEvent", "CustomEvent", "getComputedStyle",
    "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver",
  ];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value =
      key === "window"
        ? dom.window
        : key === "ResizeObserver"
          ? class { observe() {} unobserve() {} disconnect() {} }
          : key === "PointerEvent"
            ? dom.window.MouseEvent
            : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  dom.window.localStorage.setItem("harness:lengua", "es");
  try {
    await build({
      configFile: false,
      logLevel: "silent",
      plugins: [solid()],
      resolve: { conditions: ["browser"] },
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry: FIXTURE, formats: ["es"], fileName: () => "bundle.mjs" },
      },
    });
    const mod = await import(pathToFileURL(join(dir, "bundle.mjs")));
    await fn(mod, dom.window.document.getElementById("root"), dom.window.localStorage);
  } finally {
    dom.window.close();
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
}

test("SidebarUsageBar renders Danil Credits first with numeric balance, fixed provider order, cached boot consumption, and workspace isolation", async () => {
  await withDom(async (mod, root) => {
    const {
      createSignal,
      setCapabilities,
      setDisplayWorkspaceContext,
      readBootUsageSnapshot,
      writeBootUsageSnapshot,
      mountSidebarUsageBar,
    } = mod;

    writeBootUsageSnapshot("ws-a", {
      credits: 974.88,
      providers: [
        { id: "claude", label: "Claude Code", connected: false, remaining: null, resetsAt: null },
        { id: "codex", label: "Codex", connected: true, remaining: 82, resetsAt: Date.now() + 3600_000 },
        { id: "antigravity", label: "Antigravity", connected: true, remaining: 40, resetsAt: Date.now() + 3600_000 },
        { id: "grok", label: "Grok", connected: false, remaining: null, resetsAt: null },
        { id: "opencode", label: "OpenCode", connected: false, remaining: null, resetsAt: null },
        { id: "zcode", label: "ZCode", connected: false, remaining: null, resetsAt: null },
      ],
    });

    const [ctx, setCtx] = createSignal("ctx-a");
    setDisplayWorkspaceContext("ctx-a");

    let nextBalance = 974.88;
    let resolveBalance = null;
    setCapabilities({
      danilCredits: {
        scope: () => ctx(),
        readBalance: async () => {
          if (resolveBalance) return resolveBalance;
          return await new Promise((resolve) => {
            resolveBalance = resolve;
          });
        },
      },
    });

    const [workspace, setWorkspace] = createSignal("ws-a");
    const [activeWorkspace, setActiveWorkspace] = createSignal("ws-a");
    const [agents, setAgents] = createSignal([]);
    const [accountsByAgent, setAccountsByAgent] = createSignal([]);
    const [accountsLoadedFor, setAccountsLoadedFor] = createSignal(null);
    const [activeCards, setActiveCards] = createSignal([]);
    const [reads, setReads] = createSignal({});

    const usage = {
      accountsByAgent,
      accountsLoadedFor,
      activeCards,
      reads,
      lastGoodReads: () => ({}),
      statuses: () => ({}),
      inProgress: () => ({}),
      updating: () => false,
      rename: async () => {},
      refresh: () => {},
      refreshAll: () => {},
    };

    const dispose = mountSidebarUsageBar(root, {
      usage,
      agent: "claude",
      get agents() { return agents(); },
      get workspace() { return workspace(); },
      get activeWorkspace() { return activeWorkspace(); },
      onManage: () => {},
    });

    // Immediate frame from localStorage before live RPCs settle.
    const buttons = () => [...root.querySelectorAll("[data-provider-usage]")];
    const order = () => buttons().map((el) => el.getAttribute("data-provider-usage"));
    assert.deepEqual(order(), ["danil", "claude", "codex", "antigravity", "grok", "opencode", "zcode"]);

    const danilBtn = buttons()[0];
    assert.equal(danilBtn.querySelector("[data-danil-credits-balance]")?.textContent?.trim(), "974");
    assert.match(danilBtn.getAttribute("aria-label") ?? "", /974\.88/);
    // Danil Credits shows number instead of QuotaRing svg (the brand SVG itself has viewBox "0 0 211 200", ring has "0 0 12 12").
    assert.equal(danilBtn.querySelector('svg[viewBox="0 0 12 12"]'), null);

    // Cached connected provider rings render immediately.
    const codexBtn = root.querySelector('[data-provider-usage="codex"]');
    assert.equal(codexBtn.hasAttribute("data-provider-disconnected"), false);
    assert.ok(codexBtn.querySelector('svg[viewBox="0 0 12 12"]'), "cached codex ring renders before live fetch");
    assert.match(codexBtn.getAttribute("aria-label") ?? "", /82%/);

    const antigravityBtn = root.querySelector('[data-provider-usage="antigravity"]');
    assert.match(antigravityBtn.getAttribute("aria-label") ?? "", /40%/);

    const claudeBtn = root.querySelector('[data-provider-usage="claude"]');
    assert.equal(claudeBtn.hasAttribute("data-provider-disconnected"), true);
    assert.equal(claudeBtn.querySelector('svg[viewBox="0 0 12 12"]'), null);

    // Live providers resolve in reverse order, yet DOM keeps canonical fixed order with no ring drop while accounts load.
    setAgents([
      { id: "zcode", label: "ZCode", available: true, path: null, version: null, driver: true, limits: false },
      { id: "opencode", label: "OpenCode", available: true, path: null, version: null, driver: true, limits: false },
      { id: "grok", label: "Grok", available: true, path: null, version: null, driver: true, limits: false },
      { id: "antigravity", label: "Antigravity", available: true, path: null, version: null, driver: true, limits: true },
      { id: "codex", label: "Codex", available: true, path: null, version: null, driver: true, limits: true },
      { id: "claude", label: "Claude Code", available: true, path: null, version: null, driver: true, limits: true },
      { id: "opencode-local", label: "OpenCode Local", available: false, path: null, version: null, driver: false, limits: false },
    ]);
    await TICK();

    assert.deepEqual(order(), ["danil", "claude", "codex", "antigravity", "grok", "opencode", "zcode"]);
    assert.ok(root.querySelector('[data-provider-usage="codex"] svg[viewBox="0 0 12 12"]'));

    // Live accounts settle + live limits update.
    const futureReset = Date.now() + 7200_000;
    setActiveCards([
      {
        agent: "antigravity",
        label: "Antigravity",
        active: "ag-1",
        accounts: [{ id: "ag-1", label: "a@g" }],
        cuenta: { id: "ag-1", label: "a@g" },
      },
      {
        agent: "codex",
        label: "Codex",
        active: "cx-1",
        accounts: [{ id: "cx-1", label: "c@o" }],
        cuenta: { id: "cx-1", label: "c@o" },
      },
    ]);
    setAccountsByAgent([
      { agent: "antigravity", label: "Antigravity", active: "ag-1", accounts: [{ id: "ag-1" }] },
      { agent: "codex", label: "Codex", active: "cx-1", accounts: [{ id: "cx-1" }] },
    ]);
    setAccountsLoadedFor("ws-a");
    setReads({
      "codex\u0000cx-1": {
        mode: "read",
        plan: "Plus",
        fetched_at: Date.now(),
        windows: [{ label: "5h", used_pct: 35, resets_at: futureReset }],
      },
      "antigravity\u0000ag-1": {
        mode: "read",
        plan: "Pro",
        fetched_at: Date.now(),
        windows: [{ label: "5h", used_pct: 10, resets_at: futureReset }],
      },
    });

    if (resolveBalance) resolveBalance(512.25);
    else nextBalance = 512.25;
    await TICK();

    const danilBtnAfter = root.querySelector('[data-provider-usage="danil"]');
    assert.equal(danilBtnAfter?.querySelector("[data-danil-credits-balance]")?.textContent?.trim(), "512");
    assert.match(danilBtnAfter?.getAttribute("aria-label") ?? "", /512\.25/);
    assert.match(root.querySelector('[data-provider-usage="codex"]').getAttribute("aria-label") ?? "", /65%/);
    assert.match(root.querySelector('[data-provider-usage="antigravity"]').getAttribute("aria-label") ?? "", /90%/);

    const savedA = readBootUsageSnapshot("ws-a");
    assert.equal(savedA.credits, 512.25);
    assert.deepEqual(
      savedA.providers.map((p) => [p.id, p.connected, p.remaining]),
      [
        ["claude", false, null],
        ["codex", true, 65],
        ["antigravity", true, 90],
        ["grok", false, null],
        ["opencode", false, null],
        ["zcode", false, null],
      ],
    );

    // Switch to unseen workspace ws-b: must not leak ws-a credits or provider consumption.
    resolveBalance = null;
    setCapabilities({
      danilCredits: {
        scope: () => ctx(),
        readBalance: async () => await new Promise(() => {}),
      },
    });
    setDisplayWorkspaceContext("ctx-b");
    setCtx("ctx-b");
    setActiveCards([]);
    setAccountsByAgent([]);
    setAccountsLoadedFor(null);
    setReads({});
    setWorkspace("ws-b");
    setActiveWorkspace("ws-b");
    await TICK();

    assert.equal(root.querySelector('[data-provider-usage="danil"] [data-danil-credits-balance]'), null);
    assert.equal(root.querySelector('[data-provider-usage="codex"]')?.hasAttribute("data-provider-disconnected"), true);
    assert.equal(root.querySelector('[data-provider-usage="codex"] svg[viewBox="0 0 12 12"]'), null);
    assert.equal(readBootUsageSnapshot("ws-a").credits, 512.25);
    assert.equal(nextBalance, 974.88);

    dispose();
  });
});
