# Infrastructure: AWS at $0 a month

Everything the site and the API need, in AWS CDK (TypeScript). There is no database or cache and no server
that is always running. The only recurring cost is the domain registration.

```
visitor / agent
   │  nimbos.solutions (Route 53 alias, A + AAAA)
   ▼
CloudFront  ── flat-rate Free plan: WAF, DDoS protection, Route 53 DNS and 5 GB of S3 included, no overage charges
   │            WAF: rate-based rules on /api/* and /oauth/* (infra/scripts/waf-rules.mjs)
   ├─ default ───────────────► S3 (private, Origin Access Control)
   │    viewer-request fn:  clean URLs · Accept: text/markdown → .md twin · curl/wget → resume
   │    viewer-response fn: Vary · Link · CORS on /.well-known
   └─ /api/* /oauth/* /.well-known/oauth-* /openapi.json
        viewer-request fn:  X-Viewer-Address = the real client IP, for rate limiting
                      ───────► Lambda function URL (response streaming), IPv4 only
                                 rate-limits itself (per client and per instance); a kill switch turns it off past a budget
                                 Java 25 · arm64 · SnapStart · Lambda Web Adapter → Spring Boot on :8080
                                 refuses requests without X-Origin-Verify (only CloudFront sends it)
                                 reads its secrets from SSM Parameter Store at startup
```

| Piece | Why it costs nothing |
|---|---|
| CloudFront Free plan | $0 a month for 1M requests and 100 GB, with no overage charges: past the allowance AWS may slow delivery, but it never bills. It also covers a WAF web ACL (rate-based rules included), the Route 53 hosted zone with its queries and records, and 5 GB of S3 storage. |
| CloudFront Functions | Included in the plan. |
| Lambda | Always-free tier: 1M requests and 400,000 GB-seconds a month, which is about 110 hours of compute at 1 GB. SnapStart has no extra charge on Java runtimes. |
| S3 | The site is about 8 MB, plus the CDK asset bucket; both fit in the plan's 5 GB credit. |
| ACM, IAM, GitHub OIDC | Free. |
| SSM Parameter Store | Standard parameters are free. Decryption goes through the `aws/ssm` KMS key once per snapshot, well inside KMS's 20,000 free requests a month. |
| CloudWatch Logs | 5 GB a month free; API logs are kept 14 days. |
| CloudWatch alarms + SNS | The kill switch uses 2 alarms (10 are free), SNS (1M publishes and 1,000 emails free) and a 128 MB Lambda that runs only when an alarm fires. |
| Resend (outside AWS) | 3,000 emails a month on the free plan. |

What stays outside AWS's free allowances, and how it is bounded:
- **Lambda beyond the free tier.** It is billed, but only after 1M requests a month. Three layers keep it there:
  - **WAF rate-based rules** at the edge, in the web ACL the Free plan includes: 10 writes and 300 API requests per
    5 minutes per IP (`npm run waf-rules -w infra`). Blocked requests never reach the Lambda and count toward nothing.
  - **Rate limits in the app** (`RateLimitFilter`): per client (IPv4 address or IPv6 /64), and for anything that sends
    email or calls a paid API, also per instance whatever the client. `book_intro` over MCP counts as a write.
  - **Kill switch**: two CloudWatch alarms watch the API's invocations (`apiInvocationsPer5Min`, default 1,500;
    `apiInvocationsPerHour`, default 5,000, in `cdk.json`). Past either, a small Lambda sets the API's concurrency to 0:
    Lambda then refuses every request (429) without running it, so nothing more is billed. The site itself stays up
    (it is static) and `alertEmail` gets a notice. Worst case before it trips: about 3.6M requests a month, under
    US$ 1 of Lambda with Ask Natan off. The trade-off is deliberate: a flood switches the API off instead of running up a bill.
  - `-c reservedConcurrency=N` additionally caps how many instances can run at once (needs an account concurrency
    quota above 100).
  - `-c alertEmail=…` also creates a budget that emails at the first cent.
- **The domain renewal.** The registrar charges this every year, whatever the stack does.

## One-time setup

1. **Account.** The flat-rate plans aren't available to accounts on the AWS *free account plan*. Upgrading to the
   paid plan costs nothing by itself.
2. **Secrets and settings in SSM** (region `sa-east-1`, the stack's default). `APP_SECRET` must be a plain `String`,
   because CloudFormation resolves it into CloudFront's origin header; that also means anyone who can read the
   distribution's config or the stack's parameters can read it, so rotate it (see *Day to day*). The API derives a
   separate HMAC key per purpose from it (OAuth client ids, newsletter links, Ask Natan answers). The rest can be
   `SecureString`. `OWNER_EMAIL` has no default in the code: without it, briefs are only logged.
   ```sh
   export AWS_REGION=sa-east-1 P=/nimbos/api
   aws ssm put-parameter --name $P/APP_SECRET --type String --value "$(openssl rand -hex 32)"
   aws ssm put-parameter --name $P/OWNER_EMAIL --type SecureString --value 'you@example.com'
   aws ssm put-parameter --name $P/RESEND_API_KEY --type SecureString --value 're_…'
   aws ssm put-parameter --name $P/RESEND_AUDIENCE_ID --type String --value '…'
   aws ssm put-parameter --name $P/GITHUB_TOKEN --type SecureString --value 'github_pat_…'
   aws ssm put-parameter --name $P/ANTHROPIC_API_KEY --type SecureString --value 'sk-ant-…'   # only with askEnabled
   ```
   Every parameter under the path becomes a property with the same name (`api/.../SsmParameters.java`). After
   changing one, redeploy: SnapStart captures them in the snapshot.
3. **DNS.** The stack creates the apex `A`/`AAAA` alias records in the existing hosted zone. If the apex still has
   records pointing elsewhere, delete those first: CloudFormation won't overwrite them, and the site is offline
   between the delete and the deploy.
4. **Bootstrap and first deploy**, from the repo root. By default the bootstrap gives CloudFormation
   `AdministratorAccess`, and the CI role can deploy through it, which would make that role an account administrator.
   Bootstrap with the least-privilege policy in `infra/bootstrap/cfn-exec-policy.json` instead: it covers the services
   these stacks use, lets IAM touch only the project's own roles (`Nimbos-*`, `nimbos-github-deploy`) and the GitHub
   OIDC provider, and denies creating users, access keys and groups. It narrows what a compromised deploy can do; it
   doesn't make it harmless (a project role's inline policy can still be widened). If a deploy fails on a missing
   permission, add that action to the policy rather than going back to AdministratorAccess.
   ```sh
   aws iam create-policy --policy-name NimbosCfnExec --policy-document file://infra/bootstrap/cfn-exec-policy.json
   for r in sa-east-1 us-east-1; do
     npx -w infra cdk bootstrap aws://ACCOUNT_ID/$r --cloudformation-execution-policies arn:aws:iam::ACCOUNT_ID:policy/NimbosCfnExec
   done
   (cd api && ./gradlew lambdaZip) && npm run build
   npm run deploy -w infra -- -c githubRepo=OWNER/REPO -c alertEmail=you@example.com
   npm run publish-site -w infra
   ```
   `githubRepo` adds the role CI deploys with. Its ARN is the `Nimbos-GithubDeploy.RoleArn` output; set it as the
   repository variable `AWS_DEPLOY_ROLE_ARN`. Commit `infra/cdk.context.json` (the cached hosted-zone lookup) so CI
   can synth without lookups. Confirm the SNS subscription email that `alertEmail` receives, or the kill-switch
   notices never arrive.
5. **GitHub repository settings** (the code can't set these):
   - *Environments → production*: deployment branches = `main` only. The deploy role trusts this environment, so
     without the rule any branch whose workflow names it could deploy. Add yourself as required reviewer if you want
     to approve each deploy.
   - *Secrets and variables → Actions*: secret `ALERT_EMAIL`; variables `AWS_DEPLOY_ROLE_ARN` and, once Resend gives
     it, `RESEND_DKIM` (the `p=…` DKIM value; see step 7).
   - *Settings → Actions → General*: workflow permissions "Read repository contents"; don't let Actions create or
     approve pull requests; require approval for workflows from outside collaborators.
   - *Rules → Rulesets* on `main`: require a pull request, the CI and CodeQL checks, signed commits and linear history;
     block force pushes and deletion.
   - *Security*: private vulnerability reporting, Dependabot alerts, secret scanning and push protection on.
6. **CloudFront Free plan and its WAF** (console only; CloudFormation can't do it). Open the distribution and choose
   *Manage plan* → *Free*, then attach the `nimbos.solutions` hosted zone so the plan covers Route 53. Subscribing
   creates a WAF web ACL, at no cost:
   - put its ARN in `cdk.json` as `"webAclArn"` (without it, the next deploy would try to detach the ACL, which the plan
     doesn't allow; synth warns while it's missing);
   - add the API's rules: `npm run waf-rules -w infra` shows the change, `npm run waf-rules -w infra -- --apply` makes
     it. It only touches rules named `nimbos-*`, so the plan's own rules stay, and it is safe to run again. If AWS
     refuses because the plan's rule limit is reached, the API's own limits and the kill switch still apply.
7. **Email authentication.** The stack publishes CAA (only Amazon may issue certificates), SPF `-all` on the apex and
   DMARC `p=reject`: nobody can send mail as `@nimbos.solutions` unless it carries the domain's DKIM signature. Verify
   the domain in Resend, then deploy with `-c resendDkim='p=…'` (and `-c resendRegion=…` if Resend shows another
   region than us-east-1), or set the `RESEND_DKIM` variable for CI: that adds Resend's DKIM, bounce MX and SPF
   records. Until then, Resend can't send from the domain (it couldn't before either, without DKIM). DNSSEC is not
   enabled: it needs a KMS key, which costs US$ 1 a month.
8. **Verify, then tear down the old hosting**: the Vercel project, the Fly.io app and the Upstash database.
   ```sh
   curl -sI https://nimbos.solutions/about | grep -i -E 'link|vary'
   curl -s -H 'Accept: text/markdown' https://nimbos.solutions/about | head -3
   curl -s https://nimbos.solutions/api/health
   curl -s -o /dev/null -w '%{http_code}\n' "$(aws cloudformation describe-stacks --stack-name Nimbos-Site \
     --query "Stacks[0].Outputs[?OutputKey=='FunctionUrl'].OutputValue" --output text)api/resume.json"   # 403
   ```

## Day to day

- **Deploy.** Push to `main`: CI tests, builds the Lambda zip and the site, runs `cdk deploy`, uploads the site and
  invalidates CloudFront. To deploy by hand, run `npm run deploy` from the repo root.
- **Usage.** CloudWatch Logs Insights on `/aws/lambda/nimbos-api`:
  `filter @message like /mcp_call/ | parse @message "tool=*" as tool | stats count() by tool`.
  For page traffic, use CloudFront's built-in reports.
- **Kill switch tripped** (an email from the `nimbos API kill switch` topic, and the API answers 429). Check the
  invocations in CloudWatch, then turn the API back on:
  `aws lambda delete-function-concurrency --function-name <ApiFunctionName output>` (or
  `put-function-concurrency --reserved-concurrent-executions N` if you use `reservedConcurrency`).
- **Rotating `APP_SECRET`.** Copy the current value to `APP_SECRET_PREVIOUS`, put a new `APP_SECRET`, and deploy:
  the API accepts both while CloudFront picks up the new header. On the next deploy, delete `APP_SECRET_PREVIOUS`.
  Rotating also invalidates pending newsletter links and OAuth client ids (clients register again on their own).
- **Rolling back the site.** The bucket is versioned (30 days): restore earlier object versions, then invalidate.
- **Clean-up.** Each deploy publishes a Lambda version (about 100 MB; 75 GB of code storage is free), and the CDK
  asset bucket keeps old zips. Run `npx -w infra cdk gc` occasionally.

## Trade-offs to know

- **Cold starts.** The first request after a quiet spell restores a SnapStart snapshot instead of booting Spring.
  That is much faster than a plain JVM start, but it is not instant. MCP clients retry, and the site doesn't need
  the API to render.
- **Rate limiting.** The WAF counts per IP across the whole distribution, and its blocks cost nothing; it can't read
  every MCP body or return a custom 429 on the Free plan (blocked requests get 403, rendered as the 404 page).
  Bucket4j, behind it, keeps buckets per Lambda instance, so a client spread across N instances gets up to N times its
  quota; the per-instance ceilings on writes and Ask Natan, reserved concurrency and the kill switch bound the total.
  Requests the API itself rejects still invoke the Lambda (cheaply): that is what the kill switch budgets for.
- **The kill switch trades availability for cost.** Someone who floods the API on purpose can switch it off until you
  turn it back on. The static site, CVs and Markdown twins keep working; the contact form, newsletter and MCP server
  don't.
- **IPv4 only.** The distribution doesn't serve IPv6, because one IPv6 subscriber owns 2^64 addresses. IPv6-only
  visitors still get in through their carrier's NAT64.
- **No state means no counters.** Blog views and likes and the live MCP counters on `/connect` are gone. Idempotency
  relies on Resend's 24-hour key store, and Ask Natan's spend cap is a monthly limit on the Anthropic Console.
- **One domain per Free plan.** Only the apex is served; `www` isn't configured.
