import { fileURLToPath } from 'node:url';
import { Annotations, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import type { ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods, CachePolicy, Distribution, Function as EdgeFunction, FunctionCode, FunctionEventType, FunctionRuntime,
  HttpVersion, OriginRequestPolicy, ResponseHeadersPolicy, ViewerProtocolPolicy, type BehaviorOptions,
} from 'aws-cdk-lib/aws-cloudfront';
import { FunctionUrlOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import {
  Alias, Architecture, Code, Function, FunctionUrlAuthType, InvokeMode, LayerVersion, Runtime, SnapStartConf,
} from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ARecord, CaaAmazonRecord, RecordTarget, TxtRecord } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption, ObjectOwnership } from 'aws-cdk-lib/aws-s3';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription, LambdaSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { zoneFor } from './zone.ts';

export interface SiteStackProps extends StackProps {
  domain: string;
  hostedZoneId?: string;
  certificate: ICertificate;
  /** The API package; defaults to api/build/dist/lambda.zip (`./gradlew lambdaZip`). Tests pass a stand-in. */
  apiZip?: string;
  /** SSM path holding the API's settings and secrets, e.g. /nimbos/api/ (see infra/README.md). */
  ssmPath: string;
  apiMemoryMb: number;
  webAdapterLayerVersion: number;
  askEnabled: boolean;
  /**
   * The Holodeck (ITEM-0009): its API endpoints, and a private bucket for its session state and traces. Off by
   * default; it also needs HOLODECK_API_KEY in SSM (its own Anthropic workspace, with a hard monthly limit).
   */
  holodeckEnabled?: boolean;
  /** Caps concurrent API instances (cost and abuse ceiling). Needs an account concurrency quota above 100. */
  reservedConcurrency?: number;
  /**
   * The web ACL the CloudFront Free plan creates (free with the plan). Pin it after subscribing, or the next deploy
   * would try to detach it; then `npm run waf-rules -w infra` puts the API's rate-based rules in it.
   */
  webAclArn?: string;
  /** Where to email the budget alert and the kill-switch notice. */
  alertEmail?: string;
  /**
   * Kill switch: past these API invocation counts, the API's concurrency is set to 0 (it answers 429 at no cost)
   * until someone turns it back on. It bounds what a flood can cost without a paid WAF.
   */
  apiInvocationsPer5Min: number;
  apiInvocationsPerHour: number;
}

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The whole application at $0/month:
 *   Route 53 → CloudFront (flat-rate Free plan: WAF, DNS and 5 GB of S3 included, no overage charges)
 *     ├─ default      → S3 (private, Origin Access Control) + two CloudFront Functions for routing and headers
 *     └─ /api/*, /oauth/*, /.well-known/oauth-*, /openapi.json
 *                     → Lambda function URL (Java 25 + SnapStart + Lambda Web Adapter, response streaming)
 * The free plan allows 5 cache behaviours; this uses all 5. Only managed cache, origin-request and
 * response-header policies are allowed on it, so none are defined here.
 */
export class SiteStack extends Stack {
  readonly bucket: Bucket;
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: SiteStackProps) {
    super(scope, id, props);
    const { domain, ssmPath } = props;

    // Versioned: a bad or malicious publish (`s3 sync --delete`) can be rolled back for 30 days. The site is ~8 MB, so
    // the old versions stay far inside the Free plan's 5 GB.
    this.bucket = new Bucket(this, 'Site', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(1) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- API: Spring Boot on Lambda -------------------------------------------------------------------------------
    const api = new Function(this, 'Api', {
      description: 'natancavalcanti.dev API and MCP server (Spring Boot via Lambda Web Adapter)',
      runtime: Runtime.JAVA_25,
      architecture: Architecture.ARM_64,
      handler: 'run.sh',
      code: Code.fromAsset(props.apiZip ?? file('../../api/build/dist/lambda.zip')),
      memorySize: props.apiMemoryMb,
      timeout: Duration.seconds(60),
      snapStart: SnapStartConf.ON_PUBLISHED_VERSIONS,
      layers: [LayerVersion.fromLayerVersionArn(this, 'WebAdapter',
        `arn:aws:lambda:${this.region}:753240598075:layer:LambdaAdapterLayerArm64:${props.webAdapterLayerVersion}`)],
      reservedConcurrentExecutions: props.reservedConcurrency,
      logGroup: new LogGroup(this, 'ApiLogs', { logGroupName: '/aws/lambda/nimbos-api', retention: RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
      environment: {
        AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
        AWS_LWA_PORT: '8080',
        AWS_LWA_READINESS_CHECK_PATH: '/api/health',
        AWS_LWA_INVOKE_MODE: 'response_stream',
        APP_SSM_PATH: ssmPath,
        SITE_URL: `https://${domain}`,
        ASK_ENABLED: String(props.askEnabled),
        HOLODECK_ENABLED: String(!!props.holodeckEnabled),
      },
    });
    const path = ssmPath.replace(/\/$/, '');
    api.addToRolePolicy(new PolicyStatement({
      actions: ['ssm:GetParametersByPath'],
      resources: [`arn:aws:ssm:${this.region}:${this.account}:parameter${path}`, `arn:aws:ssm:${this.region}:${this.account}:parameter${path}/*`],
    }));
    // Holodeck sessions (state, the day's slots, cap hits) and their public traces: private, TLS only, gone after 30
    // days. The API may read and write holodeck/ in this bucket, list it, and nothing else. Not part of the CloudFront Free
    // plan: S3 bills its requests (about US$ 0.10 a month at the 10-sessions-a-day cap, sa-east-1 prices of 2026-12).
    // Retained when the flag goes off, so turning it off can't fail on a non-empty bucket; the lifecycle empties it.
    if (props.holodeckEnabled) {
      const traces = new Bucket(this, 'HolodeckTraces', {
        blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
        objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
        encryption: BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        lifecycleRules: [{ expiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(1) }],
        removalPolicy: RemovalPolicy.RETAIN,
      });
      api.addEnvironment('HOLODECK_BUCKET', traces.bucketName);
      api.addToRolePolicy(new PolicyStatement({ actions: ['s3:GetObject', 's3:PutObject'], resources: [traces.arnForObjects('holodeck/*')] }));
      // List on the whole (dedicated) bucket: without it S3 answers 403 instead of 404 for a missing key, and an
      // expired session would be a 500 instead of invalid_session. A prefix condition would not cover that check.
      api.addToRolePolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [traces.bucketArn] }));
    }

    // SnapStart snapshots published versions; the URL points at an alias so it always serves the latest snapshot.
    const live = new Alias(this, 'Live', { aliasName: 'live', version: api.currentVersion });
    Annotations.of(api).acknowledgeWarning('@aws-cdk/aws-lambda:snapStartRequirePublish', 'currentVersion publishes one per deploy');
    const url = live.addFunctionUrl({ authType: FunctionUrlAuthType.NONE, invokeMode: InvokeMode.RESPONSE_STREAM });

    // The function URL is public; the API refuses requests without this header (OriginGuard). A plain String
    // parameter, because CloudFormation resolves those at deploy time; the API reads the same one from SSM.
    const originSecret = StringParameter.valueForStringParameter(this, `${ssmPath}APP_SECRET`);

    // --- CDN ------------------------------------------------------------------------------------------------------
    const edge = (id: string, name: string, comment: string) => new EdgeFunction(this, id, {
      runtime: FunctionRuntime.JS_2_0, code: FunctionCode.fromFile({ filePath: file(`../edge/${name}.js`) }), comment,
    });
    const viewerRequest = edge('ViewerRequest', 'viewer-request', 'Clean URLs, Markdown twins and terminal resume');
    const viewerResponse = edge('ViewerResponse', 'viewer-response', 'Vary, Link and CORS headers');
    const apiViewerRequest = edge('ApiViewerRequest', 'api-viewer-request', 'X-Viewer-Address for rate limiting');

    const apiBehavior: BehaviorOptions = {
      origin: new FunctionUrlOrigin(url, { customHeaders: { 'X-Origin-Verify': originSecret }, readTimeout: Duration.seconds(60) }),
      viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: AllowedMethods.ALLOW_ALL,
      // Never cached at the edge: answers are cheap and the Lambda keeps its own caches (GitHub stats).
      cachePolicy: CachePolicy.CACHING_DISABLED,
      // Everything but Host: a function URL only answers to its own host.
      originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      functionAssociations: [{ function: apiViewerRequest, eventType: FunctionEventType.VIEWER_REQUEST }],
      responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
    };

    this.distribution = new Distribution(this, 'Cdn', {
      comment: domain,
      domainNames: [domain],
      certificate: props.certificate,
      httpVersion: HttpVersion.HTTP2_AND_3,
      // IPv4 only. One IPv6 subscriber holds a whole /64 (2^64 addresses), so per-address limits mean little; the API
      // keys IPv6 clients by /64 anyway, and IPv6-only visitors still reach the site through their carrier's NAT64.
      enableIpv6: false,
      webAclId: props.webAclArn,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
        functionAssociations: [
          { function: viewerRequest, eventType: FunctionEventType.VIEWER_REQUEST },
          { function: viewerResponse, eventType: FunctionEventType.VIEWER_RESPONSE },
        ],
      },
      additionalBehaviors: {
        '/api/*': apiBehavior,
        '/oauth/*': apiBehavior,
        '/.well-known/oauth-*': apiBehavior,
        '/openapi.json': apiBehavior,
      },
      // S3 answers 403 for a missing key (the bucket isn't listable): serve the site's 404 page instead.
      errorResponses: [{ httpStatus: 403, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: Duration.minutes(5) }],
    });

    if (!props.webAclArn) {
      Annotations.of(this).addWarning('webAclArn is not set: no WAF in front of the API. Subscribe the distribution to the CloudFront Free plan (WAF included at no cost), pin its web ACL ARN in cdk.json and run `npm run waf-rules -w infra`.');
    }

    const zone = zoneFor(this, domain, props.hostedZoneId);
    const target = RecordTarget.fromAlias(new CloudFrontTarget(this.distribution));
    new ARecord(this, 'Apex', { zone, target });

    // --- DNS hardening (records are free in the plan's hosted zone) ------------------------------------------------
    // Only Amazon (ACM) may issue certificates for the domain.
    new CaaAmazonRecord(this, 'Caa', { zone });
    // The apex itself sends no mail (Resend sends from send.<domain>), and receivers must reject mail claiming to be
    // from the domain unless it carries the domain's DKIM signature: nobody can send as hello@<domain> but Resend.
    // Resend's own DNS setup owns its records (resend._domainkey, the send/rsend/links CNAMEs, the apex MX): they
    // are not declared here, because CloudFormation can't adopt records it didn't create and Resend may change them.
    // The apex TXT set also carries the Search Console token: it must stay, or Google drops the domain property.
    new TxtRecord(this, 'Spf', {
      zone, values: ['v=spf1 -all', 'google-site-verification=v9kxqm0v9xTTj4lNLO1Y6eoUfiUxYwoysuBsbI1L4Ws'],
    });
    new TxtRecord(this, 'Dmarc', { zone, recordName: '_dmarc', values: ['v=DMARC1; p=reject; sp=reject; adkim=r; aspf=r'] });

    // --- Kill switch: a cost ceiling without a paid WAF ----------------------------------------------------------
    // CloudWatch alarms (10 free), SNS (1M publishes free) and one tiny Lambda: if the API is invoked more than a
    // portfolio ever needs, its reserved concurrency goes to 0. Lambda then refuses every request (429) without running,
    // so nothing more is billed. Turning it back on is manual (see infra/README.md), and the alert email says so.
    const alerts = new Topic(this, 'ApiAlerts', { displayName: 'nimbos API kill switch' });
    if (props.alertEmail) alerts.addSubscription(new EmailSubscription(props.alertEmail));
    const killSwitch = new Function(this, 'KillSwitch', {
      description: 'Sets the API Lambda concurrency to 0 when its invocation alarm fires',
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      handler: 'index.handler',
      memorySize: 128,
      timeout: Duration.seconds(10),
      environment: { API_FUNCTION: api.functionName },
      code: Code.fromInline(`
const { LambdaClient, PutFunctionConcurrencyCommand } = require('@aws-sdk/client-lambda');
exports.handler = async (event) => {
  const alarm = event.Records?.map((r) => JSON.parse(r.Sns.Message)).find((m) => m.NewStateValue === 'ALARM');
  if (!alarm) return;
  await new LambdaClient({}).send(new PutFunctionConcurrencyCommand({ FunctionName: process.env.API_FUNCTION, ReservedConcurrentExecutions: 0 }));
  console.log('API switched off by', alarm.AlarmName);
};`),
      logGroup: new LogGroup(this, 'KillSwitchLogs', { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
    });
    killSwitch.addToRolePolicy(new PolicyStatement({ actions: ['lambda:PutFunctionConcurrency'], resources: [api.functionArn] }));
    alerts.addSubscription(new LambdaSubscription(killSwitch));
    const invocations = (period: Duration) => api.metricInvocations({ period, statistic: 'Sum' });
    for (const [id, period, threshold] of [
      ['Burst', Duration.minutes(5), props.apiInvocationsPer5Min],
      ['Sustained', Duration.hours(1), props.apiInvocationsPerHour],
    ] as const) {
      new Alarm(this, `ApiInvocations${id}`, {
        alarmDescription: `More than ${threshold} API invocations in ${period.toHumanString()}: the kill switch turns the API off`,
        metric: invocations(period),
        threshold,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(alerts));
    }

    // Failing invocations (crashes, timeouts, failed SnapStart restores) email the owner. Its own topic: the one above
    // feeds the kill switch, which would switch the API off on any alarm. The deploy's smoke test and the scheduled
    // one (.github/workflows/smoke.yml) cover HTTP-level failures.
    if (props.alertEmail) {
      const health = new Topic(this, 'ApiHealth', { displayName: 'nimbos API errors' });
      health.addSubscription(new EmailSubscription(props.alertEmail));
      new Alarm(this, 'ApiErrors', {
        alarmDescription: 'The API Lambda failed 5 or more invocations in 5 minutes (see /aws/lambda/nimbos-api)',
        metric: api.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(health));
    }

    // The design targets $0; this says so the moment it isn't. Two budgets per account are free.
    if (props.alertEmail) {
      new CfnBudget(this, 'ZeroCost', {
        budget: { budgetName: 'nimbos-zero-cost', budgetType: 'COST', timeUnit: 'MONTHLY', budgetLimit: { amount: 1, unit: 'USD' } },
        notificationsWithSubscribers: [{
          notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 1, thresholdType: 'PERCENTAGE' },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.alertEmail }],
        }],
      });
    }

    new CfnOutput(this, 'BucketName', { value: this.bucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: this.distribution.distributionId });
    new CfnOutput(this, 'FunctionUrl', { value: url.url, description: 'Refuses requests without X-Origin-Verify' });
    new CfnOutput(this, 'ApiFunctionName', { value: api.functionName, description: 'Kill switch reset: aws lambda delete-function-concurrency --function-name <this>' });
  }
}
