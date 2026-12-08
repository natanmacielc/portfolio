import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { availabilityDate, frontmatterParity, resumeDates, resumeParity, slugParity } from '../../content/schema/checks.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../../content/profile/${p}`, import.meta.url), 'utf8'));
const en = read('resume.json');
const pt = read('resume.pt.json');
const clone = (o) => structuredClone(o);

test('the committed résumés are in parity', () => assert.deepEqual(resumeParity(en, pt), []));

test('an experience added in one language only is reported', () => {
  const p = clone(pt);
  p.experience.pop();
  assert.match(resumeParity(en, p).join('\n'), /experience: 6 items in EN, 5 in PT/);
});

test('reordered experiences and a changed date are reported, translated prose is not', () => {
  const p = clone(pt);
  [p.experience[0], p.experience[1]] = [p.experience[1], p.experience[0]];
  const errors = resumeParity(en, p).join('\n');
  assert.match(errors, /experience\[0\]\.id: .* \(this field must match\)/);
  assert.match(errors, /experience\[0\]\.start/);
  const q = clone(pt);
  q.summary = 'Outro resumo, traduzido';
  q.experience[0].highlights[0] = 'Outro destaque';
  assert.deepEqual(resumeParity(en, q), []);
});

test('a key present in one language only is reported', () => {
  const p = clone(pt);
  p.experience[0].team = 'Pagamentos';
  assert.match(resumeParity(en, p).join('\n'), /experience\[0\]\.team: only in PT/);
});

test('dates: future and inverted ranges fail', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  assert.deepEqual(resumeDates(en, now), []);
  const r = clone(en);
  r.experience[1].end = '2023-01';
  r.experience[0].start = '2027-01';
  const errors = resumeDates(r, now).join('\n');
  assert.match(errors, /ends \(2023-01\) before it starts/);
  assert.match(errors, /start 2027-01 is in the future/);
  assert.deepEqual(availabilityDate({ updated: '2026-12-08' }, now), []);
  assert.match(availabilityDate({ updated: '2026-12-31' }, now)[0], /in the future/);
  assert.match(availabilityDate({ updated: '08/12/2026' }, now)[0], /not a YYYY-MM-DD date/);
});

test('slugs and front matter facts must match across languages', () => {
  assert.deepEqual(slugParity('work', ['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(slugParity('work', ['a', 'b'], ['a', 'c']), ['work/b: missing in pt/', 'work/c: missing in en/']);
  const md = (year, title) => `---\ntitle: ${title}\ncompany: Acme\ncategory: client\nyear: ${year}\norder: 1\n---\nbody`;
  assert.deepEqual(frontmatterParity('work', 'x', md(2025, 'Title'), md(2025, 'Título')), []);
  assert.match(frontmatterParity('work', 'x', md(2025, 'Title'), md(2024, 'Título'))[0], /"year" is "2025" in EN but "2024" in PT/);
  assert.match(frontmatterParity('blog', 'y', 'no front matter', '---\ndate: 2026-01-01\n---')[0], /missing front matter in en/);
});
