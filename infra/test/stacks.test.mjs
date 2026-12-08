// Security invariants of the synthesized stacks and of the bootstrap policy. Runs with tsx (npm test -w infra),
// offline: a fake account, the zone id from cdk.json, and a stand-in for the Lambda package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { defineApp } from '../lib/app.ts';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const cdk = read('../cdk.json');
const apiZip = join(mkdtempSync(join(tmpdir(), 'nimbos-')), 'lambda.zip');
writeFileSync(apiZip, 'stand-in');

const synth = (extra = {}) => {
  const app = new App({ context: { ...cdk.context, apiZip, ...extra } });
  const stacks = defineApp(app, '000000000000');
  return Object.fromEntries(Object.entries(stacks).map(([k, s]) => [k, Template.fromStack(s)]));
};
const t = synth({ alertEmail: 'alerts@example.com' });
const resources = (tpl, type) => Object.values(tpl.findResources(type));
const statements = (tpl) => resources(tpl, 'AWS::IAM::Policy').flatMap((p) => p.Properties.PolicyDocument.Statement);
const list = (v) => (Array.isArray(v) ? v : [v]);
const text = (v) => JSON.stringify(v);

test('the CI role trusts only this repository\'s production environment', () => {
  const [role] = resources(t.github, 'AWS::IAM::Role');
  const [trust] = role.Properties.AssumeRolePolicyDocument.Statement;
  assert.deepEqual(trust.Condition.StringEquals, {
    'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
    'token.actions.githubusercontent.com:sub': `repo:${cdk.context.githubRepo}:environment:production`,
  });
  assert.equal(role.Properties.RoleName, 'nimbos-github-deploy');
});

test('the CI role can deploy only through the nimbos bootstrap, and can\'t touch IAM or old site versions', () => {
  const s = statements(t.github);
  const actions = s.flatMap((x) => list(x.Action));
  assert.ok(!actions.some((a) => a === '*' || a.startsWith('iam:')), actions.join());
  assert.ok(!actions.includes('s3:DeleteObjectVersion'));
  const assume = s.find((x) => list(x.Action).includes('sts:AssumeRole'));
  assert.match(text(assume.Resource), /cdk-nimbos-deploy-role/);
  assert.match(text(assume.Resource), /cdk-nimbos-file-publishing-role/);
  assert.doesNotMatch(text(assume.Resource), /hnb659fds|lookup/);
  const alias = s.find((x) => list(x.Action).includes('lambda:UpdateAlias'));
  assert.match(text(alias.Resource), /function:Nimbos-Site-Api\*/);
});

test('the CI role stack imports the shared OIDC provider and depends on no other stack', () => {
  assert.equal(resources(t.github, 'Custom::AWSCDKOpenIdConnectProvider').length, 0);
  assert.doesNotMatch(text(t.github.toJSON()), /Fn::ImportValue/);
  const created = synth({ createGithubOidcProvider: 'true' }).github;
  assert.equal(resources(created, 'Custom::AWSCDKOpenIdConnectProvider').length, 1);
});

test('the application stacks use the nimbos bootstrap', () => {
  for (const tpl of [t.site, t.certificate]) {
    assert.equal(tpl.toJSON().Parameters.BootstrapVersion.Default, '/cdk-bootstrap/nimbos/version');
  }
  assert.equal(t.github.toJSON().Parameters.BootstrapVersion.Default, '/cdk-bootstrap/hnb659fds/version');
});

test('the site bucket is private and versioned (rollback), the API is a SnapStart alias behind CloudFront', () => {
  t.site.hasResourceProperties('AWS::S3::Bucket', {
    VersioningConfiguration: { Status: 'Enabled' },
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
  });
  t.site.hasResourceProperties('AWS::Lambda::Alias', { Name: 'live' });
  t.site.hasResourceProperties('AWS::Lambda::Function', { SnapStart: { ApplyOn: 'PublishedVersions' } });
  const [dist] = resources(t.site, 'AWS::CloudFront::Distribution');
  const api = dist.Properties.DistributionConfig.Origins.find((o) => o.OriginCustomHeaders);
  assert.equal(api.OriginCustomHeaders[0].HeaderName, 'X-Origin-Verify');
  assert.deepEqual(dist.Properties.DistributionConfig.CustomErrorResponses[0].ErrorCode, 403);
  const outputs = Object.keys(t.site.toJSON().Outputs);
  for (const o of ['BucketName', 'DistributionId', 'FunctionUrl', 'ApiFunctionName']) assert.ok(outputs.includes(o), o);
});

test('the error alarm notifies by email and never feeds the kill switch', () => {
  const alarms = t.site.findResources('AWS::CloudWatch::Alarm');
  const actions = (prefix) => text(Object.entries(alarms).find(([id]) => id.startsWith(prefix))[1].Properties.AlarmActions);
  assert.notEqual(actions('ApiErrors'), actions('ApiInvocationsBurst'));
  assert.equal(actions('ApiInvocationsBurst'), actions('ApiInvocationsSustained'));
  assert.equal(Object.keys(synth().site.findResources('AWS::CloudWatch::Alarm')).length, 2, 'no alarm without an alert email');
});

test('the bootstrap execution policy can\'t touch the CI role, the OIDC provider or the bootstrap roles', () => {
  const policy = read('../bootstrap/cfn-exec-policy.json');
  const allows = policy.Statement.filter((s) => s.Effect === 'Allow');
  const denied = policy.Statement.filter((s) => s.Effect === 'Deny').flatMap((s) => list(s.Resource));
  for (const r of ['arn:aws:iam::*:role/nimbos-github-deploy', 'arn:aws:iam::*:oidc-provider/*', 'arn:aws:iam::*:role/cdk-*']) {
    assert.ok(denied.includes(r), r);
  }
  for (const s of allows) {
    const res = list(s.Resource);
    assert.ok(!res.some((r) => /nimbos-github-deploy|oidc-provider/.test(r)), s.Sid);
    if (list(s.Action).some((a) => a.startsWith('iam:'))) assert.deepEqual(res, ['arn:aws:iam::*:role/Nimbos-*'], s.Sid);
    if (list(s.Action).some((a) => /^(s3|lambda|logs|sns):\*$/.test(a))) assert.ok(!res.includes('*'), `${s.Sid} is account-wide`);
  }
  const dns = allows.find((s) => s.Sid === 'DnsOnlyTheSitesOwnRecords');
  assert.equal(dns.Resource, `arn:aws:route53:::hostedzone/${cdk.context.hostedZoneId}`);
});
