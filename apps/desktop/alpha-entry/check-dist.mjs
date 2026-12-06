import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** `packages/platform-client/src/upload-origin.ts`: Workers Builds runs this file alone, without TypeScript. */
const TASK_UPLOADS_ORIGIN = "https://danil-task-uploads-beta-692771913305.s3.us-east-1.amazonaws.com";

const REBUILD_HINT =
  "Rebuild with: DANIL_WEB_API_ORIGIN=https://edge.danil.ai TERMINUS_WEB_BASE=/ DANIL_WEB_PHONE=1 pnpm -C apps/desktop web:build && pnpm -C apps/desktop web:phone";

const fail = (reason) => new Error(`Invalid dist-web for root deployment: ${reason}. ${REBUILD_HINT}`);

/** Validates that dist-web was built with TERMINUS_WEB_BASE=/ and includes /m/ mobile assets. */
export function validateDistWeb(distDir) {
  const indexPath = join(distDir, "index.html");
  if (!existsSync(indexPath)) throw fail(`missing ${indexPath}`);

  if (existsSync(join(distDir, "terminus"))) {
    throw fail(`found unexpected terminus/ subdirectory under ${distDir}`);
  }

  const indexHtml = readFileSync(indexPath, "utf8");
  if (/(?:src|href)=["']\/terminus\//i.test(indexHtml)) {
    throw fail("index.html references /terminus/ asset paths");
  }

  const refPattern = /(src|href)=["'](\/(?:assets\/|favicon[^"'?#]*|apple-touch-icon[^"'?#]*)[^"'?#]*)/gi;
  const checkedAssets = [];
  const seen = new Set();
  let hasRootJsEntry = false;

  for (const match of indexHtml.matchAll(refPattern)) {
    const attr = match[1].toLowerCase();
    const ref = match[2];
    if (attr === "src" && /^\/assets\/.+\.js$/i.test(ref)) hasRootJsEntry = true;
    if (seen.has(ref)) continue;
    seen.add(ref);
    checkedAssets.push(ref);
    const assetPath = join(distDir, ref.slice(1));
    if (!existsSync(assetPath)) {
      throw fail(`missing referenced asset ${ref} at ${assetPath}`);
    }
  }

  if (!hasRootJsEntry) {
    throw fail("index.html is missing a root /assets/*.js script entry");
  }

  // `UpdateNotice` compares this id with the deployed page: without it the notice never offers a deploy.
  if (!/<meta\s+name="danil-build"\s+content="[0-9a-f]{20}"/.test(indexHtml)) {
    throw fail('index.html is missing <meta name="danil-build"> with the build id');
  }

  const headersPath = join(distDir, "_headers");
  if (!existsSync(headersPath)) throw fail(`missing ${headersPath}`);

  const headersRaw = readFileSync(headersPath, "utf8");
  const headerLines = headersRaw.split(/\r?\n/);
  if (headersRaw.trimStart().startsWith("/terminus/*") || headerLines.some((line) => line.trim() === "/terminus/*")) {
    throw fail("_headers targets /terminus/* instead of /*");
  }
  if (!headerLines.some((line) => line.trim() === "/*")) {
    throw fail("_headers is missing root rule /*");
  }
  const connect = headersRaw.match(/connect-src([^;\n]*)/)?.[1].trim().split(/\s+/) ?? [];
  if (!connect.some((source) => source === TASK_UPLOADS_ORIGIN)) {
    throw fail(`_headers connect-src does not allow ${TASK_UPLOADS_ORIGIN}: large attachments cannot upload their parts`);
  }

  const phoneIndexPath = join(distDir, "m", "index.html");
  if (!existsSync(phoneIndexPath)) {
    throw fail(`missing mobile bundle at ${phoneIndexPath}`);
  }

  return { ok: true, checkedAssets };
}

/** Asserts dist-web validity for the default or supplied output directory. */
export function assertDistWeb(distDir = fileURLToPath(new URL("../dist-web/", import.meta.url))) {
  return validateDistWeb(distDir);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = assertDistWeb();
    console.log(`alpha-entry dist-web check ok (${result.checkedAssets.length} assets verified).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
