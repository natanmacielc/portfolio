# Infrastructure: AWS at $0 a month

Everything the site and the API need, in AWS CDK (TypeScript). There is no database or cache and no server
that is always running. The only recurring cost is the domain registration.

```
visitor / agent
   │  natancavalcanti.dev (Route 53 alias A record; IPv4 only, see Trade-offs)
   ▼
CloudFront  ── flat-rate Free plan: WAF, DDoS protection, Route 53 DNS and 5 GB of S3 included, no overage charges
   │            WAF: one per-IP rate-based rule, 2000 requests / 5 min (infra/scripts/waf-rules.mjs)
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
| CloudWatch alarms + SNS | The kill switch uses 2 alarms and, with `alertEmail`, one more watches API errors (10 are free); SNS (1M publishes and 1,000 emails free) and a 128 MB Lambda that runs only when a kill-switch alarm fires. |
| Resend (outside AWS) | 3,000 emails a month on the free plan. |

What stays outside AWS's free allowances, and how it is bounded:
- **Lambda beyond the free tier.** It is billed, but only after 1M requests a month. Three layers keep it there:
  - **A WAF rate-based rule** at the edge, in the web ACL the Free plan includes: 2000 requests per 5 minutes per IP
    across the whole distribution (`npm run waf-rules -w infra`), a flood guard. The Free plan allows no match
    statements, so it can't single out `/api/*`. Blocked requests never reach the Lambda and count toward nothing.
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
   aws ssm put-parameter --name $P/HOLODECK_API_KEY --type SecureString --value 'sk-ant-…'    # only with holodeckEnabled: its own workspace, hard limit set first
   node scripts/holodeck-share-key.mjs   # only with holodeckEnabled: prints the put-parameter for HOLODECK_SHARE_KEY
   ```
   Every parameter under the path becomes a property with the same name (`api/.../SsmParameters.java`). After
   changing one, redeploy: SnapStart captures them in the snapshot.
3. **DNS.** The domain is registered in Route 53, which created its hosted zone (`hostedZoneId` in `cdk.json`, so
   synth needs no lookup). The zone holds only NS and SOA, so the first deploy has nothing to take over: it creates
   the apex `A` alias and the mail records below. CloudFormation won't overwrite a record that already exists, so
   records added by hand at the apex, `_dmarc` or `send` would make a deploy fail.
4. **Bootstrap**, once per region, with admin credentials. The account is shared with other projects, whose CDK
   bootstrap (`CDKToolkit`, qualifier `hnb659fds`) gives CloudFormation `AdministratorAccess`. This project gets its
   own bootstrap instead (qualifier `nimbos`, stack `NimbosToolkit`), whose CloudFormation role has only
   `infra/bootstrap/cfn-exec-policy.json`: S3, Lambda, logs, SNS, alarms and SSM limited to `nimbos-*`/`Nimbos-*`
   names, Route 53 changes only to this domain's own records, IAM only on `Nimbos-*` roles, and explicit denies on the
   CI role, the OIDC providers, the CDK roles, users and access keys. The shared bootstrap is not touched.
   ```sh
   ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
   aws iam create-policy --policy-name NimbosCfnExec --policy-document file://infra/bootstrap/cfn-exec-policy.json
   # later changes: aws iam create-policy-version --policy-arn arn:aws:iam::$ACCOUNT:policy/NimbosCfnExec \
   #                  --policy-document file://infra/bootstrap/cfn-exec-policy.json --set-as-default
   for r in sa-east-1 us-east-1; do
     npx -w infra cdk bootstrap aws://$ACCOUNT/$r --qualifier nimbos --toolkit-stack-name NimbosToolkit \
       --cloudformation-execution-policies arn:aws:iam::$ACCOUNT:policy/NimbosCfnExec
   done
   ```
   It narrows what a compromised deploy can do; it doesn't make it harmless: CloudFront and ACM stay account-wide
   (their create calls have no resource to scope), and a `Nimbos-*` role could still get a broad inline policy (a
   permissions boundary is the next step, see `docs/ci-cd-review.md`). If a deploy fails on a missing permission, add
   that one action, scoped, rather than going back to AdministratorAccess.
5. **The CI role**, deployed by you and never by CI (it can't change its own trust or permissions):
   ```sh
   npm run deploy:github-role -w infra            # add -c createGithubOidcProvider=true if the account has no
                                                  # token.actions.githubusercontent.com provider yet
   gh variable set AWS_DEPLOY_ROLE_ARN --body "$(aws cloudformation describe-stacks --stack-name Nimbos-GithubDeploy \
     --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text)"
   ```
   The role trusts only this repository's `production` environment (`githubRepo` in `cdk.json`). It can assume the
   `nimbos` bootstrap roles, write the site bucket, invalidate CloudFront and move the API's `live` alias (the
   automatic rollback), nothing else.
6. **GitHub repository settings**: `scripts/github-settings.sh` applies them (squash-only merges, Actions allowlist
   and SHA pinning, read-only token, secret scanning and push protection, the `production` environment with you as
   required reviewer and `main` only, and the `main` ruleset). `--check` shows the current state. Then the values the
   script must not see:
   ```sh
   gh secret set ALERT_EMAIL                       # kill switch, API errors and budget alerts
   ```
   Confirm the SNS subscription emails after the first deploy, or the alerts never arrive.
7. **First deploy, through CI.** Approve the `deploy` job of a green run on `main` (or *Re-run jobs* if it was skipped
   because `AWS_DEPLOY_ROLE_ARN` wasn't set yet). It creates everything (15–30 minutes: certificate validation and a
   new distribution), smoke-tests the API, publishes the site and smoke-tests it. Nothing else is serving the domain,
   so there is no downtime and no cutover; if it fails, CloudFormation rolls back and the domain is as it was.
8. **CloudFront Free plan and its WAF** (console only; CloudFormation can't do it). Open the distribution and choose
   *Manage plan* → *Free*, then attach the `natancavalcanti.dev` hosted zone so the plan covers Route 53. Subscribing
   creates a WAF web ACL, at no cost:
   - put its ARN in `cdk.json` as `"webAclArn"` (without it, the next deploy would try to detach the ACL, which the plan
     doesn't allow; synth warns while it's missing);
   - add the rate rule: `npm run waf-rules -w infra` shows the change, `npm run waf-rules -w infra -- --apply` makes
     it. It only touches rules named `nimbos-*`, so the plan's own rules stay, and it is safe to run again. If AWS
     refuses because the plan's rule limit is reached, the API's own limits and the kill switch still apply.
9. **Email authentication.** The stack publishes CAA (only Amazon may issue certificates), SPF `-all` on the apex and
   DMARC `p=reject`: nobody can send mail as `@natancavalcanti.dev` unless it carries the domain's DKIM signature.
   Resend's records (DKIM on `resend._domainkey`, the `send`, `rsend` and `links` CNAMEs, the apex MX) come from
   Resend's own DNS setup, not from the stack: add the domain in Resend and let it write them, then verify. The
   stack never declares them, because CloudFormation can't adopt records it didn't create. Resend's setup also
   writes a `_dmarc` record (`p=none`); delete it before the first deploy, or the stack's `Dmarc` fails to create.
   If Resend click tracking is on, check that its `links` certificate can issue under the Amazon-only CAA; turning
   tracking off avoids the question. DNSSEC is not
   enabled: it needs a KMS key, which costs US$ 1 a month.
10. **Verify.** The deploy already ran `scripts/smoke.mjs`; `npm run smoke` repeats it from your machine. By hand:
    ```sh
    curl -sI https://natancavalcanti.dev/about | grep -i -E 'link|vary'
    curl -s -H 'Accept: text/markdown' https://natancavalcanti.dev/about | head -3
    curl -s https://natancavalcanti.dev/api/health                   # {"version":"1.0.0+<commit>","status":"ok"}
    curl -s -o /dev/null -w '%{http_code}\n' "$(aws cloudformation describe-stacks --stack-name Nimbos-Site \
      --query "Stacks[0].Outputs[?OutputKey=='FunctionUrl'].OutputValue" --output text)api/resume.json"   # 403
    ```
    Then `gh variable set SMOKE_SCHEDULED --body true` turns on the smoke test every 6 hours.

## nimbos.solutions

The site used to live at `nimbos.solutions`. That domain belongs to Nimbos Solutions, Natan's company (the products
it ships live there), and none of it is managed here: its zone, the old Angular site on its apex, the old
`api.nimbos.solutions` and the products on its subdomains. Two constraints if that changes:
- **It can't be added to this distribution.** A CloudFront flat-rate plan covers one distribution with at most one
  apex domain. Redirecting `nimbos.solutions` here takes its own small distribution (a viewer-request function that
  answers 301), on a second Free plan (an account gets three) with its own WAF web ACL and functions: resources tied to
  one plan's distribution can't be shared with another.
- **Its zone already has mail records** (MX, SPF, DMARC, SES DKIM). Don't point this stack's SPF `-all` and DMARC
  `p=reject` records at it: they would fail to create, or break the mail it sends.

## Rolling back

| What broke | Automatic | By hand |
|---|---|---|
| API after a deploy | The deploy smoke-tests the API before publishing the site; on failure it points the `live` alias back at the previous version and stops. | `aws lambda list-versions-by-function --function-name <ApiFunctionName> --query 'Versions[-5:].[Version,LastModified]'`, then `aws lambda update-alias --function-name <ApiFunctionName> --name live --function-version N`. The next deploy moves it forward again. |
| Site after a deploy | The job fails, and its summary links here. | Re-run the `deploy` job of the last green run on `main` (Actions → CI → run → *Re-run jobs*, then approve): it redeploys that run's tested artifacts, API and infrastructure included. Artifacts expire after 90 days; past that, revert the commit. Single files: the bucket is versioned (30 days), so restore an earlier object version and invalidate. |
| Infrastructure | A failed CloudFormation update rolls itself back. | Revert the pull request; the next deploy applies the previous template. |
| Content | — | Revert the content pull request (one squash commit); the deploy republishes the site and the API reads the reverted files. |
| The CI role | — | `git revert` the change and `npm run deploy:github-role -w infra` (you, not CI). |

## Day to day

- **Deploy.** Merge a pull request into `main`: CI tests and builds everything, then the `deploy` job waits for your
  approval (GitHub notifies you). It deploys `Nimbos-Certificate` and `Nimbos-Site` only, smoke-tests the API (rolling
  the alias back on failure), publishes the site, waits for the CloudFront invalidation and smoke-tests the site.
  By hand, with your own credentials: `npm run deploy` from the repo root, then `npm run smoke -- --commit $(git rev-parse HEAD)`.
- **API errors** (an email from the `ApiHealth` topic: five or more Lambda errors in 5 minutes). Check
  `/aws/lambda/nimbos-api` in CloudWatch Logs; roll back the alias if the last deploy caused it (see *Rolling back*).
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
- **Clean-up.** Each deploy publishes a Lambda version (about 100 MB; 75 GB of code storage is free), and the CDK
  asset bucket keeps old zips. Run `npx -w infra cdk gc` occasionally.

## Trade-offs to know

- **Cold starts.** The first request after a quiet spell restores a SnapStart snapshot instead of booting Spring.
  That is much faster than a plain JVM start, but it is not instant. MCP clients retry, and the site doesn't need
  the API to render.
- **Rate limiting.** The WAF counts per IP across the whole distribution, and its blocks cost nothing; it can't read
  every MCP body. The Free plan accepts neither match statements nor custom responses, so its one rule covers the
  whole distribution and blocks with WAF's 403, which the distribution renders as the 404 page; per-client API
  limits, with 429 and `Retry-After`, are the app's.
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
