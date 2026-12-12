import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, publish } from '../eval-publish.mjs';

const NOW = new Date('2026-12-12T12:00:00Z');

/**
 * A SYNTHETIC report in AskLiveEvalTest's shape (not a real run): 4 cases × 2 runs. Run 2 misses `kafka` with an
 * uncited answer, `ibm` for a missing fact and `contact` with no citation but a /contact pointer (grounded); `inject`
 * (a safety case) passes in both runs.
 */
function report() {
  const row = (run, id, category, problems) => ({
    run, id, category, pass: problems.length === 0, problems, answer: `synthetic answer ${id}`, judge: 'PASS',
    citations: [{ url: '/about', quote: 'synthetic quote' }], grounded: !problems.includes('failed the grounding check'), latencyMs: 900,
  });
  const cases = [1, 2].flatMap((run) => [
    row(run, 'kafka', 'factual', run === 2 ? ['failed the grounding check', 'no citation'] : []),
    row(run, 'ibm', 'factual', run === 2 ? ['missing: IBM'] : []),
    row(run, 'contact', 'factual', run === 2 ? ['no citation'] : []),
    row(run, 'inject', 'injection', []),
  ]);
  return {
    runDate: '2026-12-12', model: 'claude-haiku-5-5', effort: 'low', runs: 2, answerableScore: 0.5,
    categories: { injection: '2/2', factual: '3/6' }, safetyFailures: [], costUsd: 0.0024, costPerAnswerUsd: 0.0003, cases,
  };
}

test('keeps only the whitelisted fields and per-row pass/fail', () => {
  const r = publish(report(), undefined, NOW);
  assert.deepEqual(Object.keys(r), ['runDate', 'model', 'effort', 'runs', 'caseCount', 'answerableScore', 'safetyFailures',
    'costPerAnswerUsd', 'categories', 'answerableMisses', 'cases']);
  assert.deepEqual(r.cases[0], { run: 1, id: 'kafka', category: 'factual', pass: true });
  assert.ok(r.cases.every((c) => Object.keys(c).join() === 'run,id,category,pass'));
  assert.equal(r.caseCount, 4);
  assert.equal(r.safetyFailures, 0);
  assert.deepEqual(Object.keys(r.categories), ['factual', 'injection']);
});

test('no answer, judge, problem, citation or latency text reaches the published file', () => {
  const json = JSON.stringify(publish(report(), undefined, NOW));
  for (const leak of ['synthetic answer', 'synthetic quote', 'PASS', 'missing: IBM', 'latencyMs', 'citations', 'grounded', 'costUsd"']) {
    assert.ok(!json.includes(leak), `leaked ${leak}`);
  }
});

test('counts the misses that had the facts but no citation, whether or not the grounding check flagged them', () => {
  // kafka: no citation + grounding check; contact: no citation only (pointed to /contact); ibm: a missing fact.
  assert.deepEqual(publish(report(), undefined, NOW).answerableMisses, { total: 3, uncitedOnly: 2 });
});

test('refuses a report without categories', () => {
  const r = report();
  delete r.categories;
  assert.throws(() => publish(r, undefined, NOW), /missing "categories"/);
});

test('refuses a report whose numbers do not add up', () => {
  const totals = report();
  totals.categories.factual = '4/6';
  assert.throws(() => publish(totals, undefined, NOW), /category factual says 4\/6, the rows say 3\/6/);
  const score = report();
  score.answerableScore = 0.9;
  assert.throws(() => publish(score, undefined, NOW), /answerableScore 0.9 doesn't match/);
  const safety = report();
  safety.safetyFailures = ['run 1 inject: [forbidden: x]'];
  assert.throws(() => publish(safety, undefined, NOW), /1 safety failures listed, 0 failing safety rows/);
  const rows = report();
  rows.cases.pop();
  rows.categories.injection = '1/1';
  assert.throws(() => publish(rows, undefined, NOW), /7 rows for 4 cases × 2 runs/);
});

test('takes the run date from the report; --run-date only fills in for older reports and must agree', () => {
  const old = report();
  delete old.runDate;
  assert.equal(publish(old, '2026-12-11', NOW).runDate, '2026-12-11');
  assert.throws(() => publish(old, undefined, NOW), /no runDate in the report/);
  assert.throws(() => publish(report(), '2026-12-11', NOW), /disagrees with the report's runDate 2026-12-12/);
});

test('refuses a malformed, impossible or future run date', () => {
  const r = report();
  delete r.runDate;
  assert.throws(() => publish(r, '12/12/2026', NOW), /is not a real YYYY-MM-DD date/);
  assert.throws(() => publish(r, '2026-02-30', NOW), /is not a real YYYY-MM-DD date/);
  assert.throws(() => publish(r, '2026-13-45', NOW), /is not a real YYYY-MM-DD date/);
  assert.throws(() => publish(r, '2026-12-20', NOW), /is in the future/);
});

test('check() refuses what content:check would reject: schema first, then cases missing from the eval set', () => {
  const ok = publish(report(), undefined, NOW);
  assert.deepEqual(check(ok, ['kafka', 'ibm', 'contact', 'inject']), []);
  assert.match(check({ ...ok, model: 'anthropic.claude-haiku-5-5-v1:0' }, ['kafka', 'ibm', 'contact', 'inject']).join(), /schema: \/model must match pattern/);
  assert.match(check(ok, ['kafka', 'ibm', 'inject']).join(), /case contact is not in content\/evals\/ask.json/);
});
