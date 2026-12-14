// Validates content/ (run in CI and by `npm run content:check`): the résumé JSON Schema, EN/PT parity of every
// profile file, case study and post, and dates. The checks themselves live in checks.mjs (tested in scripts/test).
import Ajv2020 from 'ajv/dist/2020.js';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { availabilityDate, evalResults, frontmatterParity, holodeckCatalogue, holodeckEvals, holodeckReplays, holodeckShareKey, resumeDates, resumeParity, slugParity } from './checks.mjs';

const url = (p) => new URL(p, import.meta.url);
const read = (p) => JSON.parse(readFileSync(url(p), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(read('./resume.schema.json'));
let failed = false;
const report = (label, errors) => {
  if (errors.length) { failed = true; errors.forEach((e) => console.error(`✗ ${e}`)); } else console.log('✓', label);
};

const resumes = { en: read('../profile/resume.json'), pt: read('../profile/resume.pt.json') };
for (const [lang, resume] of Object.entries(resumes)) {
  if (!validate(resume)) { failed = true; console.error(`resume ${lang}`, validate.errors); } else console.log('✓', `resume ${lang} schema`);
  report(`resume ${lang} dates`, resumeDates(resume));
}
report('resume EN/PT parity', resumeParity(resumes.en, resumes.pt));

// Every localized node in the shared profile files must carry both languages.
const bilingual = (node, path, errors = []) => {
  if (Array.isArray(node)) node.forEach((n, i) => bilingual(n, `${path}[${i}]`, errors));
  else if (node && typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.includes('en') !== keys.includes('pt')) errors.push(`${path}: has only one of en/pt`);
    keys.forEach((k) => bilingual(node[k], `${path}.${k}`, errors));
  }
  return errors;
};
for (const f of ['availability', 'services', 'faq', 'skills', 'ai-work']) report(`${f}.json bilingual`, bilingual(read(`../profile/${f}.json`), f));
report('availability.updated', availabilityDate(read('../profile/availability.json')));

// A confirmed AI-at-work entry must be filled in, in both languages.
report('ai-work confirmed entries', read('../profile/ai-work.json').entries.filter((e) => e.confirmed)
  .flatMap((e) => ['title', 'summary', 'role'].filter((k) => !e[k].en || !e[k].pt).map((k) => `ai-work ${e.id}: confirmed but ${k} is empty`)));

// Case studies and posts: same slugs in en/ and pt/, and the same facts in their front matter.
for (const [kind, ext] of [['work', '.md'], ['blog', '.mdx']]) {
  const slugs = (lang) => readdirSync(url(`../${kind}/${lang}/`)).filter((f) => f.endsWith(ext)).map((f) => f.slice(0, -ext.length));
  const en = slugs('en'), pt = slugs('pt');
  report(`${kind} EN/PT slugs`, slugParity(kind, en, pt));
  const text = (lang, slug) => readFileSync(url(`../${kind}/${lang}/${slug}${ext}`), 'utf8');
  report(`${kind} EN/PT front matter`, en.filter((s) => pt.includes(s)).flatMap((s) => frontmatterParity(kind, s, text('en', s), text('pt', s))));
}
// Holodeck: the scene schema must compile (SceneOps and the renderer both use it) and match the asset catalogue.
const sceneSchema = read('../holodeck/scene.schema.json');
try { ajv.compile(sceneSchema); console.log('✓ holodeck scene schema compiles'); } catch (e) { failed = true; console.error(`✗ holodeck scene schema: ${e.message}`); }
report('holodeck catalogue matches the scene schema', holodeckCatalogue(sceneSchema, read('../holodeck/assets.json')));
report('holodeck eval set', holodeckEvals(read('../evals/holodeck.json'), read('../holodeck/assets.json')));
if (existsSync(url('../holodeck/replays.json'))) {
  const validScene = ajv.compile(sceneSchema);
  const imageExists = (name) => existsSync(url(`../../web/public/holodeck/kill/${name}`));
  report('holodeck replays', holodeckReplays(read('../holodeck/replays.json'), validScene, imageExists));
}
const shareKey = '../../web/public/holodeck/share-key.json';
report('holodeck share key', holodeckShareKey(read('../../infra/cdk.json').context?.holodeckEnabled === true,
  existsSync(url(shareKey)) ? read(shareKey) : null));
// Published live-eval results (optional until the first run is published): schema, then the numbers add up.
if (existsSync(url('../evals/results/ask-latest.json'))) {
  const results = read('../evals/results/ask-latest.json');
  const validateResults = ajv.compile(read('./ask-eval-results.schema.json'));
  if (!validateResults(results)) { failed = true; console.error('eval results schema', validateResults.errors); }
  else {
    console.log('✓ eval results schema');
    report('eval results consistent', evalResults(results, read('../evals/ask.json').cases.map((c) => c.id)));
  }
}
process.exit(failed ? 1 : 0);
