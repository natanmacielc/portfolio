# Domain: natancavalcanti.dev

Decided 2026-12-09. Launched the same day: first deploy through CI, `npm run smoke` green, the stack's email DNS (CAA,
SPF, DMARC) and Resend's records live, scheduled smoke on (`SMOKE_SCHEDULED=true`).

## Decision

- The site launches on **natancavalcanti.dev**. The domain is registered in Route 53, which created its hosted zone
  `Z02235331E7HJQH4HVWHZ`.
- **nimbos.solutions belongs to Nimbos Solutions**, Natan's company: products ship under it, not under Natan as a
  person. The portfolio is personal, so it gets the personal domain. The company's zone, the old Angular site on its
  apex, the old `api.nimbos.solutions` and the products on its subdomains stay as they are.
- As of 2026-12-09, nothing from this repository had been deployed to AWS: no `Nimbos-*` stacks, no `nimbos`
  bootstrap, no SSM parameters, no CI role. This is a change of target before the first deploy, not a migration.
  There are no redirects, no cutover and no MCP clients to move.

## What changed

- **Infra:** `cdk.json` (domain and zone), the deploy policy's Route 53 scope (`bootstrap/cfn-exec-policy.json`), and
  `infra/README.md`. Its cutover section is replaced by a "nimbos.solutions" section.
- **API:** `app.site-url`, the mail sender (`hello@natancavalcanti.dev`), problem `type` URIs, the MCP server name
  (`dev.natancavalcanti.portfolio`) and copy (Ask Natan prompt, newsletter, OpenAPI description, OriginGuard).
- **Web:** the site and MCP URLs, `did:web` and `urn:air` identifiers, the header wordmark, the OG card, the boot,
  terminal and 404 text, the PWA short name. The JSON-LD `Organization` "Nimbos" is gone: the Person publishes the
  site and the posts.
- **CV PDFs** regenerated (`npm run cv -w web`).
- **Content (EN and PT):** resume links, FAQ, the schema `$id`, the agent-ready-portfolio case, and the MCP post.
- `scripts/pii-guard.mjs` accepts addresses at both domains.

## Kept on purpose

- **Internal names:** the Java package `solutions.nimbos.portfolio`, the `Nimbos-*` stacks, bootstrap qualifier
  `nimbos`, SSM `/nimbos/api/`, log group `/aws/lambda/nimbos-api`, the WAF rule prefix `nimbos-`, and the
  `nimbos:boot`/`nimbos:ask` browser keys. Visitors never see them. AWS names are free to change until the first
  deploy and expensive after it.
- `docs/qa-report.md` and the dated findings in `docs/ci-cd-review.md` describe what was true at the time.

## Still to do

1. **LinkedIn:** the website link.
2. Done on 2026-12-09: CloudFront Free plan and its WAF (one per-IP rate rule: the plan allows no match statements),
   Resend verified, Search Console (its token sits in the stack's apex TXT record), the GitHub repo homepage and
   profile website, and the MCP Registry entry `io.github.natanmacielc/portfolio`. To publish a new version:
   `mcp-publisher login github && mcp-publisher publish` with the manifest the site serves at
   `/.well-known/mcp/server.json`; the login's token lasts minutes, so publish right after it.
3. **Nimbos Solutions on the site, when there's a product:** the founder role in the resume and the product's case,
   through `/update-career`. A JSON-LD `Organization` with `url: https://nimbos.solutions` and the Person as
   `founder` would link the two.
4. **nimbos.solutions apex:** keeps the old site until the company has its own page. A redirect here instead needs
   its own distribution (see the next section).

## Constraints found along the way

- [CloudFront flat-rate plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html):
  each plan covers one distribution with at most one apex domain, and an account gets three Free plans. Functions
  and WAF web ACLs tied to one plan's distribution can't be used by another. So nimbos.solutions can't share this
  distribution.
- The nimbos.solutions zone already has MX, SPF, DMARC and SES DKIM records. This stack's SPF `-all` and DMARC
  `p=reject` would have collided with them (CloudFormation won't overwrite records), or broken that domain's mail.
  The new zone was empty, so there's no conflict there.
