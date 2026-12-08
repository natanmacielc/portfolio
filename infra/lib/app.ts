import { DefaultStackSynthesizer, type App } from 'aws-cdk-lib';
import { CertificateStack } from './certificate-stack.ts';
import { SiteStack } from './site-stack.ts';
import { GithubDeployStack } from './github-deploy-stack.ts';

/**
 * The three stacks, configured from the app's context (cdk.json, `-c key=value`). bin/nimbos.ts runs it for the CDK
 * CLI; infra/test/stacks.test.mjs runs it to check the templates' security invariants.
 */
export function defineApp(app: App, account: string | undefined) {
  const ctx = <T>(key: string, fallback?: T): T => app.node.tryGetContext(key) ?? fallback;
  const domain = ctx<string>('domain');
  const region = ctx<string>('region');
  const hostedZoneId = ctx<string | undefined>('hostedZoneId', undefined);

  // The application stacks deploy through their own CDK bootstrap (`cdk bootstrap --qualifier nimbos`, see
  // infra/README.md), whose CloudFormation role has infra/bootstrap/cfn-exec-policy.json instead of
  // AdministratorAccess. The account's default bootstrap is shared with other projects and stays untouched.
  const qualifier = ctx<string>('bootstrapQualifier');
  const synthesizer = () => new DefaultStackSynthesizer({ qualifier });

  // CloudFront only accepts certificates from us-east-1; everything else lives in `region` (default São Paulo).
  const certificate = new CertificateStack(app, 'Nimbos-Certificate', {
    env: { account, region: 'us-east-1' },
    synthesizer: synthesizer(),
    crossRegionReferences: true,
    domain,
    hostedZoneId,
  });

  const site = new SiteStack(app, 'Nimbos-Site', {
    env: { account, region },
    synthesizer: synthesizer(),
    crossRegionReferences: true,
    domain,
    hostedZoneId,
    certificate: certificate.certificate,
    apiZip: ctx<string | undefined>('apiZip', undefined),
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

  // The role GitHub Actions assumes over OIDC (no long-lived keys). An administrator deploys it by hand, through the
  // account's default bootstrap (`npm run deploy:github-role -w infra`): CI deploys only the two stacks above, so a
  // pipeline run can never rewrite its own permissions or the account's shared GitHub OIDC provider. It names the
  // site's resources instead of importing them, so it can exist before the site (the first site deploy runs in CI).
  const github = new GithubDeployStack(app, 'Nimbos-GithubDeploy', {
    env: { account, region },
    repo: ctx<string>('githubRepo'),
    qualifier,
    createOidcProvider: String(ctx('createGithubOidcProvider')) === 'true',
  });

  return { certificate, site, github };
}
