import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, normalizePath, type Plugin, type UserConfig } from "vite";
import solid from "vite-plugin-solid";
import tailwindcss from "@tailwindcss/vite";
import { webConnectSources, webRelayOrigins, webSessionDeployment } from "../../packages/session/src/session-config";
import { WEB_BUILD_META } from "../../packages/session/src/build-id";
import { buildFlag, webBuildBase } from "../../packages/session/src/buildEnv";
import { webBuildId } from "./scripts/web-build-id.mjs";
import { BILLING_LOGIN_KEY } from "../../packages/platform-client/src/billing-route";
import { MOBILE_WEB_DIR, PHONE_QUERY, WEB_LAYOUT_KEY } from "../../packages/ui/src/lib/webLayout";
import { PREVIEW_AUTH_RETURN_KEY } from "./src/web/preview-auth";

const fonts = resolve(fileURLToPath(
  new URL("./node_modules/@excalidraw/excalidraw/dist/prod/fonts/", import.meta.url),
));

function fontFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? fontFiles(path) : [path];
  });
}

function excalidrawFonts(): Plugin {
  return {
    name: "excalidraw-fonts",
    configureServer(server) {
      server.middlewares.use("/excalidraw/fonts", (req, res, next) => {
        const name = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname).slice(1);
        const path = resolve(fonts, name);
        if (!path.startsWith(fonts + sep) || !path.endsWith(".woff2")) return next();
        try {
          res.setHeader("content-type", "font/woff2");
          res.end(readFileSync(path));
        } catch {
          next();
        }
      });
    },
    generateBundle() {
      for (const path of fontFiles(fonts)) {
        this.emitFile({
          type: "asset",
          fileName: `excalidraw/fonts/${relative(fonts, path).split(sep).join("/")}`,
          source: readFileSync(path),
        });
      }
    },
  };
}

/**
 * Las frases del arranque viajan por lengua (`ui/src/locales/catalogs.ts`): cada `import()` de un
 * JSON de `src/locales/<código>/` cae en el trozo de su lengua (`locale-<código>`), así que cambiar
 * de lengua es una petición, no una por archivo. La lista de los que no van ahí sale del nombre del
 * archivo, igual que los globs de cada módulo de frases; si uno no coincide solo cuesta bytes, no frases.
 */
function localeChunk(id: string): string | undefined {
  const match = /\/apps\/desktop\/src\/locales\/([^/]+)\/([^/]+)\.json$/.exec(normalizePath(id));
  if (!match || match[2] === "manifiesto") return undefined;
  const [, code, file] = match;
  // Los de los módulos de frases perezosos (`handlerPhrases.ts`…) viajan con su módulo, todas las lenguas juntas.
  const lazy = file === "danil" || file === "work" || file === "settings.handler"
    || file === "cli" || file.startsWith("chat.notice") || file === "chat.failure" || file === "chat.session_model" || file === "chat.handover.confirm";
  if (lazy) return undefined;
  // Los de la app montada (`APP` en `catalogs.ts`): la puerta de sesión no los espera.
  const app = file === "settings" || file.startsWith("settings.") || file === "onboarding" || file.startsWith("onboarding.ai.")
    || file === "setup" || file === "workspaces.consent.free_models";
  return app ? `locale-app-${code}` : `locale-${code}`;
}

/**
 * El trozo de frases de la lengua que se va a pintar, pedido desde el `<head>`: sin esto el navegador
 * lo descubre cuando `catalogs.ts` evalúa su `await`, una vuelta de red después de `window-session`.
 * Repite la resolución del arranque (`lib/i18n.ts`: `harness:lengua:ultima`, la preferencia o el
 * sistema; el código, su forma corta, `en`, `es`) con sus dos trozos —arranque y app— y, si la lengua
 * no está completa, también los de `es`, como `necesarias` en `catalogs.ts`. Solo con las lenguas
 * empotradas: un paquete de disco entra después.
 */
function localePreload(bundle: Record<string, { type: string; name?: string; fileName: string }>, base: string): string {
  // Código → los trozos de esa lengua: el del arranque y el de la app (`locale-app-<código>`).
  const files: Record<string, string[]> = {};
  for (const chunk of Object.values(bundle)) {
    const code = chunk.type === "chunk" ? /^locale-(?:app-)?([a-z]+)$/.exec(chunk.name ?? "")?.[1] : undefined;
    if (code) (files[code] ??= []).push(`${base}${chunk.fileName}`);
  }
  if (files.es?.length !== 2) return "";
  return `<script>(function(){try{var f=${JSON.stringify(files)},s=localStorage,p=s.getItem("harness:lengua:ultima")||s.getItem("harness:lengua")||"sistema";`
    + `if(p==="sistema")p=navigator.language||"es";var c=f[p]?p:f[p.split("-")[0]]?p.split("-")[0]:f.en?"en":"es";`
    + `var l=c==="es"||c==="en"?f[c]:f[c].concat(f.es);for(var i=0;i<l.length;i++){var a=document.createElement("link");`
    + `a.rel="modulepreload";a.crossOrigin="";a.href=l[i];document.head.appendChild(a);}}catch(e){}})();</script>`;
}

type OutChunk = { type: "chunk"; fileName: string; imports: string[]; viteMetadata?: { importedCss: Set<string> } };
type OutBundle = Record<string, { type: string; fileName: string } | OutChunk>;

/** El trozo y todo lo que importa estático (los `.js`), y las hojas que trae esa clausura. */
function staticClosure(bundle: OutBundle, from: readonly string[]): { js: string[]; css: string[] } {
  const js: string[] = [];
  const css = new Set<string>();
  const stack = [...from];
  while (stack.length) {
    const file = stack.shift() as string;
    const chunk = bundle[file];
    if (js.includes(file) || chunk?.type !== "chunk") continue;
    js.push(file);
    const out = chunk as OutChunk;
    for (const sheet of out.viteMetadata?.importedCss ?? []) css.add(sheet);
    stack.push(...out.imports);
  }
  return { js, css: [...css] };
}

const preloadTag = (base: string, file: string) => file.endsWith(".css")
  ? `<link rel="preload" as="style" crossorigin href="${base}${file}">`
  : `<link rel="modulepreload" crossorigin href="${base}${file}">`;

/**
 * La cadena del arranque, toda pedida desde el `<head>` (sin esto el navegador la descubre por saltos:
 * `bootstrap` → `web/main` → `window-session` → `app/main`):
 *
 * - `web/main` y lo que importa estático, para toda ruta: `<link rel="modulepreload">` de verdad.
 * - `window-session` y `app/main` (que la sesión importa en paralelo con su comprobación), con sus imports
 *   estáticos y sus hojas, solo en la ruta de escritorio: un script en línea repite las salidas de
 *   `src/web/main.tsx` (teléfono, facturación, vista previa y retorno de OAuth) y, si no aplica ninguna,
 *   agrega los mismos `<link>`. Si se equivoca, solo cuesta bytes o una vuelta de red, nunca otra ruta.
 *
 * Las hojas van como `preload as=style` (con `crossorigin`, igual que el `<link>` que agrega Vite al
 * importarlas): llegan antes sin aplicarse, y el marco del primer pintado no cambia.
 */
function bootPreload(bundle: OutBundle, base: string, files: { webMain: string; session: string; app: string }, phone: boolean): string {
  const always = staticClosure(bundle, [files.webMain]);
  const desk = staticClosure(bundle, [files.session, files.app]);
  const entry = Object.values(bundle).find(c => c.type === "chunk" && (c as { isEntry?: boolean }).isEntry)?.fileName;
  const now = [...always.js, ...always.css].filter(file => file !== entry);
  const later = [...desk.js, ...desk.css].filter(file => !now.includes(file) && file !== entry).map(file => `${base}${file}`);
  const route = [
    `var b=${JSON.stringify(base)},p=location.pathname,c=p.replace(/\\/+$/,""),q=new URLSearchParams(location.search),s=sessionStorage;`,
    // `billingEntry`, `previewAuthEntry` e `isOAuthReturnPath`.
    `if(p===b+"billing"||p===b+"billing/"||/\\/(preview-auth|oauth\\/return)$/.test(c))return;`,
    `if(s.getItem(${JSON.stringify(PREVIEW_AUTH_RETURN_KEY)})||(p===b&&(s.getItem(${JSON.stringify(BILLING_LOGIN_KEY)})||/^bchk_/.test(q.get("checkout")||"")||/^(plan|business|fiscal)$/.test(q.get("settings")||""))))return;`,
    // `phoneRoute` (solo si la build trae el teléfono).
    phone
      ? `if(p.indexOf(b+${JSON.stringify(`${MOBILE_WEB_DIR}/`)})===0)return;var l=localStorage.getItem(${JSON.stringify(WEB_LAYOUT_KEY)});if(l==="mobile"||(l!=="desktop"&&matchMedia(${JSON.stringify(PHONE_QUERY)}).matches))return;`
      : "",
  ].join("");
  const script = `<script data-boot-preload>(function(){try{${route}var f=${JSON.stringify(later)};`
    + `for(var i=0;i<f.length;i++){var a=document.createElement("link"),css=/\\.css$/.test(f[i]);`
    + `a.rel=css?"preload":"modulepreload";if(css)a.setAttribute("as","style");a.crossOrigin="";a.href=f[i];document.head.appendChild(a);}}catch(e){}})();</script>`;
  return [...now.map(file => preloadTag(base, file)), script].join("\n");
}

// The same hash the engine announces (`engine-client` `contract()`): a computer with another one needs an update.
const CONTRACT = JSON.stringify(
  createHash("sha256").update(readFileSync(fileURLToPath(new URL("./src-tauri/crates/engine-protocol/commands.json", import.meta.url)))).digest("hex"),
);

// La entrada del navegador (`src/web/main.tsx`). Sale a `dist-web/<base>` para
// que el Worker de assets sirva las mismas rutas que reenvía la app de Danil;
// origen del borde y política se fijan al compilar.
function webBuild(serve: boolean): UserConfig {
  const env = process.env;
  const session = webSessionDeployment(env);
  // `DANIL_WEB_BASE`, o el nombre anterior mientras dure `legacyCompat.ts` (`buildEnv.ts`).
  const base = webBuildBase(env);
  const relayOrigins = webRelayOrigins(env.RELAY_ORIGIN);
  const connect = webConnectSources(session.origin, relayOrigins);
  const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;
  const defaultRoot = fileURLToPath(new URL("./dist-web/", import.meta.url));
  const defaultOut = join(defaultRoot, base);
  // `--outDir` (o dos builds a la vez) escribe en otra carpeta: `_headers` y la
  // copia de la raíz van junto a lo que de verdad salió, no a `dist-web/`.
  let outDir = defaultOut;
  let root = defaultRoot;
  let policy = "";
  const page: Plugin = {
    name: "terminus-web-page",
    enforce: "post",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      root = outDir === resolve(defaultOut) ? defaultRoot : outDir;
    },
    buildStart() {
      if (!serve) rmSync(root, { recursive: true, force: true });
    },
    transformIndexHtml(html) {
      const out = html.replace("%TERMINUS_WEB_CONNECT%", connect);
      policy = /http-equiv="Content-Security-Policy"\s*content="([^"]*)"/.exec(out)?.[1] ?? "";
      return out;
    },
    generateBundle(_, bundle) {
      // Un `import()` hacia un módulo que ya viaja en el mismo trozo que quien lo pide no parte
      // nada: Vite solo lo avisa («dynamic import will not move module into another chunk») y el
      // módulo se queda en la carga de ese trozo. La web lo rechaza; no hay lista de excepciones.
      const mixed: { module: string; dynamicImporters: string[]; importers: string[] }[] = [];
      const here = fileURLToPath(new URL("../../", import.meta.url));
      const short = (id: string) => normalizePath(relative(here, id));
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const inChunk = new Set(chunk.moduleIds);
        for (const id of chunk.moduleIds) {
          const info = this.getModuleInfo(id);
          if (!info?.importers.length || !info.dynamicImporters.length) continue;
          const sameChunk = info.dynamicImporters.filter(by => !by.includes("/node_modules/") && inChunk.has(by));
          if (sameChunk.length) mixed.push({ module: short(id), dynamicImporters: sameChunk.map(short), importers: info.importers.map(short) });
        }
      }
      this.emitFile({ type: "asset", fileName: ".vite/mixed-imports.json", source: `${JSON.stringify(mixed, null, 2)}\n` });
      if (mixed.length) {
        this.error(`import() anulado por un import estático (dynamic import will not move module into another chunk):\n${mixed.map(m => `  ${m.module}\n    perezoso desde ${m.dynamicImporters.join(", ")}\n    estático desde ${m.importers.join(", ")}`).join("\n")}`);
      }
      const html = bundle["web.html"];
      if (html?.type === "asset" && typeof html.source === "string") {
        const chunkOf = (path: string, what: string) => {
          const id = normalizePath(fileURLToPath(new URL(path, import.meta.url)));
          const found = Object.values(bundle).find(chunk => chunk.type === "chunk" && Object.hasOwn(chunk.modules, id));
          if (!found) this.error(`No se encontró el trozo de ${what} para precargarlo`);
          return found.fileName;
        };
        const links = bootPreload(bundle as OutBundle, base, {
          webMain: chunkOf("./src/web/main.tsx", "web/main"),
          session: chunkOf("../../packages/shell/src/web/window-session.tsx", "window-session"),
          app: chunkOf("../../packages/shell/src/app/main.tsx", "la entrada de la ventana"),
        }, env.DANIL_WEB_PHONE === "1");
        const locale = localePreload(bundle, base);
        if (!locale) this.error("No se encontraron los trozos locale-es y locale-app-es para precargar la lengua");
        html.source = html.source.replace("</head>", `${locale}\n${links}\n</head>`);
        // El id del build (`UpdateNotice`): de todo lo que sale, la página incluida. Va después
        // del hash para no entrar en él; los `.map` y `.vite/` no se sirven y no cuentan.
        const served = Object.values(bundle).filter(f => !f.fileName.startsWith(".vite/") && !f.fileName.endsWith(".map"));
        const build = webBuildId(served.map(f => ({ fileName: f.fileName, content: f.type === "chunk" ? f.code : f.source })));
        html.source = html.source.replace(/<meta charset="UTF-8" \/>/, m => `${m}\n    <meta name="${WEB_BUILD_META}" content="${build}" />`);
        if (!html.source.includes(`name="${WEB_BUILD_META}"`)) this.error("web.html sin <meta charset=\"UTF-8\" />: no hay dónde poner el id del build");
        html.fileName = "index.html";
      }
      if (!policy) this.error("web.html sin Content-Security-Policy");
    },
    // `_headers` lleva lo que un `<meta>` no puede (frame-ancestors). La copia de
    // la raíz es el respaldo de página única: un 404 bajo la base sirve la app.
    writeBundle() {
      if (serve) return;
      const headers = [
        `${base}*`,
        `  Content-Security-Policy: ${policy}; frame-ancestors 'none'`,
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: strict-origin-when-cross-origin",
        "  Strict-Transport-Security: max-age=31536000",
        '  Permissions-Policy: camera=(), microphone=(self "https://messaging.danil.ai"), geolocation=(), payment=(), usb=()',
        "",
      ];
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, "_headers"), headers.join("\n"));
      const index = join(outDir, "index.html");
      if (root !== outDir && existsSync(index)) copyFileSync(index, join(root, "index.html"));
    },
  };
  return {
    base,
    define: {
      __TERMINUS_VERSION__: JSON.stringify(version),
      __DANIL_WEB_API__: JSON.stringify(session),
      __DANIL_WEB_RELAY_ORIGINS__: JSON.stringify(relayOrigins),
      __DANIL_WEB_PHONE__: JSON.stringify(env.DANIL_WEB_PHONE === "1"),
      "import.meta.env.TERMINUS_ALPHA": JSON.stringify(buildFlag(env, "DANIL_WEB_ALPHA")),
      "import.meta.env.TERMINUS_BROADCAST_WRITES": JSON.stringify(buildFlag(env, "DANIL_WEB_BROADCAST_WRITES")),
      "import.meta.env.TERMINUS_BROADCAST_DELIVERY": JSON.stringify(buildFlag(env, "DANIL_WEB_BROADCAST_DELIVERY")),
    },
    plugins: [page],
    // Los iconos de la pestaña solo los usa la web; la ventana de escritorio no los copia.
    publicDir: fileURLToPath(new URL("./web-public/", import.meta.url)),
    build: {
      outDir: defaultOut,
      emptyOutDir: true,
      // `tests/perf/web-bundle-size.mjs` mide la carga de la web sobre este manifiesto.
      manifest: true,
      rollupOptions: { input: fileURLToPath(new URL("./web.html", import.meta.url)) },
    },
  };
}

// Tauri espera un puerto fijo y falla si no está disponible. `strictPort` se
// conserva a propósito: con varias ramas probándose a la vez, un puerto que se
// mueve solo haría que la ventana cargue la app de OTRA rama sin decir nada.
// Mejor que truene. Quién asigna el puerto de cada rama: `scripts/dev.mjs`.
const desktop: UserConfig = {
  // Tailwind v4 es CSS-first: no hay `tailwind.config.js`, los tokens viven en
  // el `@theme` de `src/styles/global.css` y este plugin es todo el cableado.
  plugins: [solid(), tailwindcss(), excalidrawFonts()],
  define: {
    __TERMINUS_CONTRACT__: CONTRACT,
  },
  // noVNC (la pantalla de una VM) usa `await` de nivel superior. Solo lo carga
  // su trozo perezoso: un webview sin soporte falla al abrir esa pestaña, no la app.
  esbuild: { supported: { "top-level-await": true } },
  clearScreen: false,
  build: { rollupOptions: { output: { manualChunks: localeChunk } } },
  // **Sin esto la ventana sale en blanco en desarrollo, y sin un solo error.**
  //
  // `micromark` —que `solid-markdown` arrastra— publica dos builds por
  // condición de exportación:
  //
  //     ".": { "development": "./dev/index.js", "default": "./index.js" }
  //
  // y **solo el de desarrollo importa `debug`**, que es CommonJS. Vite resuelve
  // con la condición `development`, sirve ese archivo crudo, y el navegador
  // muere al evaluarlo:
  //
  //     SyntaxError: The requested module '…/debug/src/browser.js'
  //     does not provide an export named 'default'
  //
  // Eso revienta la evaluación del grafo **entero**: `main.tsx` no llega a
  // correr, `#root` se queda con cero hijos y la consola no dice nada. Se ve
  // idéntico a una app que no arrancó. Salió importando `main.tsx` a mano desde
  // la propia página, que es lo único que hace hablar al error.
  //
  // `optimizeDeps.include` no sirve aquí: con el layout de pnpm ni `micromark`
  // ni `debug` son dependencias directas, y Vite contesta *«Failed to resolve
  // dependency»*. Lo que sí decide es la condición, y se pide `production` a
  // propósito — de micromark no queremos su build de desarrollo, que es
  // justamente el que trae la dependencia rota.
  //
  // Por qué `pnpm build` pasaba y `pnpm desktop:dev` no: en producción se usa
  // la condición `default`, que no importa `debug`.
  optimizeDeps: {
    include: [
      // Llega por `micromark`, y por eso `debug` está declarado en
      // `devDependencies` aunque nadie lo importe: con el layout de pnpm no es
      // alcanzable desde la raíz, y sin declararlo Vite contesta *«Failed to
      // resolve dependency»* y no lo pre-empaqueta.
      "debug",
      // Estos sí se alcanzan atravesando a su padre. `style-to-js` NO se pone:
      // no resuelve por esta vía y tampoco hace falta.
      "solid-markdown > extend",
      "solid-markdown > style-to-object",
      "solid-markdown > inline-style-parser",
    ],
  },
  server: {
    port: Number(process.env.HARNESS_DEV_PORT) || 5174,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
};

export default defineConfig(({ mode, command }) => (mode === "web" ? mergeConfig(desktop, webBuild(command === "serve")) : desktop));
