#!/usr/bin/env node
// Puts this site's rate-based rule into the web ACL that the CloudFront Free plan creates (and bills nothing for).
// The plan owns that web ACL, so CloudFormation can't manage it: this script reads it, replaces only the rules named
// "nimbos-*" and keeps everything else (the plan's own rules, default action, settings) as it is.
//   node infra/scripts/waf-rules.mjs            show what would change
//   node infra/scripts/waf-rules.mjs --apply    change it
// Needs the AWS CLI v2, credentials for the account, and "webAclArn" in infra/cdk.json.
//
// The WAF is the first line; the API still limits each client itself (RateLimitFilter) and the kill switch still caps
// the bill, so nothing breaks if the rule is missing.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PREFIX = 'nimbos-';
const WINDOW = 300; // seconds

const LIMIT = 2000; // requests per WINDOW per IP

/**
 * One rule: every request to the distribution, site and API alike, 2000 per 5 minutes per IP. The CloudFront Free plan
 * allows rate-based rules but no match statements (WAFFeatureNotIncludedInPricingPlanException, checked 2026-12-09),
 * so the rule can't be scoped to /api/* and must leave room for browsing: a page view is a few dozen requests. It is a
 * flood guard; per-client API limits are RateLimitFilter's job. The plan also refuses custom responses, so a blocked
 * request gets WAF's 403, which the distribution renders as the site's HTML 404 page.
 */
export function nimbosRules(first) {
  return [{
    Name: PREFIX + 'rate',
    Priority: first,
    Action: { Block: {} },
    Statement: { RateBasedStatement: { Limit: LIMIT, EvaluationWindowSec: WINDOW, AggregateKeyType: 'IP' } },
    VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: PREFIX + 'rate' },
  }];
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
