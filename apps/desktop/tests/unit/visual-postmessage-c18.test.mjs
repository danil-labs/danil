import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JS_INLINE } from "../../../../packages/ui/src/lib/chat/inlineVisual.ts";
import { LEGACY_NAME } from "../../../../packages/ui/src/lib/legacyCompat.ts";

const desktopRequire = createRequire(new URL("../../package.json", import.meta.url));
const { JSDOM } = desktopRequire("jsdom");
const { build } = await import(pathToFileURL(desktopRequire.resolve("vite")).href);
const { default: solid } = await import(pathToFileURL(desktopRequire.resolve("vite-plugin-solid")).href);

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const LEGACY_THEME = `${LEGACY_NAME}:visual-theme`;
const LEGACY_HEIGHT = `${LEGACY_NAME}:visual-height`;
const LEGACY_ESCAPE = `${LEGACY_NAME}:visual-escape`;
const LEGACY_ERROR = `${LEGACY_NAME}:visual-error`;

test("inlineVisual accepts danil/legacy visual-theme only from parent and validates string font fields (C18)", async () => {
  const dom = new JSDOM("<html><body><p>Chart</p></body></html>", { runScripts: "outside-only" });
  try {
    const { window } = dom;
    const root = window.document.documentElement;
    const posted = [];
    Object.defineProperty(window.document, "fonts", { value: { ready: Promise.resolve() } });
    window.requestAnimationFrame = () => 1;
    window.postMessage = (message, targetOrigin) => {
      posted.push({ message, targetOrigin });
    };
    window.eval(JS_INLINE);
    await Promise.resolve();

    const sendTheme = (source, type, theme) => {
      window.dispatchEvent(new window.MessageEvent("message", { source, data: { type, theme } }));
    };

    // Foreign source is ignored.
    sendTheme(null, "danil:visual-theme", {
      mode: "dark",
      tokens: { "--color-surface": "#000000" },
      fontFamily: "EvilFont",
      fontSize: "99px",
      lineHeight: "99px",
    });
    assert.equal(root.dataset.theme, undefined);

    // Accepts danil:visual-theme from parent and filters non-color tokens.
    sendTheme(window.parent, "danil:visual-theme", {
      mode: "dark",
      tokens: {
        "--color-surface": "#111111",
        "--not-a-color": "red",
        "--color-primary": 123,
      },
      fontFamily: "Geist, sans-serif",
      fontSize: "14px",
      lineHeight: "20px",
    });
    assert.equal(root.dataset.theme, "dark");
    assert.equal(root.style.colorScheme, "dark");
    assert.equal(root.style.getPropertyValue("--color-surface"), "#111111");
    assert.equal(root.style.getPropertyValue("--not-a-color"), "");
    assert.equal(root.style.getPropertyValue("--color-primary"), "");
    assert.equal(root.style.getPropertyValue("--visual-font-family"), "Geist, sans-serif");
    assert.equal(root.style.getPropertyValue("--visual-font-size"), "14px");
    assert.equal(root.style.getPropertyValue("--visual-line-height"), "20px");

    // Non-string fontFamily/fontSize/lineHeight are ignored without overwriting valid values.
    sendTheme(window.parent, "danil:visual-theme", {
      mode: "light",
      tokens: { "--color-surface": "#ffffff" },
      fontFamily: 42,
      fontSize: null,
      lineHeight: {},
    });
    assert.equal(root.dataset.theme, "light");
    assert.equal(root.style.getPropertyValue("--color-surface"), "#ffffff");
    assert.equal(root.style.getPropertyValue("--visual-font-family"), "Geist, sans-serif");
    assert.equal(root.style.getPropertyValue("--visual-font-size"), "14px");
    assert.equal(root.style.getPropertyValue("--visual-line-height"), "20px");

    // Accepts legacy visual-theme as well.
    sendTheme(window.parent, LEGACY_THEME, {
      mode: "dark",
      tokens: { "--color-surface": "#222222" },
      fontFamily: "Inter, sans-serif",
      fontSize: "15px",
      lineHeight: "22px",
    });
    assert.equal(root.dataset.theme, "dark");
    assert.equal(root.style.getPropertyValue("--color-surface"), "#222222");
    assert.equal(root.style.getPropertyValue("--visual-font-family"), "Inter, sans-serif");
    assert.equal(root.style.getPropertyValue("--visual-font-size"), "15px");
    assert.equal(root.style.getPropertyValue("--visual-line-height"), "22px");

    // E4a still emits legacy escape event.
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    assert.ok(posted.some((entry) => entry.message?.type === LEGACY_ESCAPE));
  } finally {
    dom.window.close();
  }
});

test("mobile WebFrame enforces origin === 'null', Number.isFinite height, and dual danil/legacy visual messages (C18)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danil-webframe-c18-"));
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost" });
  const prevWindow = globalThis.window;
  const prevMessageEvent = globalThis.MessageEvent;
  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, "MessageEvent", { value: dom.window.MessageEvent, configurable: true, writable: true });

  const stubReact = `
    let hooks = [];
    let cursor = 0;
    let cleanups = [];
    let lastHeight = null;
    export function __resetHooks() {
      for (const fn of cleanups) fn();
      hooks = [];
      cursor = 0;
      cleanups = [];
      lastHeight = null;
    }
    export function __getHeight() { return lastHeight; }
    export function useRef(initial) {
      const i = cursor++;
      if (!hooks[i]) hooks[i] = { current: initial };
      return hooks[i];
    }
    export function useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) {
        hooks[i] = initial;
        lastHeight = initial;
      }
      const set = (next) => {
        hooks[i] = typeof next === "function" ? next(hooks[i]) : next;
        lastHeight = hooks[i];
      };
      return [hooks[i], set];
    }
    export function useEffect(fn) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
  `;
  const stubJsx = `
    export function jsx(type, props) { return { type, props }; }
    export const jsxs = jsx;
    export const Fragment = Symbol("Fragment");
  `;
  const stubRn = `
    export const View = "View";
    export const StyleSheet = { hairlineWidth: 1, create: (s) => s };
  `;
  const stubTheme = `export function useTheme() { return { border: "#333" }; }`;
  const stubChat = `export const SANDBOX_ARTEFACTO = "allow-scripts";`;

  try {
    const entry = join(dir, "entry.ts");
    const webFramePath = join(REPO, "apps/mobile/src/ui/chat/WebFrame.tsx");
    await writeFile(
      entry,
      `export { WebFrame } from ${JSON.stringify(webFramePath)};
       export { __resetHooks, __getHeight } from "react";`,
    );
    await build({
      configFile: false,
      logLevel: "silent",
      esbuild: { jsx: "automatic", jsxImportSource: "react", tsconfigRaw: "{}" },
      plugins: [
        {
          name: "webframe-stubs",
          enforce: "pre",
          resolveId(source) {
            if (source === "react") return "\0stub-react";
            if (source === "react/jsx-runtime") return "\0stub-jsx";
            if (source === "react-native") return "\0stub-rn";
            if (source === "../theme") return "\0stub-theme";
            if (source === "@danil/chat") return "\0stub-chat";
            return null;
          },
          load(id) {
            if (id === "\0stub-react") return stubReact;
            if (id === "\0stub-jsx") return stubJsx;
            if (id === "\0stub-rn") return stubRn;
            if (id === "\0stub-theme") return stubTheme;
            if (id === "\0stub-chat") return stubChat;
            return null;
          },
        },
      ],
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry, formats: ["es"], fileName: () => "webframe.mjs" },
      },
    });

    const mod = await import(pathToFileURL(join(dir, "webframe.mjs")).href);
    let readyCount = 0;
    let errorCount = 0;
    const rendered = mod.WebFrame({
      html: "<p>Hi</p>",
      minHeight: 48,
      maxHeight: 500,
      onReady: () => {
        readyCount += 1;
      },
      onError: () => {
        errorCount += 1;
      },
    });
    const iframeEl = rendered.props.children;
    const fakeFrameWindow = { kind: "frame" };
    iframeEl.props.ref.current = { contentWindow: fakeFrameWindow };

    const dispatch = (origin, source, data) => {
      dom.window.dispatchEvent(new dom.window.MessageEvent("message", { origin, source, data }));
    };

    // Must reject non-"null" origin and wrong source for both height and error.
    dispatch("https://evil.example", fakeFrameWindow, { type: "danil:visual-height", height: 250 });
    dispatch("http://localhost", fakeFrameWindow, { type: LEGACY_HEIGHT, height: 250 });
    dispatch("null", dom.window, { type: "danil:visual-height", height: 250 });
    dispatch("https://evil.example", fakeFrameWindow, { type: "danil:visual-error" });
    dispatch("null", dom.window, { type: LEGACY_ERROR });
    assert.equal(mod.__getHeight(), 48);
    assert.equal(readyCount, 0);
    assert.equal(errorCount, 0);

    // Must reject non-finite heights before clamping.
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "250", null]) {
      dispatch("null", fakeFrameWindow, { type: "danil:visual-height", height: bad });
    }
    assert.equal(mod.__getHeight(), 48);
    assert.equal(readyCount, 0);

    // Accepts danil:visual-height and clamps to [minHeight, maxHeight].
    dispatch("null", fakeFrameWindow, { type: "danil:visual-height", height: 10 });
    assert.equal(mod.__getHeight(), 48);
    assert.equal(readyCount, 1);

    dispatch("null", fakeFrameWindow, { type: "danil:visual-height", height: 900 });
    assert.equal(mod.__getHeight(), 500);
    assert.equal(readyCount, 2);

    // Accepts legacy visual-height.
    dispatch("null", fakeFrameWindow, { type: LEGACY_HEIGHT, height: 320 });
    assert.equal(mod.__getHeight(), 320);
    assert.equal(readyCount, 3);

    // Accepts both danil:visual-error and legacy visual-error from null origin + frame source.
    dispatch("null", fakeFrameWindow, { type: "danil:visual-error" });
    assert.equal(errorCount, 1);
    dispatch("null", fakeFrameWindow, { type: LEGACY_ERROR });
    assert.equal(errorCount, 2);

    mod.__resetHooks();
  } finally {
    Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, "MessageEvent", { value: prevMessageEvent, configurable: true, writable: true });
    dom.window.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("PluginFrame requires exact targetOrigin + frame source, rejects opaque 'null' origin, and never posts to '*' (C18)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danil-pluginframe-c18-"));
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const win = dom.window;
  const saved = new Map();
  for (const key of [
    "window", "document", "navigator", "localStorage", "HTMLElement",
    "Element", "SVGElement", "Node", "MutationObserver", "Event",
    "CustomEvent", "MessageEvent", "getComputedStyle",
  ]) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: key === "window" ? win : win[key],
      configurable: true,
      writable: true,
    });
  }
  win.localStorage.setItem("harness:lengua", "es");

  try {
    const pluginFramePath = join(REPO, "packages/shell/src/shell/PluginFrame.tsx");
    const channelsUpgradePath = join(REPO, "packages/host/src/channels-upgrade.ts");
    const virtualEntry = join(REPO, "apps/desktop/tests/unit/__plugin_frame_c18_entry__.tsx");
    const entrySource = `import { render } from "solid-js/web";
import PluginFrame from ${JSON.stringify(pluginFramePath)};
export { registerOrganizationSelector } from ${JSON.stringify(channelsUpgradePath)};
export function mountPlugin(root: HTMLElement, url: string) {
  return render(() => (
    <PluginFrame
      pluginId="test"
      title="Test"
      url={url}
      workspaceId="42"
      contextId="ctx_1"
      orgId="org_1"
      orgName="Acme"
      orgKind="organization"
      planKey="pro"
      planLabel="Pro"
    />
  ), root);
}`;
    await build({
      configFile: false,
      root: join(REPO, "apps/desktop"),
      logLevel: "silent",
      plugins: [
        {
          name: "virtual-plugin-entry",
          enforce: "pre",
          resolveId(source) {
            if (source === virtualEntry) return virtualEntry;
            return null;
          },
          load(id) {
            if (id === virtualEntry) return entrySource;
            return null;
          },
        },
        solid(),
      ],
      resolve: { conditions: ["browser"] },
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry: virtualEntry, formats: ["es"], fileName: () => "plugin.mjs" },
      },
    });

    const mod = await import(pathToFileURL(join(dir, "plugin.mjs")).href);
    const root = win.document.getElementById("root");
    const dispose = mod.mountPlugin(root, "https://messaging.danil.ai/?module=inbox");
    try {
      const frame = root.querySelector("iframe");
      assert.ok(frame);
      assert.equal(
        frame.getAttribute("sandbox"),
        "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads",
      );
      const posted = [];
      const frameWin = frame.contentWindow;
      const origPost = frameWin.postMessage.bind(frameWin);
      frameWin.postMessage = (data, targetOrigin) => {
        posted.push({ data, targetOrigin });
        return origPost(data, targetOrigin);
      };

      const dispatch = (origin, source, data) => {
        win.dispatchEvent(new win.MessageEvent("message", { origin, source, data }));
      };

      // Wrong origin or wrong source must not trigger any outbound postMessage.
      dispatch("null", frameWin, { type: "danil:ready" });
      dispatch("https://evil.example", frameWin, { type: "danil:ready" });
      dispatch("https://messaging.danil.ai", win, { type: "danil:ready" });
      assert.equal(posted.length, 0);

      // Exact targetOrigin + frame source triggers context/theme posts strictly to targetOrigin (never "*").
      dispatch("https://messaging.danil.ai", frameWin, { type: "danil:ready" });
      assert.ok(posted.length >= 2);
      assert.ok(posted.every((p) => p.targetOrigin === "https://messaging.danil.ai"));
      assert.ok(posted.some((p) => p.data?.type === LEGACY_THEME));
      const ctxPost = posted.find((p) => p.data?.type === "danil:context");
      assert.ok(ctxPost);
      assert.equal(ctxPost.data.orgName, "Acme");
      assert.equal(ctxPost.data.orgKind, "organization");
      assert.equal(ctxPost.data.planKey, "pro");
      assert.equal(ctxPost.data.planLabel, "Pro");
      // Sin selector de organizaciones montado, no se anuncia capabilities:['org-switcher'].
      assert.equal(ctxPost.data.capabilities, undefined);

      // ui/initialize responde hostContext sin org-switcher mientras el selector no está montado.
      posted.length = 0;
      dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "2.0", id: 7, method: "ui/initialize" });
      const initReply = posted.find((p) => p.data?.id === 7);
      assert.ok(initReply);
      assert.equal(initReply.data.result.hostContext.orgName, "Acme");
      assert.equal(initReply.data.result.hostContext.orgKind, "organization");
      assert.equal(initReply.data.result.hostContext.planKey, "pro");
      assert.equal(initReply.data.result.hostContext.planLabel, "Pro");
      assert.equal(initReply.data.result.hostContext.capabilities, undefined);

      // Al montar el selector, el puente anuncia capabilities:['org-switcher'] y atiende solo JSON-RPC 2.0
      // `{ jsonrpc: '2.0', method: 'danil/org-switcher:open' }` desde origen y ventana exactos del iframe.
      let switcherOpens = 0;
      posted.length = 0;
      const unregisterSelector = mod.registerOrganizationSelector(() => { switcherOpens++; });
      try {
        const ctxWithSwitcher = posted.find((p) => p.data?.type === "danil:context");
        assert.deepEqual(ctxWithSwitcher?.data?.capabilities, ["org-switcher"]);
        posted.length = 0;
        dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "2.0", id: 8, method: "ui/initialize" });
        const initWithSwitcher = posted.find((p) => p.data?.id === 8);
        assert.deepEqual(initWithSwitcher?.data?.result?.hostContext?.capabilities, ["org-switcher"]);

        dispatch("https://evil.example", frameWin, { jsonrpc: "2.0", method: "danil/org-switcher:open" });
        dispatch("https://messaging.danil.ai", win, { jsonrpc: "2.0", method: "danil/org-switcher:open" });
        dispatch("https://messaging.danil.ai", frameWin, { method: "danil/org-switcher:open" });
        dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "1.0", method: "danil/org-switcher:open" });
        dispatch("https://messaging.danil.ai", frameWin, { type: "danil/org-switcher:open" });
        dispatch("https://messaging.danil.ai", frameWin, { type: "danil:open-organization-selector" });
        dispatch("https://messaging.danil.ai", frameWin, { type: "danil:upgrade-plan" });
        assert.equal(switcherOpens, 0);

        posted.length = 0;
        dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "2.0", method: "danil/org-switcher:open" });
        assert.equal(switcherOpens, 1);
        assert.equal(posted.length, 0);

        dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "2.0", id: 9, method: "danil/org-switcher:open" });
        assert.equal(switcherOpens, 2);
        assert.ok(posted.some((p) => p.data?.id === 9 && p.data?.result?.ok === true));
      } finally {
        unregisterSelector();
      }
      // Al desmontar el selector, vuelve a omitirse capabilities:['org-switcher'].
      posted.length = 0;
      dispatch("https://messaging.danil.ai", frameWin, { jsonrpc: "2.0", id: 10, method: "ui/initialize" });
      const initAfterUnmount = posted.find((p) => p.data?.id === 10);
      assert.equal(initAfterUnmount?.data?.result?.hostContext?.capabilities, undefined);
    } finally {
      dispose();
    }

    // Opaque URL ("about:blank" -> origin "null") must never accept or post messages.
    root.replaceChildren();
    const disposeOpaque = mod.mountPlugin(root, "about:blank");
    try {
      const frame = root.querySelector("iframe");
      assert.ok(frame);
      const posted = [];
      const frameWin = frame.contentWindow;
      frameWin.postMessage = (data, targetOrigin) => {
        posted.push({ data, targetOrigin });
      };
      win.dispatchEvent(new win.MessageEvent("message", {
        origin: "null",
        source: frameWin,
        data: { type: "danil:ready" },
      }));
      assert.equal(posted.length, 0);
    } finally {
      disposeOpaque();
    }

    // Non-messaging origin must receive proxyHttp:false, 403 proxy_origin_forbidden, no microphone allow, and ignored messaging events.
    root.replaceChildren();
    const disposeExternal = mod.mountPlugin(root, "https://external-plugin.example/app");
    try {
      const frame = root.querySelector("iframe");
      assert.ok(frame);
      assert.equal(frame.getAttribute("allow"), "clipboard-write");
      const posted = [];
      const frameWin = frame.contentWindow;
      frameWin.postMessage = (data, targetOrigin) => {
        posted.push({ data, targetOrigin });
      };
      let agentsChanged = 0;
      let channelsChanged = 0;
      const onAgents = () => { agentsChanged += 1; };
      const onChannels = () => { channelsChanged += 1; };
      win.addEventListener("danil:inbox-agents-changed", onAgents);
      win.addEventListener("danil:channels-changed", onChannels);
      try {
        win.dispatchEvent(new win.MessageEvent("message", {
          origin: "https://external-plugin.example",
          source: frameWin,
          data: { jsonrpc: "2.0", id: 11, method: "ui/initialize" },
        }));
        const extInit = posted.find((p) => p.data?.id === 11);
        assert.equal(extInit?.data?.result?.hostCapabilities?.proxyHttp, false);

        win.dispatchEvent(new win.MessageEvent("message", {
          origin: "https://external-plugin.example",
          source: frameWin,
          data: { jsonrpc: "2.0", id: 12, method: "danil/http", params: { method: "GET", path: "/v1/extensions" } },
        }));
        win.dispatchEvent(new win.MessageEvent("message", {
          origin: "https://external-plugin.example",
          source: frameWin,
          data: { type: "danil:agents-changed" },
        }));
        win.dispatchEvent(new win.MessageEvent("message", {
          origin: "https://external-plugin.example",
          source: frameWin,
          data: { type: "danil:channel-connected" },
        }));
        await new Promise((resolve) => setTimeout(resolve, 10));
        const denied = posted.find((p) => p.data?.id === 12);
        assert.equal(denied?.data?.result?.status, 403);
        assert.equal(denied?.data?.result?.body?.code, "proxy_origin_forbidden");
        assert.equal(agentsChanged, 0);
        assert.equal(channelsChanged, 0);
      } finally {
        win.removeEventListener("danil:inbox-agents-changed", onAgents);
        win.removeEventListener("danil:channels-changed", onChannels);
      }
    } finally {
      disposeExternal();
    }
  } finally {
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    win.close();
    await rm(dir, { recursive: true, force: true });
  }
});
