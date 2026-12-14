# natancavalcanti.dev — Natan Cavalcanti's agent-ready portfolio

A portfolio for humans and AI agents: an Astro + Svelte + WebGL site, plus a Spring Boot (Java 25)
service that serves the public MCP server and REST API. Both read the same `content/` folder, so the
website, `llms-full.txt`, `/api/resume.json`, and the MCP `get_resume` tool can't drift apart.
It runs on AWS for $0 a month, with no database: S3 + CloudFront for the site, Lambda for the API
(see [infra/README.md](infra/README.md)).

```
content/   single source of truth: profile JSON (EN + PT), case studies, blog (MDX), JSON Schema
web/       Astro 7 static site, Svelte 5 islands, GSAP/Lenis motion, WebGL shaders, agent surfaces
api/       Spring Boot 4.2 + Spring AI 2.1 MCP server (stateless), REST API, Bucket4j, Resend
infra/     AWS CDK (TypeScript): CloudFront + S3 + Lambda + Route 53, and the CloudFront Functions in infra/edge
```

## Run it locally

Node 22.23.4 or newer (`nvm install 22`; Astro 7.4 requires it) and Java 25 (Gradle downloads it if missing).

```sh
npm install
npm run dev                         # site at http://localhost:4321 (stop: cd web && npx astro dev stop)
cd api && ./gradlew bootRun         # API at http://localhost:8080 (mail logged, no secrets needed)
```

The site's dev server proxies `/api/*` to `API_ORIGIN` (default `http://localhost:8080`).
Gradle downloads a Java 25 toolchain automatically if one isn't installed.

| Check | Command |
|---|---|
| Content schema | `node content/schema/validate.mjs` |
| Types | `npm run check` |
| Build | `npm run build` (≈40 s, mostly OG images) |
| E2E | `npm run test:e2e -w web` (uses local Chrome; CI uses Chromium). The server runs the real CloudFront Functions, so routing is tested too |
| CV PDFs | `npm run cv -w web`: prints `/resume` and `/pt/resume` to `web/public/cv.pdf` and `cv-pt.pdf` (2 pages each, A4); fails if a phone number appears |
| API tests | `cd api && ./gradlew test` |
| Lambda package | `cd api && ./gradlew lambdaZip` → `api/build/dist/lambda.zip` |
| Infra | `npm test -w infra` (edge functions) · `npm run typecheck -w infra` · `npx -w infra cdk synth` |
| MCP by hand | `npx @modelcontextprotocol/inspector` → `http://localhost:8080/api/mcp` |

## How the pieces fit

- **Edge routing.** Two CloudFront Functions (`infra/edge/`) do what a web server would:
  clean URLs (`/about` → `/about/index.html`), `Accept: text/markdown` → the page's Markdown twin,
  `curl`/`wget`/HTTPie → the plain-text resume, and the discovery headers (`Link`, `Vary`, CORS).
  CloudFront sends `/api/*`, `/oauth/*`, `/openapi.json` and the OAuth discovery paths to the Lambda.
- **MCP** (`api/.../mcp/PortfolioMcp.java`): stateless Streamable HTTP at `/api/mcp`, no auth and no sessions,
  so any Lambda instance answers any request.
  - Tools: `get_resume`, `get_services`, `check_availability`, `book_intro`, each with MCP tool annotations.
  - Resources: `resume://en`, `resume://pt`. Prompt: `evaluate-fit`.
  - Each tool call writes one `mcp_call tool=…` log line; usage is read in CloudWatch Logs Insights.
- **Hire API, idempotent without a database.** `POST /api/hire` with an `Idempotency-Key` header.
  - The key goes to Resend, which keeps it 24 h: the same key and message are delivered once, and the brief id
    is derived from the key, so a retry gets the same response.
  - Reusing a key with a different body returns 422; a key still in flight returns 409.
  - `book_intro` derives its key from the brief, so it is idempotent as well.
- **Errors and limits.**
  - Every error is RFC 9457 `application/problem+json`.
  - At the edge, a per-IP rate-based rule in the WAF web ACL that the CloudFront Free plan includes at no cost
    (`infra/scripts/waf-rules.mjs`). Behind it, Bucket4j keeps per-instance buckets keyed on `X-Viewer-Address` (set by a CloudFront
    Function, so clients can't forge it; IPv6 clients by /64) and sends IETF `RateLimit` / `RateLimit-Policy` headers
    (writes, including MCP `book_intro`: 5/hour; reads and MCP: 120/min). Writes and Ask Natan also have a ceiling
    per instance shared by every client, and MCP bodies are capped at 64 KB.
  - A kill switch (CloudWatch alarms → a small Lambda) sets the API's concurrency to 0 past an invocation budget, so a
    flood can switch the API off but can't run up a bill (see infra/README.md).
  - The function URL refuses anything without CloudFront's `X-Origin-Verify` header, so the limits can't be bypassed.
  - The endpoints that send email or spend money only accept browser calls from the site itself (CORS); the newsletter
    uses double opt-in; the site ships a hash-based Content-Security-Policy (tested by `web/e2e/csp.spec.ts`).
  - Security reports: see [SECURITY.md](SECURITY.md).
- **Discovery.**
  - `/llms.txt`, `/llms-full.txt`, `/AGENTS.md`, `/ai-index.json`, `/docs.json`.
  - `/.well-known/{api-catalog, ard.json, ai-catalog.json, mcp/server.json, mcp/server-card.json, agent-skills/…}`.
  - Markdown twins at `/<page>.md`, JSON-LD, hreflang, and per-page OG images generated at build time.
- **WebMCP.** `web/src/lib/webmcp.ts` registers browser-side tools via `navigator.modelContext`.

## Deploy

Everything is in AWS CDK; [infra/README.md](infra/README.md) has the one-time setup (SSM parameters, CDK bootstrap,
the CloudFront Free plan) and the cost breakdown. After that:

- **CI** (`.github/workflows/ci.yml`) runs on every pull request: content checks (schema, EN/PT parity, dates, no
  phone numbers), secret and workflow scanning, dependency review, the site's type check, build, end-to-end tests
  and Lighthouse, the API's tests (including the MCP contract in `api/src/test/resources/mcp-contract.json`) and a
  vulnerability scan of its jar, and the infrastructure's tests and synth. All of them must pass to merge.
- **Deploy**: merging into `main` runs the same jobs, then waits for the owner's approval on the `production`
  environment. It deploys with short-lived AWS credentials (GitHub OIDC, no keys), smoke-tests the API and the MCP
  server before publishing the site (rolling the API back by itself if they fail), and smoke-tests the site after.
  Rolling back by hand: [infra/README.md#rolling-back](infra/README.md#rolling-back).
- **By hand**, with your own credentials:

```sh
(cd api && ./gradlew lambdaZip) && npm run build && npm run deploy   # cdk deploy + upload the site + invalidate
npm run smoke -- --commit "$(git rev-parse HEAD)"                       # the deploy's checks, from your machine
```

Why the pipeline looks like this, and what is left to do: [docs/ci-cd-review.md](docs/ci-cd-review.md).

**MCP Registry.** After the first deploy: `mcp-publisher login github && mcp-publisher publish`, using the manifest
served at `/.well-known/mcp/server.json` (name `io.github.natanmacielc/portfolio`).

**Check production:** `curl https://natancavalcanti.dev`, `curl -H 'Accept: text/markdown' https://natancavalcanti.dev/about`,
and `claude mcp add --transport http natan https://natancavalcanti.dev/api/mcp`.

## Assets to supply

- Audio tracks in `web/src/lib/audio/tracks.ts`. Until then, the player uses its built-in generative synth.

## Ask Natan (local only until phase 3)

Ask Natan answers visitors' questions about Natan from this site's own content (resume, case studies, blog), streamed
from the Claude API. It is **off by default** in two places, and phase 1 deploys with both off:

| Switch | Where | Off means |
| --- | --- | --- |
| `ASK_ENABLED` | API environment (`-c askEnabled=true` in CDK) | none of its beans load; `/api/ask` doesn't exist |
| `PUBLIC_ASK_ENABLED` | site build (`web/.env`) | no chat button, no "Ask my AI" CTA, no widget script on any page |

Run it locally:

```bash
brew install anthropics/tap/ant && ant auth login   # or export ANTHROPIC_API_KEY=... (a Console key)
cd api && ASK_ENABLED=true ./gradlew bootRun         # optional: ASK_MODEL=claude-haiku-5-5
cp web/.env.example web/.env                         # then set PUBLIC_ASK_ENABLED=true
npm run dev                                          # /api is proxied to localhost:8080
```

How it works (`api/src/main/java/.../ask/`):
- Retrieval: `Corpus` cuts `content/` into passages per language and ranks them with BM25 (no embedding model needed).
- Prompt: a fixed system prompt per language (cached), plus the top passages as numbered sources; the model must cite them.
  Questions outside Natan's profile, prompt-injection attempts and salary questions are declined.
- Limits: 10 questions per hour per visitor. The API keeps no spend counter: set a monthly spend limit on the
  Anthropic Console, and Lambda reserved concurrency bounds how many answers run at once.
- Cost and latency: every answer's `done` event carries its cost, and an `ask_answer …` log line records tokens,
  cost and latency for CloudWatch Logs Insights.

Evals (`content/evals/ask.json`, 27 recruiter-style questions):
- `./gradlew test` checks offline that retrieval finds the right source for each question.
- `ASK_EVAL=1 ./gradlew test --tests '*AskLiveEval*'` asks Claude for real (it costs cents), grades every answer, needs ≥90%
  to pass and writes `api/build/ask-eval.json`.

## Holodeck (off by default)

`/holodeck`: tell an agent what to build; it builds a 3D scene with six schema-checked tools, looks at a picture of its
own work, scores it and fixes what is missing. `/holodeck/control` shows what sessions cost and how often the
self-check catches a mistake. Until `holodeckEnabled` is on in `infra/cdk.json` (with `HOLODECK_API_KEY` and
`HOLODECK_SHARE_KEY` in SSM), both pages play the recorded kill-test runs. Share links to built scenes are signed by the
API and verified in the browser. Design, kill-test results, API, costs and going live: `docs/holodeck.md`.

## Editing content

Everything lives in `content/`: `profile/*.json`, `work/{en,pt}/*.md` and `blog/{en,pt}/*.mdx`. The site, the API,
the MCP server, the Markdown twins, the feeds, the CV PDFs and the agent manifests all rebuild from these files.

The usual way is the Claude Code skill: `/update-career <what changed, and the source>` (for example, a new
certification, a job change, an updated availability). It creates a `content/…` branch, edits EN and PT together,
runs the checks, has a read-only reviewer compare the change with the source, shows you the semantic diff, and
commits; it pushes and opens the pull request only when you say so. It can't touch anything outside the content
data (`scripts/content-guard.mjs` enforces that, locally and in CI), deploy, or merge.

By hand, the same checks:

```sh
npm run content:check     # schema, EN/PT parity, dates, no phone numbers or personal e-mails
npm run content:diff      # what changed, item by item, against main (CI posts this on the pull request)
npm run content:scope     # on a content/* branch: nothing outside the content data changed
```

Then: pull request → CI → merge (squash) → approve the deploy. To undo, revert the pull request.
