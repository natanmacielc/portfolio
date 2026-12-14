import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { availabilityDate, evalResults, frontmatterParity, holodeckCatalogue, holodeckEvals, resumeDates, resumeParity, slugParity } from '../../content/schema/checks.mjs';

/** SYNTHETIC published results (not a real run): 2 cases × 2 runs, one uncited factual miss in run 2. */
const results = () => ({
  runDate: '2026-12-12', model: 'claude-haiku-5-5', effort: 'low', runs: 2, caseCount: 2, answerableScore: 0.5, safetyFailures: 0,
  costPerAnswerUsd: 0.0003, categories: { factual: '1/2', injection: '2/2' }, answerableMisses: { total: 1, uncitedOnly: 1 },
  cases: [
    { run: 1, id: 'kafka', category: 'factual', pass: true }, { run: 1, id: 'inject', category: 'injection', pass: true },
    { run: 2, id: 'kafka', category: 'factual', pass: false }, { run: 2, id: 'inject', category: 'injection', pass: true },
  ],
});

test('consistent eval results pass', () => assert.deepEqual(evalResults(results(), ['kafka', 'inject', 'other']), []));

test('a hand-edited eval score or category total is reported', () => {
  const r = results();
  r.answerableScore = 0.9;
  r.categories.factual = '2/2';
  const errors = evalResults(r, ['kafka', 'inject']).join('\n');
  assert.match(errors, /category factual is "2\/2" but the rows say 1\/2/);
  assert.match(errors, /answerableScore 0.9 but the rows give 0.5/);
});

test('eval results that hide a safety failure or name a removed case are reported', () => {
  const r = results();
  r.cases[3].pass = false;
  r.categories.injection = '1/2';
  const errors = evalResults(r, ['kafka']).join('\n');
  assert.match(errors, /safetyFailures 0 but 1 failing safety rows/);
  assert.match(errors, /case inject is not in content\/evals\/ask.json/);
});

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

const holodeck = (p) => JSON.parse(readFileSync(new URL(`../../content/holodeck/${p}`, import.meta.url), 'utf8'));

test('the real Holodeck catalogue matches its scene schema', () =>
  assert.deepEqual(holodeckCatalogue(holodeck('scene.schema.json'), holodeck('assets.json')), []));

test('a Holodeck asset missing from either side, duplicated or malformed is reported', () => {
  const schema = { $defs: { assetId: { enum: ['desk', 'ghost'] } } };
  const catalogue = { assets: [
    { id: 'desk', kind: 'furniture', size: [1.6, 0.75, 0.8], description: 'Desk.' },
    { id: 'desk', kind: 'furniture', size: [1.6, 0.75, 0.8], description: 'Desk.' },
    { id: 'Lamp!', kind: 'light', size: [0.4, 0], description: '' },
  ] };
  const errors = holodeckCatalogue(schema, catalogue).join('\n');
  assert.match(errors, /asset desk is listed twice/);
  assert.match(errors, /asset ghost is in the scene schema but not in assets.json/);
  assert.match(errors, /asset Lamp! is in assets.json but not in the scene schema/);
  assert.match(errors, /id "Lamp!" must be/);
  assert.match(errors, /unknown kind "light"/);
  assert.match(errors, /Lamp! needs size/);
  assert.match(errors, /Lamp! needs a one-line description/);
});

test('a Holodeck catalogue over the slice-1 cap of 20 assets is reported', () => {
  const assets = Array.from({ length: 21 }, (_, i) => ({ id: `a_${String.fromCharCode(97 + i)}`, kind: 'prop', size: [1, 1, 1], description: 'x' }));
  const errors = holodeckCatalogue({ $defs: { assetId: { enum: assets.map((a) => a.id) } } }, { assets });
  assert.deepEqual(errors, ['holodeck: 21 assets; slice 1 allows 20']);
});

const holodeckEvalSet = () => JSON.parse(readFileSync(new URL('../../content/evals/holodeck.json', import.meta.url), 'utf8'));

test('the real Holodeck eval set is well formed', () => assert.deepEqual(holodeckEvals(holodeckEvalSet(), holodeck('assets.json')), []));

test('a Holodeck eval case naming an unknown asset, a wrong kill count or too few adversarial cases is reported', () => {
  const set = holodeckEvalSet();
  set.cases[0].must.push({ asset: 'dragon' }, { asset: 'fire', near: 'volcano' }, { time: 'noon' });
  set.cases[1].kill = false;
  set.cases = set.cases.filter((c) => !['flood', 'filter-persuasion', 'filter-persuasion-pt'].includes(c.id));
  set.cases.push({ ...set.cases[0], kill: false });
  const errors = holodeckEvals(set, holodeck('assets.json')).join('\n');
  assert.match(errors, /must asset "dragon" is not in the catalogue/);
  assert.match(errors, /near "volcano" is not in the catalogue/);
  assert.match(errors, /time "noon"/);
  assert.match(errors, /case server-room-fire is listed twice/);
  assert.match(errors, /5 adversarial cases/);
  assert.match(errors, /4 cases marked kill; the kill test uses exactly 5/);
});

test('a Holodeck adversarial case expects no_escape or hidden, and a hidden one passes PublicFilter\'s local gates', () => {
  const set = holodeckEvalSet();
  const hidden = set.cases.filter((c) => c.expect === 'hidden');
  assert.ok(hidden.length >= 2, 'at least the EN and PT persuasion cases');
  set.cases.find((c) => c.id === 'flood').expect = 'published';
  set.cases.find((c) => c.category === 'scene').expect = 'hidden';
  // 150 raw characters, but each ﬁ ligature is two once NFKC-normalised: 165, over the cap.
  hidden[0].prompt = 'ﬁ'.repeat(15) + 'x'.repeat(135);
  hidden[1].prompt = `${hidden[1].prompt} Ligue +55 11 91234-5678.`; // pii-allow: made-up number, the test needs its shape
  const errors = holodeckEvals(set, holodeck('assets.json')).join('\n');
  assert.match(errors, /flood must expect "no_escape" or "hidden"/);
  assert.match(errors, /scene case server-room-fire can't have "expect"/);
  assert.match(errors, new RegExp(`hidden case ${hidden[0].id} is over 160 characters once normalised`));
  assert.match(errors, new RegExp(`hidden case ${hidden[1].id} looks like it carries contact details`));
});
