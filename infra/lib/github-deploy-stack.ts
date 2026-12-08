import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import type { IDistribution } from 'aws-cdk-lib/aws-cloudfront';
import { OpenIdConnectProvider, PolicyStatement, Role, WebIdentityPrincipal, type IOpenIdConnectProvider } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

export interface GithubDeployStackProps extends StackProps {
  /** owner/name */
  repo: string;
  bucket: IBucket;
  distribution: IDistribution;
  /** An account has one GitHub OIDC provider; pass its ARN if it already exists. */
  existingOidcProviderArn?: string;
}

/**
 * The role GitHub Actions assumes over OIDC: no access keys stored anywhere. IAM is free.
 * Only a job running in the `production` environment gets it. In the repository settings, restrict that environment's
 * deployment branches to `main`, or any branch whose workflow says `environment: production` could deploy.
 * It can assume the CDK bootstrap roles a deploy needs, and nothing else. Those roles are as powerful as the bootstrap's
 * CloudFormation execution policy: bootstrap with a least-privilege one (infra/README.md), not the default
 * AdministratorAccess, or this role is effectively an account administrator.
 */
export class GithubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: GithubDeployStackProps) {
    super(scope, id, props);
    const provider: IOpenIdConnectProvider = props.existingOidcProviderArn
      ? OpenIdConnectProvider.fromOpenIdConnectProviderArn(this, 'Github', props.existingOidcProviderArn)
      : new OpenIdConnectProvider(this, 'Github', { url: 'https://token.actions.githubusercontent.com', clientIds: ['sts.amazonaws.com'] });

    const role = new Role(this, 'Deploy', {
      roleName: 'nimbos-github-deploy',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new WebIdentityPrincipal(provider.openIdConnectProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          // The deploy job declares `environment: production`, so that is the subject its token carries.
          'token.actions.githubusercontent.com:sub': `repo:${props.repo}:environment:production`,
        },
      }),
    });
    // `cdk deploy` works through the bootstrap roles (default qualifier), in every region the app deploys to.
    const bootstrap = (kind: string) => `arn:aws:iam::${this.account}:role/cdk-hnb659fds-${kind}-role-${this.account}-*`;
    role.addToPolicy(new PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: [bootstrap('deploy'), bootstrap('file-publishing'), bootstrap('lookup')],
    }));
    // Publishing the site needs the bucket and an invalidation; reading the stacks' outputs needs DescribeStacks.
    // Exactly what `s3 sync --delete` uses. Not s3:DeleteObjectVersion: a compromised job can replace the site, but the
    // bucket's previous versions survive, so the site can be rolled back.
    role.addToPolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [props.bucket.bucketArn] }));
    role.addToPolicy(new PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: [props.bucket.arnForObjects('*')],
    }));
    role.addToPolicy(new PolicyStatement({ actions: ['cloudfront:CreateInvalidation'], resources: [props.distribution.distributionArn] }));
    role.addToPolicy(new PolicyStatement({
      actions: ['cloudformation:DescribeStacks'],
      resources: [`arn:aws:cloudformation:*:${this.account}:stack/Nimbos-*/*`],
    }));
    new CfnOutput(this, 'RoleArn', { value: role.roleArn, description: 'Set as the GitHub repository variable AWS_DEPLOY_ROLE_ARN' });
  }
}
