#!/usr/bin/env node
/**
 * Turns a Holodeck kill-test run (api/build/holodeck-kill/<date-time>/, written by HolodeckKillTest) into the recorded
 * replays /holodeck opens on, so what plays there is what the model really built and said, never typed in by hand.
 *
 *   node scripts/holodeck-replay.mjs api/build/holodeck-kill/20261214-095544 [--out <file>] [--images <dir>]
 *
 * For each prompt: the scene after the build, the self-check's score and findings, and, only when that score was
 * under the pass score, the fix and the second look. The kill test forced a fix on every prompt to measure it; the
 * product fixes only scores under the pass score, so a replay shows what the product would have done. The run's
 * pictures are copied next to the replays: the page shows them as posters before three.js loads, and docs/holodeck.md
 * shows them as the kill-test evidence. Scenes are checked against scene.schema.json before anything is written.
 */
import Ajv2020 from 'ajv/dist/2020.js';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { holodeckReplays } from '../content/schema/checks.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_OUT = 'content/holodeck/replays.json';
export const DEFAULT_IMAGES = 'web/public/holodeck/kill';

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const MAX_FINDINGS = 3;

/** One finding list, as the page shows it: at most three, each as the model wrote it. */
const findings = (list) => (Array.isArray(list) ? list.filter((f) => typeof f === 'string').slice(0, MAX_FINDINGS) : []);

/** The run's measured totals, as the kill test computed them (the control room shows them while live mode is off). */
const SUMMARY = ['prompts', 'firstTryPasses', 'neededFix', 'meanUplift', 'meanUpliftVsControl', 'mustMissesBefore', 'mustMissesFinal',
  'toolCalls', 'blockedCalls', 'modelCalls', 'costUsd', 'costPerPromptUsd', 'medianLatencyMs'];
const summary = (report) => Object.fromEntries(SUMMARY.map((k) => {
  if (report[k] === undefined) throw new Error(`the report has no ${k}`);
  return [k, report[k]];
}));

export function replays(runDir, report) {
  if (!Array.isArray(report.rows) || report.rows.length === 0) throw new Error('the report has no rows');
  if (report.errors) throw new Error(`the run had ${report.errors} failed stage(s): publish only a complete run`);
  const pass = report.passScore ?? 7;
  const out = [];
  for (const row of report.rows) {
    const scene = (name) => {
      const p = resolve(runDir, `${row.id}-${name}.json`);
      if (!existsSync(p)) throw new Error(`${row.id}: ${basename(p)} is missing from the run folder`);
      return read(p);
    };
    if (!Number.isInteger(row.scoreBefore)) throw new Error(`${row.id}: no first score`);
    const fixed = row.scoreBefore < pass;
    if (fixed && !Number.isInteger(row.scoreAfter)) throw new Error(`${row.id}: needed a fix but has no second score`);
    out.push({
      id: row.id,
      prompt: row.prompt,
      narration: (row.narration ?? []).slice(0, 3),
      before: scene('before'),
      check: { score: row.scoreBefore, missing: findings(row.missingBefore), wrong: findings(row.wrongBefore) },
      fix: fixed ? {
        narration: (row.fixNarration ?? []).slice(0, 3),
        after: scene('after'),
        check: { score: row.scoreAfter, missing: findings(row.missingAfter), wrong: findings(row.wrongAfter) },
      } : null,
    });
  }
  return {
    source: { kind: 'kill-test', run: basename(runDir), runDate: report.runDate, model: report.model, effort: report.effort, passScore: pass },
    summary: summary(report),
    replays: out,
  };
}

function main(argv) {
  const args = [...argv];
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    if (i < 0) return fallback;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const out = resolve(root, opt('--out', DEFAULT_OUT));
  const images = resolve(root, opt('--images', DEFAULT_IMAGES));
  const runDir = args[0] ? resolve(process.cwd(), args[0]) : null;
  if (!runDir || !existsSync(resolve(runDir, 'report.json'))) {
    console.error('usage: node scripts/holodeck-replay.mjs <kill-run folder with report.json> [--out file] [--images dir]');
    process.exit(2);
  }
  const data = replays(runDir, read(resolve(runDir, 'report.json')));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const valid = ajv.compile(read(resolve(root, 'content/holodeck/scene.schema.json')));
  const errors = holodeckReplays(data, valid, () => true);
  if (errors.length) {
    console.error(errors.map((e) => `✗ ${e}`).join('\n'));
    process.exit(1);
  }
  mkdirSync(images, { recursive: true });
  for (const r of data.replays) {
    for (const stage of r.fix ? ['before', 'after'] : ['before']) {
      copyFileSync(resolve(runDir, `${r.id}-${stage}.jpg`), resolve(images, `${r.id}-${stage}.jpg`));
    }
  }
  writeFileSync(out, JSON.stringify(data, null, 2) + '\n');
  console.log(`✓ ${data.replays.length} replays from ${data.source.run} → ${relative(root, out)}, pictures → ${relative(root, images)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
