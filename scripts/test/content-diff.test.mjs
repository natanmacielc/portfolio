import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentDiff, diffJson } from '../content-diff.mjs';

test('entries are matched by id: added, removed, edited fields and order', () => {
  const a = { experience: [{ id: 'itau', role: 'Dev' }, { id: 'ibm', role: 'Dev' }] };
  const b = { experience: [{ id: 'acme', role: 'Lead' }, { id: 'itau', role: 'Senior Dev' }] };
  assert.deepEqual(diffJson(a, b), [
    '+ experience: added `acme`',
    '- experience: removed `ibm`',
    '~ experience `itau`: role',
  ]);
  assert.deepEqual(diffJson({ e: [{ id: 'a' }, { id: 'b' }] }, { e: [{ id: 'b' }, { id: 'a' }] }), ['~ e: order changed']);
});

test('eval result rows are matched by id and run, so a flip in one run shows', () => {
  const rows = (pass1) => ({ cases: [{ run: 1, id: 'kafka', pass: pass1 }, { run: 2, id: 'kafka', pass: true }] });
  assert.deepEqual(diffJson(rows(true), rows(false)), ['~ cases `kafka#1`: pass']);
});

test('scalars, string lists and long text', () => {
  assert.deepEqual(diffJson({ status: 'open' }, { status: 'busy' }), ['~ status: open → busy']);
  assert.deepEqual(diffJson({ skills: { cloud: ['AWS'] } }, { skills: { cloud: ['AWS', 'GCP'] } }), ['+ skills.cloud: `GCP`']);
  assert.deepEqual(diffJson({ summary: 'x'.repeat(80) }, { summary: 'y'.repeat(80) }), ['~ summary: text edited']);
  assert.deepEqual(diffJson({ a: 1 }, { a: 1 }), []);
});

test('the Markdown summary lists files by change type', () => {
  const snap = (files) => ({ files: Object.keys(files), read: (p) => files[p] });
  const base = snap({ 'content/profile/availability.json': '{"status":"open"}', 'content/work/en/old.md': 'x' });
  const head = snap({ 'content/profile/availability.json': '{"status":"busy"}', 'content/work/en/new.md': 'y' });
  const md = contentDiff(base, head, 'main → HEAD');
  assert.match(md, /\*\*edited\*\* `profile\/availability.json`\n  - ~ status: open → busy/);
  assert.match(md, /\*\*added\*\* `work\/en\/new.md`/);
  assert.match(md, /\*\*removed\*\* `work\/en\/old.md`/);
  assert.match(contentDiff(base, base, 'same'), /No changes under `content\/`/);
});
