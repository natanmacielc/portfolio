import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The built site in dist/: every HTML page, and the route each one is served at. */
export const DIST = new URL('../../dist/', import.meta.url).pathname;

export function htmlFiles(dir: string = DIST): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : e.name.endsWith('.html') ? [p] : [];
  });
}

/** dist/about/index.html → /about, dist/index.html → /, dist/404.html → (skipped: see NOT_FOUND). */
export const routes = htmlFiles()
  .map((f) => '/' + relative(DIST, f).replace(/(^|\/)index\.html$/, '').replace(/\.html$/, ''))
  .filter((r) => r !== '/404')
  .map((r) => (r.length > 1 ? r.replace(/\/$/, '') : r))
  .sort();

/** A path no page lives at: the server answers it with the 404 page, as CloudFront does. */
export const NOT_FOUND = '/this-route-does-not-exist';
