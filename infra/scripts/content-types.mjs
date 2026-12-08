// Content types S3 can't infer from the file name. publish-site.mjs sets them on upload, and the e2e server
// (web/e2e/serve.mjs) serves them the same way, so tests see what production sends.
export const UPLOAD_TYPES = [
  ['*.md', 'text/markdown; charset=utf-8'],
  ['*.txt', 'text/plain; charset=utf-8'],
  ['*.webmanifest', 'application/manifest+json'],
  ['.well-known/api-catalog', 'application/linkset+json'],
];

/** The UPLOAD_TYPES entry for a path relative to the site root, if any. */
export const uploadTypeOf = (path) =>
  UPLOAD_TYPES.find(([glob]) => (glob.startsWith('*') ? path.endsWith(glob.slice(1)) : path === glob))?.[1];
