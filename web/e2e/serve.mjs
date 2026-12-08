// Static server for dist/ that behaves like production: CloudFront's viewer functions (infra/edge) route the
// request, S3 serves the object with the content type set on upload, and a missing object gets 404.html.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { viewerRequest, viewerResponse, event } from '../../infra/edge/index.mjs';
import { uploadTypeOf } from '../../infra/scripts/content-types.mjs';

const root = new URL('../dist/', import.meta.url).pathname;
// What S3 infers from the extension; the rest comes from the upload overrides.
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.xml': 'application/xml', '.pdf': 'application/pdf' };
const typeOf = (file) => uploadTypeOf(file.slice(root.length)) ?? types[extname(file)] ?? 'application/octet-stream';
const exists = async (p) => (await stat(p).catch(() => null))?.isFile();

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const routed = viewerRequest(event(decodeURIComponent(url.pathname), req.headers, Object.fromEntries(url.searchParams)));
  if (routed.statusCode) {
    res.writeHead(routed.statusCode, Object.fromEntries(Object.entries(routed.headers).map(([k, v]) => [k, v.value])));
    return res.end();
  }
  const file = join(root, routed.uri);
  const found = file.startsWith(root) && (await exists(file));
  const response = { statusCode: found ? 200 : 404, headers: { 'content-type': { value: found ? typeOf(file) : types['.html'] } } };
  const headers = viewerResponse({ request: routed, response }).headers ?? response.headers;
  res.writeHead(response.statusCode, Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, v.value])));
  res.end(found ? await readFile(file) : await readFile(join(root, '404.html')).catch(() => 'not found'));
}).listen(Number(process.env.PORT ?? 4322));
