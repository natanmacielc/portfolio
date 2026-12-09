# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately, through GitHub: **Security → Report a vulnerability** on this repository
(private vulnerability reporting). Do not open a public issue or pull request for a security problem.

Include what you found, where (URL, endpoint or file), and how to reproduce it. I aim to acknowledge reports within
3 business days and to keep you posted until the issue is fixed. Credit is given in the fix unless you prefer otherwise.

## Scope

In scope: the code in this repository and what it runs at `https://natancavalcanti.dev`, including `/api/*`, `/api/mcp`
and `/oauth/*`.

Out of scope: volumetric denial of service (the API switches itself off past a request budget by design),
social engineering, findings that need a compromised device or account, and reports from automated scanners
without a demonstrated impact.

## By design (please don't report these)

- **No authentication on the API or the MCP server.** Everything they return is public: résumé, services,
  availability, the contact e-mail. The one side effect, `book_intro` over MCP and `POST /api/hire`, sends a single
  e-mail to the owner: it is limited per client and per instance, refused from other sites' pages (Origin check), and
  idempotent. MCP requests the limiter can't read (a charset other than UTF-8, a body that isn't JSON) are refused,
  not passed on.
- **The OAuth endpoints are a compatibility shim** for MCP clients that require OAuth: every client is approved
  automatically, PKCE is not verified, and the token grants nothing an anonymous caller doesn't already get.
- **CORS `*`** on the public API, without credentials.
- **The API can be switched off by a flood**: past a request budget it stops answering (429) until the owner turns it
  back on, so a flood costs availability, not money. The static site stays up.

What protects the rest: CloudFront is the only way in (the function URL refuses requests without its secret header),
WAF and in-app rate limits, problem+json errors without internals, no personal data in logs, and a pipeline with
actions pinned by commit, secret, dependency, jar and CodeQL scanning, a read-only CI token, and AWS credentials only
for the approved deploy job, scoped to this project's resources. Details: `docs/ci-cd-review.md`.

## Testing

Test only against your own requests and data. Do not send briefs, newsletter sign-ups or MCP `book_intro` calls in
bulk: each one emails a real person.
