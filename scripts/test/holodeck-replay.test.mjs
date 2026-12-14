import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { holodeckReplays } from '../../content/schema/checks.mjs';
import { replays } from '../holodeck-replay.mjs';

/** A SYNTHETIC kill run (not a real one): `low` scored 4 and was fixed to 7, `high` passed with 8 on the first look. */
const scene = (time) => ({ version: 1, objects: [], light: { time }, camera: { preset: 'wide' } });
function run() {
  const dir = mkdtempSync(join(tmpdir(), 'holodeck-replay-'));
  for (const [name, time] of [['low-before', 'night'], ['low-after', 'dusk'], ['high-before', 'day'], ['high-after', 'dawn']]) {
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(scene(time)));
  }
  const row = (id, before, after) => ({
    id, prompt: `synthetic ${id}`, narration: ['one', 'two', 'three', 'four'], fixNarration: ['fix'],
    scoreBefore: before, missingBefore: ['a', 'b', 'c', 'd'], wrongBefore: [], scoreAfter: after, missingAfter: [], wrongAfter: ['x'],
  });
  const totals = {
    prompts: 2, firstTryPasses: 1, neededFix: 1, meanUplift: 3, meanUpliftVsControl: 3, mustMissesBefore: 1, mustMissesFinal: 0,
    toolCalls: 20, blockedCalls: 1, modelCalls: 8, costUsd: 0.003, costPerPromptUsd: 0.0015, medianLatencyMs: { build: 5000 },
  };
  const report = { runDate: '2026-12-14', model: 'claude-haiku-5-5', effort: 'low', passScore: 7, errors: 0, ...totals, notRun: [], rows: [row('low', 4, 7), row('high', 8, 8)] };
  return { dir, report, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('keeps the fix only where the first score was under the pass score, as the product would', () => {
  const { dir, report, done } = run();
  try {
    const data = replays(dir, report);
    assert.deepEqual(data.source, { kind: 'kill-test', run: dir.split('/').pop(), runDate: '2026-12-14', model: 'claude-haiku-5-5', effort: 'low', passScore: 7 });
    const [low, high] = data.replays;
    assert.equal(low.before.light.time, 'night');
    assert.deepEqual(low.fix.check, { score: 7, missing: [], wrong: ['x'] });
    assert.equal(low.fix.after.light.time, 'dusk');
    assert.equal(high.fix, null, 'a passing first look is not fixed, even though the kill test forced one');
    assert.deepEqual(low.narration, ['one', 'two', 'three'], 'at most three narration lines');
    assert.deepEqual(low.check.missing, ['a', 'b', 'c'], 'at most three findings');
    assert.equal(data.summary.costUsd, 0.003);
    assert.deepEqual(data.summary.medianLatencyMs, { build: 5000 });
    assert.equal('notRun' in data.summary, false, 'only the listed totals');
  } finally { done(); }
});

test('refuses a run with failed stages or missing scenes', () => {
  const { dir, report, done } = run();
  try {
    assert.throws(() => replays(dir, { ...report, errors: 1 }), /complete run/);
    const { toolCalls: _dropped, ...partial } = report;
    assert.throws(() => replays(dir, partial), /no toolCalls/);
    rmSync(join(dir, 'low-after.json'));
    assert.throws(() => replays(dir, report), /low-after.json is missing/);
  } finally { done(); }
});

test('the replay check accepts the synthetic run and names every broken rule', () => {
  const { dir, report, done } = run();
  try {
    const data = replays(dir, report);
    const ok = () => true;
    assert.deepEqual(holodeckReplays(data, ok, ok), []);
    const broken = structuredClone(data);
    broken.replays[1].id = 'low';
    broken.replays[0].check.score = 11;
    broken.replays[0].fix = null;
    const errors = holodeckReplays(broken, () => false, (name) => name !== 'low-before.jpg').join('\n');
    assert.match(errors, /low is listed twice/);
    assert.match(errors, /low first score must be an integer 0-10/);
    assert.match(errors, /low before scene fails scene.schema.json/);
    assert.match(errors, /low-before.jpg is missing/);
    const passing = structuredClone(data);
    passing.replays[1].fix = data.replays[0].fix;
    passing.replays[0].fix = null;
    const fixes = holodeckReplays(passing, ok, ok).join('\n');
    assert.match(fixes, /high scored 8 ≥ 7, so the product would not fix it/);
    assert.match(fixes, /low scored 4 < 7 but has no fix/);
  } finally { done(); }
});
