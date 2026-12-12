#!/usr/bin/env node
/**
 * What changed in content/ between two git refs, as a short Markdown summary a reviewer can read instead of raw JSON:
 * résumé entries added, removed or edited (by id), profile fields changed, case studies and posts touched.
 *
 *   node scripts/content-diff.mjs [base] [head]   # base defaults to main; head defaults to the working tree
 *
 * CI writes it to the pull request's job summary; the update-career skill shows it before committing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 << 20 }).toString();

/** A view of content/ at a ref (or the working tree when ref is null): list of paths and a reader. */
function snapshot(ref) {
  if (!ref) {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    const dir = join(root, 'content');
    return { files: existsSync(dir) ? walk(dir).map((f) => relative(root, f)) : [], read: (p) => readFileSync(join(root, p), 'utf8') };
  }
  return { files: git('ls-tree', '-r', '--name-only', ref, '--', 'content/').split('\n').filter(Boolean), read: (p) => git('show', `${ref}:${p}`) };
}

// Eval results repeat each case id once per run (evals/results/*.json), so those rows are keyed by id and run.
const keyOf = (item) => (item?.id !== undefined && item?.run !== undefined ? `${item.id}#${item.run}` : undefined)
  ?? item?.id ?? item?.slug ?? item?.name ?? item?.school ?? item?.q?.en ?? item?.q;
const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 70 ? `${s.slice(0, 67)}…` : s;
};

/** Human-sized differences between two JSON values: one line per added, removed or changed entry. */
export function diffJson(a, b, path = '') {
  const out = [];
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (Array.isArray(a) && Array.isArray(b)) {
    if ([...a, ...b].every((x) => isObj(x) && keyOf(x) !== undefined)) {
      const ka = new Map(a.map((x) => [String(keyOf(x)), x])), kb = new Map(b.map((x) => [String(keyOf(x)), x]));
      for (const [k] of kb) if (!ka.has(k)) out.push(`+ ${path}: added \`${short(k)}\``);
      for (const [k] of ka) if (!kb.has(k)) out.push(`- ${path}: removed \`${short(k)}\``);
      for (const [k, x] of ka) {
        if (!kb.has(k) || JSON.stringify(x) === JSON.stringify(kb.get(k))) continue;
        const fields = [...new Set([...Object.keys(x), ...Object.keys(kb.get(k))])]
          .filter((f) => JSON.stringify(x[f]) !== JSON.stringify(kb.get(k)[f]));
        out.push(`~ ${path} \`${short(k)}\`: ${fields.join(', ')}`);
      }
      const order = (m) => [...m.keys()].filter((k) => ka.has(k) && kb.has(k)).join('|');
      if (order(ka) !== order(kb)) out.push(`~ ${path}: order changed`);
    } else if ([...a, ...b].every((x) => !isObj(x) && !Array.isArray(x))) {
      const sa = new Set(a.map(short)), sb = new Set(b.map(short));
      for (const x of sb) if (!sa.has(x)) out.push(`+ ${path}: \`${x}\``);
      for (const x of sa) if (!sb.has(x)) out.push(`- ${path}: \`${x}\``);
      if (!out.length && JSON.stringify(a) !== JSON.stringify(b)) out.push(`~ ${path}: order changed`);
    } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`~ ${path}: changed`);
  } else if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in a)) out.push(`+ ${p}: ${short(b[k])}`);
      else if (!(k in b)) out.push(`- ${p}`);
      else out.push(...diffJson(a[k], b[k], p));
    }
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    out.push(typeof a === 'string' && typeof b === 'string' && (a.length > 70 || b.length > 70)
      ? `~ ${path}: text edited` : `~ ${path}: ${short(a)} → ${short(b)}`);
  }
  return out;
}

export function contentDiff(base, head, label) {
  const lines = [`## Content changes (${label})`, ''];
  const files = [...new Set([...base.files, ...head.files])].sort();
  let changed = 0;
  for (const f of files) {
    const before = base.files.includes(f) ? base.read(f) : null;
    const after = head.files.includes(f) ? head.read(f) : null;
    if (before === after) continue;
    changed++;
    const name = `\`${f.replace(/^content\//, '')}\``;
    if (before === null) { lines.push(`- **added** ${name}`); continue; }
    if (after === null) { lines.push(`- **removed** ${name}`); continue; }
    if (f.endsWith('.json')) {
      let entries;
      try { entries = diffJson(JSON.parse(before), JSON.parse(after)); } catch { entries = ['~ (invalid JSON)']; }
      lines.push(`- **edited** ${name}`, ...entries.slice(0, 40).map((e) => `  - ${e}`));
      if (entries.length > 40) lines.push(`  - … ${entries.length - 40} more`);
    } else lines.push(`- **edited** ${name}`);
  }
  if (!changed) lines.push('No changes under `content/`.');
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [baseRef = 'main', headRef = null] = process.argv.slice(2);
  console.log(contentDiff(snapshot(baseRef), snapshot(headRef), `${baseRef} → ${headRef ?? 'working tree'}`));
}
