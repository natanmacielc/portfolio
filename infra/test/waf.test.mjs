import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeRules, nimbosRules } from '../scripts/waf-rules.mjs';

const names = (rules) => rules.map((r) => `${r.Priority}:${r.Name}`);

test('our rules go after the plan\'s own, which keep their priorities', () => {
  const plan = [{ Name: 'AWS-AWSManagedRulesCommonRuleSet', Priority: 0 }, { Name: 'AWS-AWSManagedRulesAmazonIpReputationList', Priority: 3 }];
  assert.deepEqual(names(mergeRules(plan)), ['0:AWS-AWSManagedRulesCommonRuleSet', '3:AWS-AWSManagedRulesAmazonIpReputationList', '4:nimbos-api-writes', '5:nimbos-api-rate']);
});

test('running it again replaces our rules instead of adding copies', () => {
  const once = mergeRules([{ Name: 'plan-rule', Priority: 0 }]);
  assert.deepEqual(names(mergeRules(once)), names(once));
  assert.deepEqual(names(mergeRules([])), ['0:nimbos-api-writes', '1:nimbos-api-rate']);
});

test('the write rule matches decoded paths, POST only, and book_intro over MCP', () => {
  const [writes, api] = nimbosRules(0);
  const rate = writes.Statement.RateBasedStatement;
  assert.equal(rate.Limit, 10);
  assert.equal(rate.AggregateKeyType, 'IP');
  const json = JSON.stringify(rate.ScopeDownStatement);
  for (const p of ['/api/hire', '/api/subscribe', '/api/ask', '/oauth/register', '/api/mcp', 'book_intro', '"POST"']) assert.ok(json.includes(p), p);
  // Everything the Lambda answers is under the general API rate, including its two paths outside /api/.
  const apiScope = JSON.stringify(api.Statement.RateBasedStatement.ScopeDownStatement);
  for (const p of ['/api/', '/oauth/', '/openapi.json', '/.well-known/oauth-']) assert.ok(apiScope.includes(p), p);
  // Blocks answer 429, never 403: CloudFront turns every 403 into the site's HTML 404 page.
  for (const r of nimbosRules(0)) assert.equal(r.Action.Block.CustomResponse.ResponseCode, 429);
  const uriMatches = [...json.matchAll(/"UriPath":\{\}\},"PositionalConstraint":"STARTS_WITH","TextTransformations":\[\{"Priority":0,"Type":"(\w+)"/g)];
  assert.equal(uriMatches.length, 5);
  for (const m of uriMatches) assert.equal(m[1], 'URL_DECODE');
  assert.equal(api.Statement.RateBasedStatement.Limit, 300);
  assert.deepEqual(writes.Action, { Block: { CustomResponse: { ResponseCode: 429, ResponseHeaders: [{ Name: 'retry-after', Value: '300' }] } } });
});
