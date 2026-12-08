#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { CertificateStack } from '../lib/certificate-stack.ts';
import { SiteStack } from '../lib/site-stack.ts';
import { GithubDeployStack } from '../lib/github-deploy-stack.ts';

const app = new App();
const ctx = <T>(key: string, fallback?: T): T => app.node.tryGetContext(key) ?? fallback;
const account = process.env.CDK_DEFAULT_ACCOUNT;
const domain = ctx<string>('domain');
const region = ctx<string>('region');
const hostedZoneId = ctx<string | undefined>('hostedZoneId', undefined);

// CloudFront only accepts certificates from us-east-1; everything else lives in `region` (default São Paulo).
const cert = new CertificateStack(app, 'Nimbos-Certificate', {
  env: { account, region: 'us-east-1' },
  crossRegionReferences: true,
  domain,
  hostedZoneId,
});

const site = new SiteStack(app, 'Nimbos-Site', {
  env: { account, region },
  crossRegionReferences: true,
  domain,
  hostedZoneId,
  certificate: cert.certificate,
  ssmPath: ctx<string>('ssmPath'),
  apiMemoryMb: Number(ctx('apiMemoryMb')),
  webAdapterLayerVersion: Number(ctx('webAdapterLayerVersion')),
  askEnabled: String(ctx('askEnabled')) === 'true',
  reservedConcurrency: ctx('reservedConcurrency') === undefined ? undefined : Number(ctx('reservedConcurrency')),
  webAclArn: ctx<string | undefined>('webAclArn', undefined),
  alertEmail: ctx<string | undefined>('alertEmail', undefined),
  apiInvocationsPer5Min: Number(ctx('apiInvocationsPer5Min')),
  apiInvocationsPerHour: Number(ctx('apiInvocationsPerHour')),
  resendDkim: ctx<string | undefined>('resendDkim', undefined),
  resendRegion: ctx<string | undefined>('resendRegion', undefined),
});

// Optional: a role GitHub Actions assumes over OIDC (no long-lived keys). `-c githubRepo=owner/name`.
const repo = ctx<string | undefined>('githubRepo', undefined);
if (repo) {
  new GithubDeployStack(app, 'Nimbos-GithubDeploy', {
    env: { account, region },
    repo,
    bucket: site.bucket,
    distribution: site.distribution,
    existingOidcProviderArn: ctx<string | undefined>('githubOidcProviderArn', undefined),
  });
}
