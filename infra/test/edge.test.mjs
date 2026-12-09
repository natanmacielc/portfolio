import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiViewerRequest, viewerRequest, viewerResponse, event } from '../edge/index.mjs';

const uri = (path, headers) => viewerRequest(event(path, headers)).uri;
const BROWSER = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0' };

test('pages map to their index.html; files pass through untouched', () => {
  assert.equal(uri('/', BROWSER), '/index.html');
  assert.equal(uri('/pt', BROWSER), '/pt/index.html');
  assert.equal(uri('/blog/idempotency-in-settlement', BROWSER), '/blog/idempotency-in-settlement/index.html');
  for (const f of ['/llms.txt', '/_astro/a.js', '/.well-known/api-catalog', '/about.md', '/og/index.png']) assert.equal(uri(f, BROWSER), f);
});

test('Accept: text/markdown serves the Markdown twin', () => {
  const md = { accept: 'text/markdown' };
  assert.equal(uri('/', md), '/index.md');
  assert.equal(uri('/pt', md), '/pt/index.md');
  assert.equal(uri('/about', md), '/about.md');
  assert.equal(uri('/pt/agents', md), '/AGENTS.md');
});

test('terminals get the resume, unless they ask for HTML', () => {
  assert.equal(uri('/', { 'user-agent': 'curl/8.7.1', accept: '*/*' }), '/resume.ansi.txt');
  assert.equal(uri('/resume', { 'user-agent': 'xh/0.22.0' }), '/resume.ansi.txt');
  assert.equal(uri('/pt', { 'user-agent': 'curl/8.7.1' }), '/resume.ansi.txt');
  // Other pages: the Markdown twin, so a path that doesn't exist is a 404 for terminals too.
  assert.equal(uri('/about', { 'user-agent': 'xh/0.22.0' }), '/about.md');
  assert.equal(uri('/nao-existe', { 'user-agent': 'curl/8.7.1' }), '/nao-existe.md');
  assert.equal(uri('/pt/about', { 'user-agent': 'Wget/1.21.4' }), '/pt/about.md');
  assert.equal(uri('/', { 'user-agent': 'Wget/1.21.4' }), '/resume.txt');
  assert.equal(uri('/', { 'user-agent': 'curl/8.7.1', accept: 'text/html' }), '/index.html');
  assert.equal(uri('/llms.txt', { 'user-agent': 'curl/8.7.1' }), '/llms.txt');
});

test('a trailing slash redirects to the clean URL, keeping the query', () => {
  const res = viewerRequest(event('/about/', {}, { interest: 'mcp' }));
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location.value, '/about?interest=mcp');
});

test('a trailing slash never redirects off-site', () => {
  for (const path of ['//2130706433/', '///evil/', '/\\2130706433/', '/\\/evil/', '//localhost/']) {
    const location = viewerRequest(event(path, {})).headers.location.value;
    assert.match(location, /^\/[^/\\]/, `${path} -> ${location}`);
  }
  assert.equal(viewerRequest(event('//about//', {})).headers.location.value, '/about');
});

test('responses carry the security headers the managed policy lacks', () => {
  const h = viewerResponse({ request: { uri: '/about/index.html', headers: {} }, response: { statusCode: 200, headers: {} } }).headers;
  assert.match(h['content-security-policy'].value, /frame-ancestors 'none'/);
  assert.match(h['permissions-policy'].value, /camera=\(\)/);
  assert.equal(h['cross-origin-opener-policy'].value, 'same-origin');
});

test('responses get Vary and Link on pages, CORS on /.well-known', () => {
  const headers = (path) => viewerResponse({ request: { uri: path, headers: {} }, response: { statusCode: 200, headers: {} } }).headers;
  assert.equal(headers('/about/index.html').vary.value, 'Accept, User-Agent');
  assert.match(headers('/about/index.html').link.value, /rel="mcp"/);
  assert.equal(headers('/about.md').vary.value, 'Accept, User-Agent');
  assert.equal(headers('/.well-known/mcp/server.json')['access-control-allow-origin'].value, '*');
  assert.equal(headers('/_astro/a.js').vary, undefined);
});

test('Markdown twins point search engines at their HTML page, and agent files allow any origin', () => {
  const headers = (path) => viewerResponse({ request: { uri: path, headers: { host: { value: 'natancavalcanti.dev' } } },
    response: { statusCode: 200, headers: {} } }).headers;
  assert.equal(headers('/about.md').link.value, '<https://natancavalcanti.dev/about>; rel="canonical"');
  assert.equal(headers('/index.md').link.value, '<https://natancavalcanti.dev/>; rel="canonical"');
  assert.equal(headers('/pt/index.md').link.value, '<https://natancavalcanti.dev/pt>; rel="canonical"');
  assert.equal(headers('/AGENTS.md').link, undefined);
  for (const f of ['/llms.txt', '/llms-full.txt', '/AGENTS.md', '/ai-index.json', '/docs.json', '/pt/about.md']) {
    assert.equal(headers(f)['access-control-allow-origin'].value, '*', f);
  }
  assert.equal(headers('/about/index.html')['access-control-allow-origin'], undefined);
});

test('API requests carry the viewer IP as CloudFront saw it, never the client\'s claim', () => {
  const req = apiViewerRequest(event('/api/hire', { 'x-viewer-address': '6.6.6.6' }, {}, '198.51.100.9'));
  assert.equal(req.headers['x-viewer-address'].value, '198.51.100.9');
});
