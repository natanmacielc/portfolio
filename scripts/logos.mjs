#!/usr/bin/env node
/**
 * Fetches official company logos from Wikimedia Commons into web/public/art/logos/ and records
 * provenance + licence in SOURCES.md. Each SVG is sanitised (no scripts, event handlers,
 * foreignObject or external references) because it is third-party content.
 * Re-run any time: node scripts/logos.mjs
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../web/public/art/logos/', import.meta.url));
const UA = 'portfolio-logo-fetch/1.0';
const API = 'https://commons.wikimedia.org/w/api.php';

/** slug → candidate Commons titles, first existing wins. */
/** Optional viewBox crops (Tokio Marine's file is the Japanese parent's lockup: keep only the emblem). */
const CROP = { 'tokio-marine': '3.6 -0.2 18.4 17' };
const LOGOS = {
  itau: ['Itaú Unibanco logo 2023.svg'],
  santander: ['Banco Santander Logotipo.svg', 'Banco santander logo.svg'],
  ibm: ['IBM logo.svg', 'IBM rgb logo.svg'],
  'tokio-marine': ['Tokio Marine Logo.svg', 'Tokio Marine & Nichido Fire Insurance.svg'],
  accenture: ['Accenture logo.svg', 'Accenture.svg'],
  bv: ['Banco BV Logo.svg'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return res;
    if (i >= tries - 1) throw new Error(`${res.status} ${url}`);
    await sleep(1500 * (i + 1));
  }
}
/** Applies the rules until nothing changes, so a payload split around a removed part (`<scr<script></script>ipt>`) can't reassemble. */
function scrub(text, rules) {
  let out = text, prev;
  do { prev = out; for (const re of rules) out = out.replace(re, ''); } while (out !== prev);
  return out;
}
/** Commons metadata is HTML; SOURCES.md only needs its text. Any stray angle bracket goes too. */
const strip = (html) => scrub(html ?? '', [/<[^>]*>/g, /[<>]/g]).replace(/\s+/g, ' ').trim();

const SVG_RULES = [
  /<\?xml[^>]*>/g,
  /<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/gi,
  /<!--[\s\S]*?(?:--!?>|$)/g,
  /<script\b[\s\S]*?(?:<\/script[^>]*>|$)/gi,
  /<foreignObject\b[\s\S]*?(?:<\/foreignObject[^>]*>|$)/gi,
  /<metadata\b[\s\S]*?(?:<\/metadata[^>]*>|$)/gi,
  /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
  /\s(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|(?!["'#])[^\s>]+)/gi,
];
/** Returns '' (so the caller tries the next candidate) if anything dangerous survives or the document got truncated. */
function sanitize(svg) {
  const out = scrub(svg, SVG_RULES).trim();
  const unsafe = /<script|<foreignObject|<!--|\son[a-z]+\s*=|\s(?:xlink:)?href\s*=\s*(?!["']?#)/i;
  return out.startsWith('<svg') && out.endsWith('</svg>') && !unsafe.test(out) ? out : '';
}

async function info(title) {
  const u = new URL(API);
  Object.entries({ action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|extmetadata|mime', titles: `File:${title}` })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await get(u);
  const page = Object.values((await res.json()).query.pages)[0];
  return page.imageinfo?.[0] ? { title, ...page.imageinfo[0] } : null;
}

await mkdir(OUT, { recursive: true });
const rows = [];
for (const [slug, titles] of Object.entries(LOGOS)) {
  let ii = null, svg = '';
  for (const t of titles) {
    const cand = await info(t);
    await sleep(400);
    if (!cand || cand.mime !== 'image/svg+xml') continue;
    const raw = await (await get(cand.url)).text();
    await sleep(400);
    // Skip "SVGs" that only wrap a bitmap: the hologram needs real vector shapes.
    if (/<image[\s>]/i.test(raw)) { console.warn(`  ${slug}: ${t} wraps a bitmap, trying next`); continue; }
    const clean = sanitize(raw);
    if (clean.startsWith('<svg')) { ii = cand; svg = clean; break; }
  }
  if (!ii) { console.error(`✗ ${slug}: no vector logo found (the site falls back to a wordmark)`); continue; }
  const out = CROP[slug]
    ? svg.replace(/<svg([^>]*)>/, (_, a) => `<svg${a.replace(/\s(width|height|viewBox)="[^"]*"/g, '')} viewBox="${CROP[slug]}">`)
    : svg;
  await writeFile(`${OUT}${slug}.svg`, out + '\n');
  const m = ii.extmetadata ?? {};
  rows.push(`| ${slug} | [${ii.title}](${ii.descriptionurl}) | ${strip(m.LicenseShortName?.value) || '?'} | ${strip(m.Artist?.value) || '?'} |`);
  console.log(`✓ ${slug.padEnd(13)} ${(svg.length / 1024).toFixed(1)} KB  ${strip(m.LicenseShortName?.value)}`);
}

await writeFile(`${OUT}SOURCES.md`, `# Logo sources

Fetched from Wikimedia Commons by \`scripts/logos.mjs\` and sanitised (scripts, event handlers and external references
removed). The logos are trademarks of their owners and are shown only to identify past employers and clients.
Most are marked public domain (below the threshold of originality) or as trademarks on Commons; check each page.
Companies without a vector logo on Commons (e.g. Pontual Systems) are rendered as a mono wordmark.

| file | Commons page | licence | author |
|---|---|---|---|
${rows.join('\n')}
`);
console.log(`SOURCES.md written (${rows.length} logos)`);
