// Loads the CloudFront Functions as plain handlers, for tests and the local e2e server.
import { readFileSync } from 'node:fs';

const load = (name) => new Function(`${readFileSync(new URL(`./${name}.js`, import.meta.url), 'utf8')}\nreturn handler;`)();

export const viewerRequest = load('viewer-request');
export const viewerResponse = load('viewer-response');
export const apiViewerRequest = load('api-viewer-request');

/** Builds the CloudFront event shape (lower-case header names, { value } objects) from a plain request. */
export function event(uri, headers = {}, querystring = {}, ip = '127.0.0.1') {
  const wrap = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), { value: v }]));
  return { viewer: { ip }, request: { method: 'GET', uri, headers: wrap(headers), querystring: wrap(querystring) } };
}
