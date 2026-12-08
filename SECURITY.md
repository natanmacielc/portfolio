# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately, through GitHub: **Security → Report a vulnerability** on this repository
(private vulnerability reporting). Do not open a public issue or pull request for a security problem.

Include what you found, where (URL, endpoint or file), and how to reproduce it. I aim to acknowledge reports within
3 business days and to keep you posted until the issue is fixed. Credit is given in the fix unless you prefer otherwise.

## Scope

In scope: the code in this repository and what it runs at `https://nimbos.solutions`, including `/api/*`, `/api/mcp`
and `/oauth/*`.

Out of scope: volumetric denial of service (the API switches itself off past a request budget by design),
social engineering, findings that need a compromised device or account, and reports from automated scanners
without a demonstrated impact.

## Testing

Test only against your own requests and data. Do not send briefs, newsletter sign-ups or MCP `book_intro` calls in
bulk: each one emails a real person.
