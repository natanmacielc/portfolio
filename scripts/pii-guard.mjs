#!/usr/bin/env node
/**
 * Fails when a phone number or a personal e-mail address appears where it shouldn't: in any file git tracks (or
 * would track), and with `--dist <dir>` in every text file of a build (the Markdown twins, llms*.txt, resume.txt
 * and the JSON feeds, which cv.mjs's check of the printed CV doesn't cover). The repository is public.
 *
 *   node scripts/pii-guard.mjs                 # the working tree, tracked + untracked-but-not-ignored files
 *   node scripts/pii-guard.mjs --dist web/dist # a build
 *
 * The one public address is content/profile/resume.json's `contact.email`: it is read from there, never written here.
 * A line that must keep a match (a regex, a documented format) can say so with the marker `pii-allow`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Brazilian numbers: +55 with a full number, (DD) 9xxxx-xxxx, DD 9xxxx-xxxx, and bare 11/13-digit runs
// (area code + 9 + 8 digits, optionally after the 55 country code), the spelling of wa.me / WhatsApp links. A bare run
// right after "<digit>." is the fraction of a decimal number (a shader constant such as 2.39996…), not a phone.
const PHONES = [
  /\+\s?55[\s().-]*\d{2}[\s().-]*9?\d{4}[\s.-]?\d{4}/,
  /\(\d{2}\)\s?9?\d{4}[-\s.]?\d{4}\b/,
  /\b[1-9]{2}\s9\d{4}[-\s.]\d{4}\b/,
  /(?<!\d\.)\b(?:55)?[1-9]{2}9\d{8}\b/,
];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Documentation and test domains (RFC 2606 and the placeholders the repo uses), and Natan's own domains (the site's
// and his company's, Nimbos Solutions).
const SAFE_DOMAINS = [/(^|\.)example\.(com|org|net|co\.uk)$/i, /^x\.(io|com)$/i, /^(company|empresa)\.com$/i, /^claude\.ai$/i,
  /(^|\.)(natancavalcanti\.dev|nimbos\.solutions)$/i, /^users\.noreply\.github\.com$/i, /^anthropic\.com$/i];
// `name@2x.png`-style asset names look like addresses.
const FILE_TLD = /\.(png|jpe?g|svg|webp|gif|ico|js|mjs|ts|css|json|md|mdx|txt|pdf|woff2?)$/i;
const SKIP = /(^|\/)(package-lock\.json|gradle-wrapper\.jar)$|\.(pdf|png|jpe?g|webp|gif|ico|woff2?|ttf|otf|jar|zip|gz)$/i;
const DIST_TEXT = new Set(['.html', '.txt', '.md', '.json', '.xml', '.webmanifest', '.js', '']);

/** Findings in one text: `{ line, kind, sample }`, with the match redacted so the report doesn't leak it again. */
export function scan(text, allowedEmails = []) {
  const allowed = new Set(allowedEmails.map((e) => e.toLowerCase()));
  const redact = (s) => `${s.slice(0, 2)}${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-2)}`;
  const findings = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (l.includes('pii-allow')) return;
    const phone = PHONES.map((re) => re.exec(l)?.[0]).find(Boolean);
    if (phone) findings.push({ line: i + 1, kind: 'phone', sample: redact(phone) });
    for (const [email] of l.matchAll(EMAIL)) {
      const domain = email.split('@')[1];
      if (allowed.has(email.toLowerCase()) || SAFE_DOMAINS.some((re) => re.test(domain)) || FILE_TLD.test(domain)) continue;
      findings.push({ line: i + 1, kind: 'email', sample: redact(email) });
    }
  });
  return findings;
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);
const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));

function main(argv) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dist = argv.includes('--dist') ? argv[argv.indexOf('--dist') + 1] : null;
  const files = dist
    ? walk(dist).filter((f) => DIST_TEXT.has(extname(f)))
    : execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root })
      .toString().split('\0').filter((f) => f && !SKIP.test(f)).map((f) => join(root, f));
  const contact = JSON.parse(readFileSync(join(root, 'content/profile/resume.json'), 'utf8')).contact?.email;
  let count = 0;
  for (const file of files) {
    // Read directly instead of stat-then-read: a file deleted in the working tree (or a submodule dir) is skipped.
    let buf;
    try { buf = readFileSync(file); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') continue; throw e; }
    if (isBinary(buf)) continue;
    for (const f of scan(buf.toString('utf8'), contact ? [contact] : [])) {
      count++;
      console.error(`${relative(process.cwd(), file)}:${f.line}: ${f.kind} ${f.sample}`);
    }
  }
  if (count) {
    console.error(`\n✗ ${count} possible phone number(s) or personal e-mail(s). Remove them, or mark a deliberate line with pii-allow.`);
    process.exit(1);
  }
  console.log(`✓ no phone numbers or personal e-mails in ${files.length} ${dist ? `files of ${dist}` : 'repository files'}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
