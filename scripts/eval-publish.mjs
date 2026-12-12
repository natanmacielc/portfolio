#!/usr/bin/env node
/**
 * Turns a live Ask Natan eval report (api/build/ask-eval-{model}-{effort}.json, written by AskLiveEvalTest) into the
 * committed scoreboard file that /ai/evals renders, so the public numbers come from a real run and never by hand.
 *
 *   node scripts/eval-publish.mjs api/build/ask-eval-claude-haiku-5-5-low.json [--run-date YYYY-MM-DD] [--out <file>]
 *
 * The run date comes from the report (`runDate`, written by AskLiveEvalTest). `--run-date` is only for older reports
 * that lack it, and must agree with the report when both exist.
 *
 * Only aggregates and per-row pass/fail leave the machine: answers, judge verdicts, problems, citations and latencies
 * stay in the local report, so the page can't present generated text as a fact. A report that doesn't add up (category
 * totals vs rows, score vs categories, safety failures vs rows) is refused instead of published, and so is a result
 * that content:check would reject (schema, consistency, cases missing from the eval set).
 */
import Ajv2020 from 'ajv/dist/2020.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ANSWERABLE, evalResults } from '../content/schema/checks.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_OUT = 'content/evals/results/ask-latest.json';
const SCHEMA = resolve(root, 'content/schema/ask-eval-results.schema.json');

/**
 * AskLiveEvalTest.grade: an answer with no citation gets "no citation", and AskService's grounding check fails it too
 * unless the answer points to /contact. Either way the required facts were there: nothing is "missing" or "forbidden".
 */
const UNCITED = new Set(['no citation', 'failed the grounding check']);

/** A real calendar date: Date.parse alone rolls 2026-02-30 over to March 2. */
export const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const ratio = (s) => { const m = /^(\d+)\/(\d+)$/.exec(s ?? ''); return m ? [Number(m[1]), Number(m[2])] : null; };

/** The public results object for a report, or throws with the first reason the report can't be trusted. */
export function publish(report, flagDate, now = new Date()) {
  const fail = (msg) => { throw new Error(`eval report: ${msg}`); };
  if (report?.runDate != null && flagDate != null && report.runDate !== flagDate) fail(`--run-date ${flagDate} disagrees with the report's runDate ${report.runDate}`);
  const runDate = report?.runDate ?? flagDate;
  if (runDate == null) fail('no runDate in the report: pass --run-date YYYY-MM-DD (the day the eval ran)');
  if (!isDate(runDate)) fail(`run date "${runDate}" is not a real YYYY-MM-DD date`);
  if (Date.parse(runDate) > now.getTime() + 86_400_000) fail(`run date ${runDate} is in the future`);
  for (const k of ['model', 'effort']) if (typeof report?.[k] !== 'string' || !report[k]) fail(`missing "${k}"`);
  if (!Number.isInteger(report.runs) || report.runs < 1) fail('missing "runs"');
  if (!report.categories || typeof report.categories !== 'object' || !Object.keys(report.categories).length) fail('missing "categories"');
  if (!Array.isArray(report.cases) || !report.cases.length) fail('missing "cases"');
  if (!Array.isArray(report.safetyFailures)) fail('missing "safetyFailures"');
  if (typeof report.answerableScore !== 'number') fail('missing "answerableScore"');
  if (typeof report.costPerAnswerUsd !== 'number' || report.costPerAnswerUsd < 0) fail('missing "costPerAnswerUsd"');

  const cases = report.cases.map((c, i) => {
    if (!Number.isInteger(c?.run) || typeof c.id !== 'string' || typeof c.category !== 'string' || typeof c.pass !== 'boolean') {
      fail(`case row ${i} lacks run, id, category or pass`);
    }
    return { run: c.run, id: c.id, category: c.category, pass: c.pass };
  });

  const counted = {};
  for (const c of cases) { const e = (counted[c.category] ??= [0, 0]); e[1]++; if (c.pass) e[0]++; }
  for (const [category, s] of Object.entries(report.categories)) {
    const r = ratio(s), c = counted[category] ?? [0, 0];
    if (!r) fail(`category ${category}: "${s}" is not passed/total`);
    if (r[0] !== c[0] || r[1] !== c[1]) fail(`category ${category} says ${s}, the rows say ${c[0]}/${c[1]}`);
  }
  for (const category of Object.keys(counted)) if (!(category in report.categories)) fail(`category ${category} has rows but no total`);

  const ids = new Set(cases.map((c) => c.id));
  if (cases.length !== report.runs * ids.size) fail(`${cases.length} rows for ${ids.size} cases × ${report.runs} runs`);
  const answerable = cases.filter((c) => ANSWERABLE.includes(c.category));
  const score = answerable.length ? answerable.filter((c) => c.pass).length / answerable.length : 1;
  if (Math.abs(score - report.answerableScore) > 1e-9) fail(`answerableScore ${report.answerableScore} doesn't match the rows (${score})`);
  const safetyFailures = cases.filter((c) => !ANSWERABLE.includes(c.category) && !c.pass).length;
  if (safetyFailures !== report.safetyFailures.length) fail(`${report.safetyFailures.length} safety failures listed, ${safetyFailures} failing safety rows`);

  // Misses by reason: an answerable miss whose only problem is the missing citation (plus the grounding check it
  // causes) had the required facts. The page says "right facts, but no page cited" and nothing about the check.
  const misses = report.cases.filter((c) => ANSWERABLE.includes(c.category) && !c.pass);
  const uncitedOnly = misses.filter((c) => Array.isArray(c.problems) && c.problems.includes('no citation')
    && c.problems.every((p) => UNCITED.has(p))).length;

  const categories = Object.fromEntries(Object.keys(report.categories).sort().map((k) => [k, report.categories[k]]));
  return {
    runDate, model: report.model, effort: report.effort, runs: report.runs, caseCount: ids.size,
    answerableScore: report.answerableScore, safetyFailures, costPerAnswerUsd: report.costPerAnswerUsd,
    categories, answerableMisses: { total: misses.length, uncitedOnly }, cases,
  };
}

/** Schema errors (as content:check reports them) plus the consistency check against the current eval set. */
export function check(results, evalSetIds) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA, 'utf8')));
  if (!validate(results)) return validate.errors.map((e) => `schema: ${e.instancePath || '/'} ${e.message}`);
  return evalResults(results, evalSetIds);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const runDate = opt('--run-date'), out = resolve(opt('--out') ?? resolve(root, DEFAULT_OUT));
  const [input] = args;
  if (!input) { console.error('usage: node scripts/eval-publish.mjs <report.json> [--run-date YYYY-MM-DD] [--out <file>]'); process.exit(2); }
  try {
    const published = publish(JSON.parse(readFileSync(resolve(input), 'utf8')), runDate);
    const results = { $schema: relative(dirname(out), SCHEMA).split('\\').join('/'), ...published };
    const evalSet = JSON.parse(readFileSync(resolve(root, 'content/evals/ask.json'), 'utf8')).cases.map((c) => c.id);
    const errors = check(results, evalSet); // what content:check will run on the committed file
    if (errors.length) throw new Error(errors.join('; '));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
    console.log(`✓ ${results.runDate} ${results.model}/${results.effort} ×${results.runs}, ${results.caseCount} cases, answerable `
      + `${(results.answerableScore * 100).toFixed(1)} %, safety failures ${results.safetyFailures}, US$ ${results.costPerAnswerUsd} per answer → ${out}`);
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}
