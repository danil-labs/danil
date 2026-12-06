/**
 * Which web build a page is: `index.html` carries an id fixed at build time
 * (`<meta name="danil-build">`, written by `vite.config.ts` with `webBuildId`).
 * The page's own tags are not the build: the app adds stylesheets and chunks to
 * `<head>` while it runs, so comparing them with the served HTML always differs.
 */
export const WEB_BUILD_META = "danil-build";

const ID = /^[0-9a-f]{20}$/;
const META = new RegExp(`<meta\\s+name="${WEB_BUILD_META}"\\s+content="([^"]*)"`, "i");

/** The build id in a served `index.html`; null when the HTML is not this app's page. */
export function buildIdOfHtml(html: string): string | null {
  const id = META.exec(html)?.[1] ?? null;
  return id && ID.test(id) ? id : null;
}

/** The build id this tab loaded with. */
export function buildIdOfPage(page: Pick<Document, "querySelector">): string | null {
  const id = page.querySelector(`meta[name="${WEB_BUILD_META}"]`)?.getAttribute("content") ?? null;
  return id && ID.test(id) ? id : null;
}

/** Whether the deployed build is one this tab should offer: known on both sides, different, not dismissed. */
export function offersBuild(own: string | null, deployed: string | null, dismissed: string | null): deployed is string {
  return !!own && !!deployed && deployed !== own && deployed !== dismissed;
}
