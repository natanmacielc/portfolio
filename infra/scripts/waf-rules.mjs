#!/usr/bin/env node
// Puts the API's rate-based rules into the web ACL that the CloudFront Free plan creates (and bills nothing for).
// The plan owns that web ACL, so CloudFormation can't manage it: this script reads it, replaces only the rules named
// "nimbos-*" and keeps everything else (the plan's own rules, default action, settings) as it is.
//   node infra/scripts/waf-rules.mjs            show what would change
//   node infra/scripts/waf-rules.mjs --apply    change it
// Needs the AWS CLI v2, credentials for the account, and "webAclArn" in infra/cdk.json.
//
// The WAF is the first line; the API still limits each client itself (RateLimitFilter) and the kill switch still caps
// the bill, so nothing breaks if a rule is missing. On the Free plan a blocked request gets a 403, which the
// distribution renders as the 404 page.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PREFIX = 'nimbos-';
const WINDOW = 300; // seconds

// The path as Spring routes it is percent-decoded, so the match is too: "/api/%68ire" is "/api/hire".
const path = (value) => ({
  ByteMatchStatement: {
    SearchString: value, FieldToMatch: { UriPath: {} }, PositionalConstraint: 'STARTS_WITH',
    TextTransformations: [{ Priority: 0, Type: 'URL_DECODE' }],
  },
});
const method = (value) => ({
  ByteMatchStatement: { SearchString: value, FieldToMatch: { Method: {} }, PositionalConstraint: 'EXACTLY', TextTransformations: [{ Priority: 0, Type: 'NONE' }] },
});
const bodyContains = (value) => ({
  ByteMatchStatement: {
    SearchString: value, FieldToMatch: { Body: { OversizeHandling: 'MATCH' } }, PositionalConstraint: 'CONTAINS',
    TextTransformations: [{ Priority: 0, Type: 'NONE' }],
  },
});
// A blocked request answers 429 with Retry-After, not WAF's default 403: the distribution maps every 403 to the site's
// HTML 404 page (infra/lib/site-stack.ts), which would tell an agent "not found" instead of "slow down".
const rule = (name, priority, limit, scopeDown) => ({
  Name: PREFIX + name,
  Priority: priority,
  Action: { Block: { CustomResponse: { ResponseCode: 429, ResponseHeaders: [{ Name: 'retry-after', Value: String(WINDOW) }] } } },
  Statement: { RateBasedStatement: { Limit: limit, EvaluationWindowSec: WINDOW, AggregateKeyType: 'IP', ScopeDownStatement: scopeDown } },
  VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: PREFIX + name },
});

/**
 * The two rules, numbered from `first`:
 *  - writes: POSTs that send email or spend money (hire, subscribe, Ask, OAuth registration, and MCP calls whose body
 *    names book_intro), 10 per 5 minutes per IP, WAF's minimum. The API allows 5 an hour per client on top.
 *  - api: everything the Lambda answers (/api/, /oauth/, /openapi.json, /.well-known/oauth-*), 300 per 5 minutes per IP.
 */
export function nimbosRules(first) {
  return [
    rule('api-writes', first, 10, {
      AndStatement: {
        Statements: [
          method('POST'),
          {
            OrStatement: {
              Statements: [
                path('/api/hire'), path('/api/subscribe'), path('/api/ask'), path('/oauth/register'),
                { AndStatement: { Statements: [path('/api/mcp'), bodyContains('book_intro')] } },
              ],
            },
          },
        ],
      },
    }),
    rule('api-rate', first + 1, 300, {
      OrStatement: { Statements: [path('/api/'), path('/oauth/'), path('/openapi.json'), path('/.well-known/oauth-')] },
    }),
  ];
}

/** The web ACL's rules with ours replaced: theirs keep their priorities, ours go after them. */
export function mergeRules(existing) {
  const theirs = existing.filter((r) => !r.Name.startsWith(PREFIX));
  const next = theirs.reduce((max, r) => Math.max(max, r.Priority), -1) + 1;
  return [...theirs, ...nimbosRules(next)];
}

function main() {
  const apply = process.argv.includes('--apply');
  const cdk = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8')).context;
  const arn = cdk.webAclArn;
  if (!arn) {
    console.error('infra/cdk.json has no "webAclArn". Subscribe the distribution to the CloudFront Free plan, then pin its web ACL ARN there (infra/README.md).');
    process.exit(1);
  }
  // arn:aws:wafv2:us-east-1:<account>:global/webacl/<name>/<id>
  const [, , , , , resource] = arn.split(':');
  const [, , name, id] = resource.split('/');
  const aws = (...args) => JSON.parse(execFileSync('aws', [...args, '--scope', 'CLOUDFRONT', '--region', 'us-east-1', '--output', 'json'],
    { stdio: ['ignore', 'pipe', 'inherit'] }).toString());

  const { WebACL: acl, LockToken } = aws('wafv2', 'get-web-acl', '--name', name, '--id', id);
  const rules = mergeRules(acl.Rules);
  console.log(`web ACL ${name}: ${acl.Rules.length} rules now, ${rules.length} after`);
  for (const r of rules) console.log(`  ${String(r.Priority).padStart(3)}  ${r.Name}${r.Name.startsWith(PREFIX) ? '  (managed by this script)' : ''}`);
  if (rules.length > 5) console.warn('Warning: the Free plan allows a limited number of rules (5 when this was written); AWS may refuse this.');
  if (!apply) {
    console.log('Dry run. Run again with --apply to update the web ACL.');
    return;
  }

  // update-web-acl replaces the whole configuration: send back every setting the ACL has, with the new rules.
  const dir = mkdtempSync(join(tmpdir(), 'waf-'));
  const file = (key, value) => { const f = join(dir, `${key}.json`); writeFileSync(f, JSON.stringify(value)); return `file://${f}`; };
  try {
    const args = ['wafv2', 'update-web-acl', '--name', name, '--id', id, '--lock-token', LockToken,
      '--default-action', file('default', acl.DefaultAction), '--rules', file('rules', rules),
      '--visibility-config', file('visibility', acl.VisibilityConfig)];
    if (acl.Description) args.push('--description', acl.Description);
    if (acl.CustomResponseBodies) args.push('--custom-response-bodies', file('bodies', acl.CustomResponseBodies));
    if (acl.CaptchaConfig) args.push('--captcha-config', file('captcha', acl.CaptchaConfig));
    if (acl.ChallengeConfig) args.push('--challenge-config', file('challenge', acl.ChallengeConfig));
    if (acl.TokenDomains?.length) args.push('--token-domains', ...acl.TokenDomains);
    if (acl.AssociationConfig) args.push('--association-config', file('association', acl.AssociationConfig));
    aws(...args);
    console.log('Updated. Blocked requests show up in the WAF console under each rule\'s sampled requests.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
