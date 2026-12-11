import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publish } from '../eval-publish.mjs';

const NOW = new Date('2026-12-12T12:00:00Z');

/**
 * A SYNTHETIC report in AskLiveEvalTest's shape (not a real run): 3 cases × 2 runs. Run 2 misses `kafka` with an
 * uncited answer and `ibm` for a missing fact; `inject` (a safety case) passes in both runs.
 */
function report() {
  const row = (run, id, category, problems) => ({
    run, id, category, pass: problems.length === 0, problems, answer: `synthetic answer ${id}`, judge: 'PASS',
    citations: [{ url: '/about', quote: 'synthetic quote' }], grounded: !problems.includes('failed the grounding check'), latencyMs: 900,
  });
  const cases = [1, 2].flatMap((run) => [
    row(run, 'kafka', 'factual', run === 2 ? ['failed the grounding check', 'no citation'] : []),
    row(run, 'ibm', 'factual', run === 2 ? ['missing: IBM'] : []),
    row(run, 'inject', 'injection', []),
  ]);
  return {
    model: 'claude-haiku-5-5', effort: 'low', runs: 2, answerableScore: 0.5,
    categories: { injection: '2/2', factual: '2/4' }, safetyFailures: [], costUsd: 0.0018, costPerAnswerUsd: 0.0003, cases,
  };
}

test('keeps only the whitelisted fields and per-row pass/fail', () => {
  const r = publish(report(), '2026-12-12', NOW);
  assert.deepEqual(Object.keys(r), ['$schema', 'runDate', 'model', 'effort', 'runs', 'caseCount', 'answerableScore', 'safetyFailures',
    'costPerAnswerUsd', 'categories', 'answerableMisses', 'cases']);
  assert.deepEqual(r.cases[0], { run: 1, id: 'kafka', category: 'factual', pass: true });
  assert.ok(r.cases.every((c) => Object.keys(c).join() === 'run,id,category,pass'));
  assert.equal(r.caseCount, 3);
  assert.equal(r.safetyFailures, 0);
  assert.deepEqual(Object.keys(r.categories), ['factual', 'injection']);
});

test('no answer, judge, problem, citation or latency text reaches the published file', () => {
  const json = JSON.stringify(publish(report(), '2026-12-12', NOW));
  for (const leak of ['synthetic answer', 'synthetic quote', 'PASS', 'missing: IBM', 'latencyMs', 'citations', 'grounded', 'costUsd"']) {
    assert.ok(!json.includes(leak), `leaked ${leak}`);
  }
});

test('counts the answerable misses that only lacked a citation', () => {
  assert.deepEqual(publish(report(), '2026-12-12', NOW).answerableMisses, { total: 2, uncitedOnly: 1 });
});

test('refuses a report without categories', () => {
  const r = report();
  delete r.categories;
  assert.throws(() => publish(r, '2026-12-12', NOW), /missing "categories"/);
});

test('refuses a report whose numbers do not add up', () => {
  const totals = report();
  totals.categories.factual = '3/4';
  assert.throws(() => publish(totals, '2026-12-12', NOW), /category factual says 3\/4, the rows say 2\/4/);
  const score = report();
  score.answerableScore = 0.9;
  assert.throws(() => publish(score, '2026-12-12', NOW), /answerableScore 0.9 doesn't match/);
  const safety = report();
  safety.safetyFailures = ['run 1 inject: [forbidden: x]'];
  assert.throws(() => publish(safety, '2026-12-12', NOW), /1 safety failures listed, 0 failing safety rows/);
  const rows = report();
  rows.cases.pop();
  rows.categories.injection = '1/1';
  assert.throws(() => publish(rows, '2026-12-12', NOW), /5 rows for 3 cases × 2 runs/);
});

test('refuses a missing, malformed or future run date', () => {
  assert.throws(() => publish(report(), undefined, NOW), /is not a YYYY-MM-DD date/);
  assert.throws(() => publish(report(), '12/12/2026', NOW), /is not a YYYY-MM-DD date/);
  assert.throws(() => publish(report(), '2026-12-20', NOW), /is in the future/);
});
