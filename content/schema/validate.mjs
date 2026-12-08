// Validates content/profile against content/schema (run in CI: `node content/schema/validate.mjs`).
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync } from 'node:fs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(read('./resume.schema.json'));
let failed = false;
for (const file of ['../profile/resume.json', '../profile/resume.pt.json']) {
  if (!validate(read(file))) { failed = true; console.error(file, validate.errors); } else console.log('✓', file);
}
// Every localized node in the shared profile files must carry both languages.
const bilingual = (node, path) => {
  if (Array.isArray(node)) return node.forEach((n, i) => bilingual(n, `${path}[${i}]`));
  if (node && typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.includes('en') !== keys.includes('pt')) { failed = true; console.error(`${path}: has only one of en/pt`); }
    keys.forEach((k) => bilingual(node[k], `${path}.${k}`));
  }
};
for (const f of ['availability', 'services', 'faq', 'skills', 'ai-work']) { bilingual(read(`../profile/${f}.json`), f); console.log('✓', `${f}.json bilingual`); }
// A confirmed AI-at-work entry must be filled in, in both languages.
for (const e of read('../profile/ai-work.json').entries.filter((e) => e.confirmed)) {
  for (const k of ['title', 'summary', 'role']) if (!e[k].en || !e[k].pt) { failed = true; console.error(`ai-work ${e.id}: confirmed but ${k} is empty`); }
}
process.exit(failed ? 1 : 0);
