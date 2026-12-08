import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import { OpenIdConnectProvider, PolicyStatement, Role, WebIdentityPrincipal, type IOpenIdConnectProvider } from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

export interface GithubDeployStackProps extends StackProps {
  /** owner/name */
  repo: string;
  /** The CDK bootstrap qualifier the application stacks deploy through (`nimbos`). */
  qualifier: string;
  /**
   * An account has one GitHub OIDC provider, usually created already by another project: by default it is imported.
   * Set `-c createGithubOidcProvider=true` only in an account that has none.
   */
  createOidcProvider?: boolean;
}

/**
 * The role GitHub Actions assumes over OIDC: no access keys stored anywhere. IAM is free.
 *
 * - Only a job running in the `production` environment gets it. In the repository settings, restrict that
 *   environment's deployment branches to `main` (scripts/github-settings.sh does), or any branch whose workflow says
 *   `environment: production` could deploy.
 * - It can assume the `nimbos` bootstrap roles and nothing else of CloudFormation's: what a deploy can create is
 *   bounded by that bootstrap's execution policy (infra/bootstrap/cfn-exec-policy.json), never AdministratorAccess.
 * - This stack is deployed by an administrator through the account's default bootstrap, never by CI, so a pipeline
 *   run can't widen its own trust or permissions, nor touch the shared OIDC provider.
 * - Site resources are matched by the names CloudFormation gives them (stack `Nimbos-Site`), not imported from
 *   that stack, so this role can exist before the site and the first site deploy can run in CI.
 */
export class GithubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: GithubDeployStackProps) {
    super(scope, id, props);
    const providerUrl = 'token.actions.githubusercontent.com';
    const provider: IOpenIdConnectProvider = props.createOidcProvider
      ? new OpenIdConnectProvider(this, 'Github', { url: `https://${providerUrl}`, clientIds: ['sts.amazonaws.com'] })
      : OpenIdConnectProvider.fromOpenIdConnectProviderArn(this, 'Github', `arn:aws:iam::${this.account}:oidc-provider/${providerUrl}`);

    const role = new Role(this, 'Deploy', {
      roleName: 'nimbos-github-deploy',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new WebIdentityPrincipal(provider.openIdConnectProviderArn, {
        StringEquals: {
          [`${providerUrl}:aud`]: 'sts.amazonaws.com',
          // The deploy job declares `environment: production`, so that is the subject its token carries.
          [`${providerUrl}:sub`]: `repo:${props.repo}:environment:production`,
        },
      }),
    });
    // `cdk deploy` works through the bootstrap roles, in both regions the app deploys to. No lookup role: the hosted
    // zone id is in cdk.json, so synthesis makes no AWS calls.
    const bootstrap = (kind: string) => `arn:aws:iam::${this.account}:role/cdk-${props.qualifier}-${kind}-role-${this.account}-*`;
    role.addToPolicy(new PolicyStatement({ actions: ['sts:AssumeRole'], resources: [bootstrap('deploy'), bootstrap('file-publishing')] }));

    // Publishing the site: the bucket and an invalidation (CloudFormation names the bucket nimbos-site-site…).
    // Exactly what `s3 sync --delete` uses. Not s3:DeleteObjectVersion: a compromised job can replace the site, but the
    // bucket's previous versions survive, so the site can be rolled back.
    const bucket = 'arn:aws:s3:::nimbos-site-*';
    role.addToPolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucket] }));
    role.addToPolicy(new PolicyStatement({ actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], resources: [`${bucket}/*`] }));
    // A distribution's id is random, so it can't be named in advance; invalidating only costs a cache refill.
    role.addToPolicy(new PolicyStatement({
      actions: ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
      resources: [`arn:aws:cloudfront::${this.account}:distribution/*`],
    }));
    // The stacks' outputs (bucket, distribution, function names), read by publish-site and the deploy job.
    role.addToPolicy(new PolicyStatement({
      actions: ['cloudformation:DescribeStacks'],
      resources: [`arn:aws:cloudformation:*:${this.account}:stack/Nimbos-*/*`],
    }));
    // Rollback of the API: the deploy job points the `live` alias back at the previous version when the smoke test
    // fails. Only the API function (CloudFormation names it Nimbos-Site-Api…), only its aliases.
    role.addToPolicy(new PolicyStatement({
      actions: ['lambda:GetAlias', 'lambda:UpdateAlias'],
      resources: [`arn:aws:lambda:${this.region}:${this.account}:function:Nimbos-Site-Api*`],
    }));
    new CfnOutput(this, 'RoleArn', { value: role.roleArn, description: 'Set as the GitHub repository variable AWS_DEPLOY_ROLE_ARN' });
  }
}
