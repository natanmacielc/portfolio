# CLAUDE.md

## Visão geral
Portfólio "agent-ready" (natancavalcanti.dev) para humanos e agentes de IA: site estático Astro + Svelte e uma API
Spring Boot que expõe servidor MCP stateless (`/api/mcp`), REST (`/api/*`), hire idempotente via Resend, newsletter
e "Ask Natan" (RAG BM25 + Claude, desligado por feature flag). Site e API leem a mesma pasta `content/`.
Roda na AWS (S3 + CloudFront + Lambda com SnapStart), sem banco de dados. Infra em CDK.

## Mapa do projeto
- `content/` → fonte única de verdade (EN + PT): `profile/*.json`, `work/{en,pt}/*.md`, `blog/{en,pt}/*.mdx`,
  `evals/ask.json`, `schema/` (JSON Schema + `validate.mjs`). Manter `en` e `pt` em sincronia (CI checa).
- `api/` → Spring Boot 4.2, Java 25, Spring AI 2.1, Gradle Kotlin DSL (módulo único `portfolio-api`).
  Pacote raiz `api/src/main/java/solutions/nimbos/portfolio/`:
  - raiz → `PortfolioApplication`, `AppProperties` (`app.*`), `Keys` (HMAC), `SsmParameters` (segredos do SSM), `ResendApi`, `ProductionChecks`
  - `ask/` → Ask Natan: `Corpus` (BM25), `Prompts`, `AskService`, `ClaudeAnswerModel` (SDK Anthropic, citations nativas); só carrega com `ASK_ENABLED=true`; grounding, evals e rollout em `docs/ask-natan.md`
  - `hire/` → `POST /api/hire` idempotente (`Idempotency-Key` → Resend), `Mailer`
  - `mcp/` → `PortfolioMcp`: tools `get_resume`, `get_services`, `check_availability`, `book_intro`; resources; prompt;
    casos adversariais catalogados em `content/evals/mcp.json`, eval de agente opt-in em `docs/mcp-adversarial.md`
  - `holodeck/` → Holodeck (ITEM-0009): `SceneOps` (tool calls validadas contra `content/holodeck/scene.schema.json`),
    `HolodeckAgent` (loop de tools), `SelfCheck` (visão, saída com schema); só carrega com `HOLODECK_ENABLED=true` e usa
    só `HOLODECK_API_KEY` (workspace próprio, sem fallback); `HolodeckService` (sessões assinadas, 8 rodadas, teto diário
    via `SessionStore` em S3), `PublicFilter`, `HolodeckStats`, `ShareLinks` (links de compartilhamento assinados com
    `HOLODECK_SHARE_KEY`, ES256, verificados no navegador); kill test, evals e go-live em `docs/holodeck.md`
  - `newsletter/` → double opt-in via Resend audience
  - `oauth/` → shim OAuth auto-aprovado para clientes MCP
  - `github/` → stats do GitHub · `content/` → `ContentService` (lê `content/` copiado para o classpath)
  - `web/` → `RateLimitFilter` (Bucket4j), `GlobalLimits`, `OriginGuard`, `ApiException`/`Problems`/`ProblemHandler` (RFC 9457), `WebConfig`
  - Config: `api/src/main/resources/application.yml` · Lambda: `api/src/lambda/run.sh`
- `web/` → Astro 7 estático + ilhas Svelte 5. `src/pages/[...locale]/` (páginas EN/PT), `src/pages/*.ts` (llms.txt,
  feeds, `.well-known`, OG images), `src/components/{sections,widgets,fx,layout}`, `src/lib/` (content, seo, webmcp,
  i18n), `e2e/` (Playwright; `e2e/serve.mjs` serve `dist/` com as CloudFront Functions reais).
- `infra/` → AWS CDK TS: `lib/site-stack.ts` (principal), `certificate-stack.ts`, `github-deploy-stack.ts`;
  `edge/` (CloudFront Functions), `scripts/` (publish-site, waf-rules), `test/*.test.mjs`.
- `.github/workflows/ci.yml` → content · security (gitleaks, zizmor) · dependency-review · web (check, build, cv,
  e2e) → lighthouse · api (`test lambdaZip`, Grype) → infra → deploy (main, aprovação manual, smoke + rollback do
  alias). `smoke.yml` (agendado), `codeql.yml`. Decisões e riscos: `docs/ci-cd-review.md`.
- `scripts/` → `pii-guard`, `content-diff`, `content-guard` (escopo da skill), `smoke` (pós-deploy, só leitura),
  `github-settings.sh` (configurações do repo; só roda com pedido explícito); testes em `scripts/test/`.
- `.claude/skills/update-career` (atualizar carreira em `content/`) e `.claude/agents/career-reviewer` (revisor
  somente leitura).

## Comandos (sempre silenciosos e filtrados)
API (rodar de `api/`):
- Uma classe: `./gradlew -q test --tests '*ReplyToTest' 2>&1 | tail -n 60`
- Um método: `./gradlew -q test --tests '*ReplyToTest.nomeDoMetodo' 2>&1 | tail -n 60`
- Pacote: `./gradlew -q test --tests 'solutions.nimbos.portfolio.ask.*' 2>&1 | tail -n 60`
- Módulo inteiro (só se eu pedir): `./gradlew test 2>&1 | grep -E "FAILED|tests completed|Caused by|BUILD" | head -n 40`
- Compilar: `./gradlew -q compileJava compileTestJava 2>&1 | grep -E "error|warning" | head -n 40`
- Relatório de falha detalhado: `api/build/test-results/test/TEST-*.xml` (grep, não ler inteiro)

Web:
- Tipos: `npm run check -w web 2>&1 | grep -E "error|warning|Result" | head -n 40`
- Build: `npm run build -w web 2>&1 | tail -n 20` (~40 s)
- E2E de uma spec (exige `web/dist` buildado): `npm run test:e2e -w web -- e2e/csp.spec.ts --reporter=line 2>&1 | tail -n 40`
- E2E de um teste: `npm run test:e2e -w web -- e2e/site.spec.ts -g "nome do teste" --reporter=line 2>&1 | tail -n 40`
- Projetos Playwright: `mobile-chromium` (Pixel 7) e `desktop-chromium`; escolher com `--project=mobile-chromium`. Os
  specs antigos só rodam no desktop; `layout`, `interactions` e `a11y` rodam também no mobile. `layout` e `a11y` usam
  animações reduzidas (rápido e estável); WebKit (iPhone) só no smoke de produção.
- Layout de toda página × tamanhos reais (fora da tela, sob o cabeçalho fixo, erros de console/CSP/rede):
  `npm run test:e2e -w web -- e2e/layout.spec.ts --project=mobile-chromium --reporter=line 2>&1 | tail -n 40`
- Smoke com navegador contra a produção (só leitura; recusa qualquer chamada à API que não seja GET):
  `npm run smoke:browser 2>&1 | tail -n 40`

Infra e conteúdo:
- Teste de um arquivo: `node --test infra/test/edge.test.mjs 2>&1 | tail -n 40`
- Typecheck: `npm run typecheck -w infra 2>&1 | head -n 40`
- Conteúdo (schema, paridade EN/PT, datas, PII): `npm run content:check 2>&1 | grep -E "✗|✓ no phone" | head -n 40`
- Diff semântico do conteúdo vs main: `npm run content:diff` · escopo de branch `content/*`: `npm run content:scope`
- Testes dos scripts: `npm run test:scripts 2>&1 | grep -E "^not ok|^# (pass|fail)"`
- Contrato MCP: `./gradlew -q test --tests '*McpContractTest'`; mudança intencional: `-Pmcp.contract.update=true`
- Suíte adversarial MCP (offline): `./gradlew -q test --tests 'solutions.nimbos.portfolio.mcp.*' 2>&1 | tail -n 60`
- Holodeck (offline, modelo roteirizado): `./gradlew -q test --tests 'solutions.nimbos.portfolio.holodeck.*' 2>&1 | tail -n 60`; renderizador: `npm run test:e2e -w web -- e2e/holodeck.spec.ts --reporter=line`
  (`holodeck.spec.ts` lê `PUBLIC_HOLODECK_ENABLED` na hora do teste, não do build: rode com o mesmo valor usado no
  build, ex. `PUBLIC_HOLODECK_ENABLED=true` nos dois; o CI já faz isso)
- Smoke contra produção (só leitura): `npm run smoke 2>&1 | tail -n 20`

Nunca rodar sem pedido explícito: `ASK_EVAL=1 ... AskLiveEval`, `MCP_AGENT_EVAL=1 ... McpAgentLiveEval` e
`HOLODECK_EVAL=1 ... HolodeckKillTest` / `HolodeckAdversarialEval` (custam dinheiro), `npm run deploy`, `npm run publish-site`, `cdk deploy`,
`npm run deploy:github-role`, `npm run cv -w web` (reescreve PDFs versionados), `scripts/github-settings.sh` (altera o
repo no GitHub), qualquer comando `aws` que escreva.

## Regras de trabalho para o Claude
- Nunca rodar a suíte completa de testes sem eu pedir; rodar só os testes afetados.
- Sempre filtrar saída de build e teste (`-q`, `tail`, `grep`). Se um teste falhar, mostrar só a asserção e as
  primeiras linhas relevantes do stack trace.
- Não ler arquivos inteiros quando `grep -n` + leitura de faixa de linhas resolver.
- Revisões partem do diff: `git diff main...HEAD --stat` primeiro, depois o diff por arquivo; não ler módulos inteiros.
- Não alterar comportamento ao refatorar, documentar ou revisar, a menos que eu peça.
- Antes de tarefas grandes, propor um plano curto.
- Mudou `content/`? Usar a skill `/update-career`, ou atualizar EN e PT juntos e rodar `npm run content:check`.

## Arquivos grandes (ler só por faixas / grep)
- `package-lock.json` (~7.2k linhas): só `grep -n`.
- `docs/qa-report.md` (~465), `api/src/test/.../ApiIntegrationTest.java` (~380), `content/profile/resume*.json` (~330),
  `web/src/styles/global.css` (~320), `ask/Corpus.java`, `web/RateLimitFilter.java`, `infra/lib/site-stack.ts` (~250-270).
- Binários: `web/public/*.pdf`, `*.png`, `api/gradle/wrapper/gradle-wrapper.jar` — não abrir.
- Gerados (nunca ler): `node_modules/`, `infra/cdk.out/`, `api/build/`, `api/.gradle/`, `web/dist/`, `web/.astro/`,
  `web/test-results/`, `web/playwright-report/`.

## Convenções
- Java: injeção por construtor, `record` para DTOs, Javadoc curto explicando o "porquê"; código compacto (one-liners).
- Erros: lançar `ApiException.badRequest/conflict/...` → sempre `application/problem+json` (RFC 9457); não criar outro formato.
- Logging: SLF4J `LoggerFactory`; linhas `chave=valor` com prefixo de evento (`mcp_call tool=…`, `ask_answer …`) para
  CloudWatch Logs Insights. Nunca logar segredos ou dados pessoais.
- Config: propriedades em `app.*` via `AppProperties`, sempre com env var e default seguro em `application.yml`.
- Testes: JUnit 5 + `@SpringBootTest` em porta real + AssertJ; sem Mockito — fakes via `@TestConfiguration` + `@Primary`.
- Web: TypeScript estrito, i18n via `src/i18n/ui.ts`; scripts inline afetam o CSP (checado em `e2e/csp.spec.ts`).
- Regras de layout dos testes (`web/e2e/lib/invariants.ts`): nada pode sair da tela na horizontal (`body` corta o
  excesso, então o teste mede cada elemento), e o primeiro conteúdo da página começa abaixo do cabeçalho fixo. Efeito
  decorativo que sangra de propósito leva `data-allow-offscreen`. Área com rolagem própria funciona com o Lenis
  (`allowNestedScroll`); com o Lenis parado (menu aberto), use `data-lenis-prevent`. CSS nunca inline
  (`inlineStylesheets: 'never'`): o CSP da primeira página vale nas navegações do ClientRouter.
- Segurança: nenhum dado pessoal (e-mail, telefone) no repositório; actions do CI fixadas por SHA.
