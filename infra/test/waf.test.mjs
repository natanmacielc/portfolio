import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeRules, nimbosRules } from '../scripts/waf-rules.mjs';

const names = (rules) => rules.map((r) => `${r.Priority}:${r.Name}`);

test('our rule goes after the plan\'s own, which keep their priorities', () => {
  const plan = [{ Name: 'AWS-AWSManagedRulesCommonRuleSet', Priority: 0 }, { Name: 'AWS-AWSManagedRulesAmazonIpReputationList', Priority: 3 }];
  assert.deepEqual(names(mergeRules(plan)), ['0:AWS-AWSManagedRulesCommonRuleSet', '3:AWS-AWSManagedRulesAmazonIpReputationList', '4:nimbos-rate']);
});

test('running it again replaces our rules instead of adding copies, and drops old ones', () => {
  const once = mergeRules([{ Name: 'plan-rule', Priority: 0 }]);
  assert.deepEqual(names(mergeRules(once)), names(once));
  assert.deepEqual(names(mergeRules([{ Name: 'nimbos-api-writes', Priority: 0 }])), ['0:nimbos-rate']);
});

test('only what the CloudFront Free plan accepts: a plain per-IP rate rule, no match statements, no custom response', () => {
  const [rule, ...rest] = nimbosRules(0);
  assert.equal(rest.length, 0);
  assert.deepEqual(rule.Action, { Block: {} });
  assert.deepEqual(rule.Statement, { RateBasedStatement: { Limit: 2000, EvaluationWindowSec: 300, AggregateKeyType: 'IP' } });
});
