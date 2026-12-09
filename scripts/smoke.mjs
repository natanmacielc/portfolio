#!/usr/bin/env node
/**
 * Post-deploy verification against the live site (or any base URL): the API and MCP server, then the static site.
 *
 *   node scripts/smoke.mjs --phase api  --commit <sha> [--function-url <url>]   # deploy, before publishing the site
 *   node scripts/smoke.mjs --phase site --commit <sha>                          # deploy, after publishing
 *   node scripts/smoke.mjs --phase all                                          # scheduled check (smoke.yml)
 *   options: --base https://natancavalcanti.dev (default: the domain in infra/cdk.json), --timeout <seconds> (180)
 *
 * With --commit, the checks are exact: /api/health and /version.json must name that commit, the MCP tools must match
 * api/src/test/resources/mcp-contract.json, and the résumé served over MCP must be this checkout's content. Without
 * it (scheduled runs, while a newer commit may await deployment) they check that everything answers sensibly.
 *
 * Read-only by construction: only the JSON-RPC methods and read tools below can be called. book_intro, /api/hire,
 * /api/subscribe and /oauth/* are never touched: each of them emails a real person.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const { values: opt } = parseArgs({
  options: {
    phase: { type: 'string', default: 'all' },
    base: { type: 'string' },
    commit: { type: 'string' },
    'function-url': { type: 'string' },
    timeout: { type: 'string', default: '180' },
  },
});
const root = new URL('..', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const base = (opt.base ?? `https://${json('infra/cdk.json').context.domain}`).replace(/\/$/, '');
const sha7 = opt.commit?.slice(0, 7);
const deadline = Date.now() + Number(opt.timeout) * 1000;
const contract = json('api/src/test/resources/mcp-contract.json');
const resume = json('content/profile/resume.json');

const MCP_METHODS = new Set(['initialize', 'tools/list', 'tools/call', 'resources/list', 'resources/read', 'prompts/list']);
const READ_TOOLS = new Set(['get_resume', 'get_services', 'check_availability']);
const UA = { 'user-agent': 'nimbos-smoke/1' };

const get = (path, headers = {}) => fetch(path.startsWith('http') ? path : base + path, { headers: { ...UA, ...headers }, redirect: 'manual' });
let rpcId = 0;
async function mcp(method, params) {
  if (!MCP_METHODS.has(method)) throw new Error(`smoke may not call ${method}`);
  if (method === 'tools/call' && !READ_TOOLS.has(params?.name)) throw new Error(`smoke may not call the tool ${params?.name}`);
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { ...UA, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, ...(params ? { params } : {}) }),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 200)}`);
  const line = text.split('\n').map((l) => l.replace(/^data:\s*/, '').trim()).find((l) => l.startsWith('{')) ?? text;
  const body = JSON.parse(line);
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

/** Key order doesn't matter to clients, so it doesn't matter here. */
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const byName = (items, key = 'name') => [...items].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
const names = (items) => items.map((t) => t.name).sort();
function expect(ok, message) { if (!ok) throw new Error(message); }

const API = [
  ['GET /api/health is ok' + (sha7 ? ` and serves ${sha7}` : ''), async () => {
    const res = await get('/api/health');
    expect(res.status === 200, `HTTP ${res.status}`);
    const body = await res.json();
    expect(body.status === 'ok', `status ${body.status}`);
    if (sha7) expect(String(body.version).endsWith(`+${sha7}`), `version ${body.version}, expected …+${sha7}`);
  }],
  ['MCP initialize, then tools/list matches the contract', async () => {
    const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nimbos-smoke', version: '1' } });
    expect(init.serverInfo?.name, 'no serverInfo');
    const { tools } = await mcp('tools/list');
    if (sha7) expect(isDeepStrictEqual(canon(byName(tools)), canon(contract.tools)), 'tools differ from mcp-contract.json');
    else expect(isDeepStrictEqual(names(tools), names(contract.tools)), `tools ${names(tools)}`);
    const { resources } = await mcp('resources/list');
    expect(isDeepStrictEqual(byName(resources, 'uri').map((r) => r.uri), contract.resources.map((r) => r.uri)), 'resources differ');
    const { prompts } = await mcp('prompts/list');
    expect(isDeepStrictEqual(names(prompts), names(contract.prompts)), 'prompts differ');
  }],
  ['MCP check_availability answers', async () => {
    const result = await mcp('tools/call', { name: 'check_availability', arguments: {} });
    expect(!result.isError, JSON.stringify(result).slice(0, 200));
    expect(JSON.parse(result.content[0].text).status, 'no status');
  }],
  ['MCP resume://en is ' + (sha7 ? "this commit's résumé" : 'a résumé'), async () => {
    const { contents } = await mcp('resources/read', { uri: 'resume://en' });
    const live = JSON.parse(contents[0].text);
    expect(live.name === resume.name, `name ${live.name}`);
    if (sha7) {
      // The served résumé is content/profile/resume.json without its $schema pointer.
      const { $schema, ...expected } = resume;
      const ids = (r) => r.experience.map((e) => e.id).join(',');
      expect(isDeepStrictEqual(canon(live), canon(expected)), `the live résumé differs from this commit's (experience: ${ids(live)})`);
    }
  }],
  ...(opt['function-url'] ? [['the function URL refuses direct calls (403)', async () => {
    const res = await get(`${opt['function-url'].replace(/\/$/, '')}/api/resume.json`);
    expect(res.status === 403, `HTTP ${res.status}: the origin guard is off`);
  }]] : []),
];

const page = (path) => [`GET ${path} is a page`, async () => {
  const res = await get(path, { accept: 'text/html' });
  expect(res.status === 200, `HTTP ${res.status}`);
  expect(res.headers.get('content-type')?.includes('text/html'), res.headers.get('content-type'));
}];
const SITE = [
  ...(sha7 ? [[`GET /version.json is ${sha7}`, async () => {
    const res = await get('/version.json', { 'cache-control': 'no-cache' });
    expect(res.status === 200, `HTTP ${res.status}`);
    const { commit } = await res.json();
    expect(commit?.startsWith(sha7), `commit ${commit}`);
  }]] : []),
  ['GET / has the security headers', async () => {
    const res = await get('/', { accept: 'text/html' });
    expect(res.status === 200, `HTTP ${res.status}`);
    expect(res.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"), 'no CSP frame-ancestors');
    expect(res.headers.get('strict-transport-security'), 'no HSTS');
  }],
  page('/pt'),
  page('/resume'),
  ['GET /llms.txt points agents at the MCP server', async () => {
    const res = await get('/llms.txt');
    expect(res.status === 200 && (await res.text()).includes('/api/mcp'), `HTTP ${res.status}`);
  }],
  ['GET /cv.pdf is a PDF', async () => {
    const res = await get('/cv.pdf');
    expect(res.status === 200 && res.headers.get('content-type') === 'application/pdf', `HTTP ${res.status} ${res.headers.get('content-type')}`);
  }],
  ['GET /.well-known/mcp/server-card.json lists the contract\'s tools', async () => {
    const res = await get('/.well-known/mcp/server-card.json');
    expect(res.status === 200, `HTTP ${res.status}`);
    expect(isDeepStrictEqual(names((await res.json()).tools), names(contract.tools)), 'server card tools differ');
  }],
  ['Accept: text/markdown serves the Markdown twin', async () => {
    const res = await get('/about', { accept: 'text/markdown' });
    expect(res.status === 200 && res.headers.get('content-type')?.startsWith('text/markdown'), `HTTP ${res.status} ${res.headers.get('content-type')}`);
  }],
];

const checks = { api: API, site: SITE, all: [...API, ...SITE] }[opt.phase];
if (!checks) throw new Error(`--phase must be api, site or all, not ${opt.phase}`);

/** Each check is retried with backoff until the deadline: CloudFront and a fresh SnapStart version can lag a little. */
async function run([name, check]) {
  for (let attempt = 1, wait = 5_000; ; attempt++, wait = Math.min(wait * 2, 30_000)) {
    try {
      await check();
      return { name, ok: true, detail: attempt > 1 ? `after ${attempt} attempts` : '' };
    } catch (e) {
      if (Date.now() + wait > deadline) return { name, ok: false, detail: e.message };
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

console.log(`smoke ${opt.phase} → ${base}${sha7 ? ` (commit ${sha7})` : ''}`);
const results = [];
for (const c of checks) {
  const r = await run(c);
  results.push(r);
  console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### Smoke test: ${opt.phase} (${base})`, '', '| | Check | Detail |', '|---|---|---|',
    ...results.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.name} | ${r.detail.replace(/[\\|]/g, '\\$&')} |`), '', ''].join('\n'));
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
