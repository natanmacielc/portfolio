# Relatório de QA — portfólio nimbos.solutions (site, API, MCP e conteúdo)

**Data:** 08/12/2026 · **Escopo:** monorepo `natanmacielc` (`web/` Astro 7 + Svelte 5, `api/` Spring Boot 4.2 + Spring AI MCP,
`content/`, `infra/`) · **Fonte de verdade do conteúdo:** `docs/Resume.pdf` (CV). Nas divergências com o LinkedIn
(`docs/Profile-2.pdf`), o CV prevalece.

## Como ler este relatório

- **Severidade:** 🔴 Crítica · 🟠 Alta · 🟡 Média · 🔵 Baixa.
- **Evidência:** ✅ confirmado executando (curl, JSON-RPC, Playwright, axe ou Lighthouse) · 📄 confirmado lendo o código
  (não executável localmente).
- Os IDs (`FUN-`, `CON-`, `MCP-`, `MOB-`, `NF-`) aparecem de novo na lista priorizada da seção 7.

## Ambiente e método

| Item | Detalhe |
|---|---|
| Node / Java | Node 22.23.5 (nvm) · JDK 25 (toolchain do Gradle) |
| API | `./gradlew bootRun` em `:8080`. O mailer roda em modo log, porque Resend/OWNER_EMAIL não estão configurados |
| Site | `web/dist` servido por `web/e2e/serve.mjs`, que executa as CloudFront Functions reais. Na frente, um proxy local fazia `/api`, `/oauth` e `/openapi.json` → `:8080` e injetava `X-Viewer-Address` |
| Navegadores | Google Chrome via Playwright, com emulação mobile de 360×740, 390×844 e 768×1024 e toque. WebKit: ver Limitações |
| Ferramentas | curl, scripts Python/Node, axe-core 4, Lighthouse 12 (perfil mobile) |
| Produção | `https://nimbos.solutions`, somente GETs e um POST inofensivo de diagnóstico |

**Baseline automatizado (todos passaram):** `validate.mjs` (schema), `astro check` (0 erros), `astro build` (53 páginas),
Playwright e2e (35 passaram, 1 pulado), `./gradlew test` (API) e `npm test -w infra` (edge e WAF). Ou seja, os problemas
abaixo **não são pegos pela suíte atual**. A seção 7 sugere testes para cobri-los.

---

## Resumo executivo

1. 🔴 **O site em produção não é esta aplicação.** `nimbos.solutions` serve um app Angular antigo (jun/2025). O link do CV e
   do LinkedIn leva recrutadores a esse site antigo, e `/cv.pdf`, `/llms.txt`, o MCP e a API não existem lá.
2. 🟠 **No celular, a home e o /about ficam com 504 px de largura** por causa de um chip sem quebra de linha. A página é
   reduzida (zoom-out) e o menu e o seletor de idioma ficam fora da área visível inicial.
3. 🟠 **No /about (EN e PT), a página inteira perde o `<head>`.** Um `---` sobrando no frontmatter é emitido antes de
   `<html>`. Consequências: a **CSP é ignorada** pelo navegador, e o Lighthouse não encontra o meta viewport nem a description.
4. 🟠 **O MCP devolve stack trace Java** (40 frames, versão da JVM) para JSON-RPC malformado.
5. 🟠 **Qualquer pessoa bloqueia o formulário de contato do site inteiro** com 20 POSTs inválidos por hora. O teto global é
   consumido antes da validação.
6. 🟠 Logos da home (Tokio Marine, Accenture, BV, Pontual) linkam para páginas inexistentes (404).
7. 🟠 O **PDF do CV publicado está defasado** em relação ao `resume.json`.
8. **Conteúdo:** o site é fiel ao CV em cargos, datas, empresas e métricas, sem nenhuma divergência factual. Os pontos
   fracos são de posicionamento e de afirmações sem lastro: "listado no MCP Registry", `ask_natan`, Redis, pgvector, "times
   na Europa". O LinkedIn diverge do CV em 7 pontos (seção 2.3).
9. **MCP:** os dados batem byte a byte com `content/` e não há telefone nem segredos. A validação de esquema funciona. Os
   problemas estão em erros e em idempotência.

| Categoria | 🔴 | 🟠 | 🟡 | 🔵 |
|---|---|---|---|---|
| Funcional | 1 | 3 | 6 | 4 |
| Conteúdo | — | 2 | 8 | 5 |
| MCP | — | 2 | 5 | 4 |
| Mobile / UX | — | 1 | 6 | 4 |
| Não funcional | — | 2 | 7 | 6 |

---

## 1. Funcional

### FUN-01 🔴 Produção serve outra aplicação (site antigo); API, MCP e CV inexistentes ✅
- **Local:** `https://nimbos.solutions` (CloudFront → S3). Links em `docs/Resume.pdf`, no LinkedIn e em `content/profile/resume*.json` (`links.cv`, `contact.mcp`, `contact.hire_api`).
- **Reproduzir:** `curl -sI https://nimbos.solutions/` · `curl -s -o /dev/null -w '%{http_code}' https://nimbos.solutions/cv.pdf` · `curl -X POST https://nimbos.solutions/api/mcp ...`
- **Esperado:** o site Astro deste repositório, `/cv.pdf` 200, `/api/mcp` respondendo JSON-RPC.
- **Obtido:** `<title>Nimbos</title>` / "Immersive solutions in software, technology and design" (Angular SSR, `last-modified: Mon, 02 Jun 2025`). `/cv.pdf`, `/llms.txt`, `/sitemap-index.xml`, `/.well-known/mcp/server.json`, `/api/resume.json` → **404**. `POST /api/mcp` → **403**. O 404 do S3 devolve o HTML da home e vaza `x-amz-error-code: NoSuchKey` / `x-amz-error-detail-key`.
- **Causa provável:** o repositório não tem commits, e o CI/deploy (`.github/workflows/ci.yml`) nunca rodou. O `infra/cdk.json` também não tem `webAclArn`.
- **Correção:** fazer o primeiro commit (o `.gitignore` já exclui `docs/*.pdf`, que contém o telefone) e o deploy conforme o
  `README` (`(cd api && ./gradlew lambdaZip) && npm run build && npm run deploy`). Depois, checar em produção: `curl
  https://nimbos.solutions/llms.txt`, `curl -H 'Accept: text/markdown' https://nimbos.solutions/about` e `claude mcp add
  --transport http natan https://nimbos.solutions/api/mcp`. **Até o deploy, considere tirar o link do site do CV e do LinkedIn.**

### FUN-02 🟠 Logos da home levam a 404 ✅
- **Local:** `web/src/components/sections/ClientProof.astro:11-14,34`
- **Reproduzir:** na home (EN ou PT), clicar em Tokio Marine, Accenture, Banco BV ou Pontual Systems.
- **Esperado:** um estudo de caso ou a página de portfólio. **Obtido:** `/work/tokio-marine`, `/work/accenture-bv` e `/work/pontual` → **404**. O `aria-label` ainda anuncia "(case study)".
- **Correção:**
  ```astro
  // ClientProof.astro (frontmatter) — só linka estudo de caso quando ele existe
  import { getWork } from '../../lib/content';
  const cases = new Set((await getWork(lang)).filter((w) => w.data.caseStudy).map((w) => w.slug));
  ...
  href={cases.has(o.work) ? href(lang, `/work/${o.work}`) : href(lang, '/portfolio')}
  label={`${o.name}: ${o.note}${cases.has(o.work) ? (pt ? ' (estudo de caso)' : ' (case study)') : ''}`}
  ```
  (`caseStudy` tem default `false` em `content.config.ts:16`; `getWork` já está em `web/src/lib/content.ts:10`.)

### FUN-03 🟠 Teto global de escrita esgotável com requisições inválidas (DoS do formulário) ✅
- **Local:** `api/.../web/RateLimitFilter.java:121-136` (o token é consumido no filtro, antes da validação e do CORS). O teto fica em `application.yml` (`writes-per-hour: 20`).
- **Reproduzir:** de 4 IPs, mandar 5× `POST /api/hire` com corpo `{"name":` (inválido). Em seguida, de um IP novo, enviar um brief válido.
- **Esperado:** o brief válido é aceito (202), porque requisições inválidas não deveriam gastar a cota compartilhada.
- **Obtido:** `429 … "Policy 'write-global' allows 20 requests per 3600 seconds"`. O cabeçalho do mesmo 429 diz `RateLimit: "write";r=4` (como se ainda houvesse cota), o que é incoerente.
- **Impacto:** com ~4 IPs e 20 requisições/hora, ninguém consegue entrar em contato, nem pelo site nem pelo `book_intro`. Em produção, o WAF ajudaria, mas não está anexado (NF-08).
- **Correção:** consumir o token **global** só depois que a requisição passar na validação e no CORS, por exemplo com um
  `HandlerInterceptor`/AOP no `HireService.submit` ou um `tryConsume` após o `@Valid`. Também ignorar requisições com `Origin`
  diferente do site. Manter no filtro apenas o balde por cliente. No 429 global, enviar
  `RateLimit: "write-global";r=0;t=…`.

### FUN-04 🟠 PDF do CV publicado defasado em relação ao conteúdo ✅
- **Local:** `web/public/cv.pdf` e `cv-pt.pdf` (gerados 08/12 às 10:18; `resume.json` é das 11:53). `.github/workflows/ci.yml`: o job `e2e` regenera os PDFs, mas o `deploy` publica o artefato do job `web`, que leva o PDF commitado.
- **Obtido:** no PDF, a stack do "Agent-ready portfolio" é `… MCP, Redis, Astro, Svelte, Three.js, GSAP`. No JSON é `… MCP, AWS Lambda, Astro, Svelte, WebGL, GSAP`. O PDF tem ainda dois problemas: o texto "Coursework: …" da pós sai quase invisível (`.note { color: var(--muted) }` sem override de impressão, `resume.astro:129`), e a página leva moldura preta, que gasta toner e parece erro na impressão.
- **Correção:** rodar `npm run cv -w web` no job `web` **antes** do `upload-artifact`, e falhar o CI se `cv*.pdf` for mais antigo que `content/profile/*.json`. No `@media print`, adicionar `.note { color: #555 !important }` e `html, body { background: #fff !important }`.

### FUN-05 🟡 Formulário de contato preso em "Sending…" se a API não responde ✅
- **Local:** `web/src/components/widgets/ContactForm.svelte:29` (fetch sem timeout).
- **Reproduzir:** bloquear a resposta de `/api/hire` (o teste segurou a requisição por 20 s) e enviar.
- **Esperado:** mensagem de erro após ~15 s, com o botão reabilitado. **Obtido:** depois de 20 s, o botão continua "Sending…" e desabilitado. Um cold start do Lambda ou uma falha de rede deixa o usuário sem saída.
- **Correção:** `const res = await fetch('/api/hire', { …, signal: AbortSignal.timeout(15000) });`. No `catch`, tratar `err.name === 'TimeoutError'` com um rótulo próprio, como "Demorou demais. Tente de novo; não haverá envio duplicado."

### FUN-06 🟡 Editar a mensagem após uma falha gera 422 com erro genérico 📄 / ✅ (a mensagem)
- **Local:** `ContactForm.svelte:15` (uma chave por rascunho) e `api/.../hire/HireService.java:38-40`.
- **Reproduzir (produção):** o envio chega ao servidor mas a resposta se perde; o usuário edita o texto e reenvia. Mesma chave com outro corpo → Resend 409 → API 422 `idempotency_key_reused`. Localmente, o 422 simulado mostrou ✅ "Não foi possível enviar. Tente de novo ou mande um email." em todas as tentativas, até recarregar a página.
- **Nota:** localmente, com o mailer em modo log, "mesma chave, corpo diferente" devolve **202**. A garantia de idempotência só existe com o Resend configurado (ver Limitações).
- **Correção:**
  ```ts
  let sentBody = '';
  // dentro de submit(), antes do fetch:
  const body = JSON.stringify({ name, contact: email, company: company || undefined, brief: message, budget, interests: picked, agent: 'website', website });
  if (sentBody && body !== sentBody) idemKey = crypto.randomUUID();
  sentBody = body;
  // após a resposta:
  if (res.status === 422) { idemKey = crypto.randomUUID(); /* reenviar uma vez */ }
  if (res.status === 409) { await new Promise((r) => setTimeout(r, 2000)); /* reenviar com a mesma chave */ }
  ```

### FUN-07 🟡 Newsletter mostra erros crus, em inglês, nas páginas PT ✅
- **Local:** `web/src/components/widgets/Signup.svelte:18-25,36`
- **Reproduzir:** em `/pt/blog`, derrubar a rede e assinar. **Obtido:** "Failed to fetch". Um 4xx mostra o `detail` da API em inglês, e um 5xx mostra `HTTP 500`. O 429 não é tratado.
- **Correção:** receber os rótulos `error`/`rateLimited` via props (de `ui.ts`) e nunca exibir `err.message`:
  ```ts
  if (!res.ok) { status = 'error'; message = res.status === 429 ? rateLimited : error; return; }
  // catch: status = 'error'; message = error;
  ```
  Adicionar também `maxlength="254"`, `signal: AbortSignal.timeout(10000)` e `<p role="status" class="sr-only">{status === 'done' ? done : ''}</p>` (o sucesso hoje não é anunciado a leitores de tela).

### FUN-08 🟡 Sem `Idempotency-Key`, cada retentativa envia outro e-mail ✅
- **Local:** `HireService.java:27` (gera um UUID aleatório quando a chave falta).
- **Obtido:** dois POSTs idênticos sem chave → `hire_f23f82d8` e `hire_e515b568`, ou seja, dois e-mails. O site sempre envia a chave (✅: duplo clique = 1 POST), mas agentes e scripts que leem `/api/hire` não.
- **Correção:** sem chave, derivar uma de `sha256(name|contact|brief)`, como o `book_intro` já faz, e documentar isso no `GET /api/hire`.

### FUN-09 🟡 `reply_to` com "@" que não é e-mail vira 503 permanente 📄
- **Local:** `api/.../hire/MailerConfig.java:55` e `HireService.java:41-44`.
- **Cenário:** contato `https://medium.com/@ana`. Contém "@", então vai como `reply_to`; o Resend rejeita com 4xx; o usuário recebe 503 "Retry with the same Idempotency-Key" para sempre.
- **Correção:** `if (replyTo != null && replyTo.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")) body.put("reply_to", replyTo);`. Além disso, tratar 4xx do Resend (exceto 409/429) como erro do servidor **sem** sugerir retentativa.

### FUN-10 🟡 Sucesso silencioso quando o e-mail não está configurado 📄 / ✅
- **Local:** `MailerConfig.java:25-32`, `NewsletterController.java:82-85` e `OriginGuard.java:44`.
- **Obtido (local ✅):** `POST /api/hire` → 202 "received" e `POST /api/subscribe` → 202 "confirmation_sent", sem envio nenhum. Se `RESEND_API_KEY`, `OWNER_EMAIL` ou `APP_SECRET` faltarem em produção, os contatos se perdem e o OriginGuard é desligado, também em silêncio.
- **Correção:** no perfil de produção (`AWS_LAMBDA_FUNCTION_NAME` presente), falhar o startup quando qualquer um desses estiver vazio.

### FUN-11 🔵 Campos de e-mail permitem forjar linhas no corpo e caracteres bidi no assunto ✅
- **Local:** `HireService.java:61-72` (corpo) e `:78` (`oneLine` só remove `\p{Cntrl}`).
- **Obtido:** nome `"<script>…</script>\r\nBcc: evil@x.com"`. O assunto sai saneado, mas o corpo mostra uma linha falsa `Bcc: evil@x.com` logo abaixo de "Name:". Isso permitiria, por exemplo, uma linha "Contact:" falsa. O caractere U+202E (RTL override) passa no assunto.
- **Correção:** aplicar `oneLine()` a `name`, `contact`, `company`, `budget` e `agent` no corpo, e remover `\p{Cf}` (formato/bidi) além de `\p{Cntrl}`.

### FUN-12 🔵 `curl` em caminho inexistente devolve 200 com o currículo ✅
- **Local:** `infra/edge/viewer-request.js` (UA de terminal → `/resume.ansi.txt`).
- **Obtido:** `curl http://…/nao-existe-mesmo` → `200 text/plain` (o currículo). **Esperado:** 404 para caminhos que não existem.
- **Correção:** reescrever para o currículo só `/`, `/pt` e `/resume`, e deixar o resto seguir o roteamento normal.

### FUN-13 🔵 `interests: [null]` aceito; `Idempotency-Key` não-ASCII aceita ✅
- `POST /api/hire` com `"interests":[null]` → 202, e o e-mail mostra "null". Chave `chave-ç` → 202 local; o comportamento com o Resend não foi verificado (cabeçalho HTTP não-ASCII).
- **Correção:** `List<@NotBlank @Size(max = 60) String> interests` e validar a chave com `^[\x21-\x7E]{1,255}$` (400 se inválida).

### FUN-14 🔵 Respostas de erro com formatos diferentes ✅
- 404/405/415 e JSON malformado → problem+json **sem** `type`/`code` (`{"detail":"No static resource api/nao-existe.",…}`, que expõe detalhe interno do Spring). Validação, 429 e 413 trazem `type` e `code`. Sem o cabeçalho `Accept`, `/api/mcp` devolve 400 com corpo vazio.
- **Correção:** em `ProblemHandler`, sobrescrever `handleExceptionInternal` para padronizar `type`/`code` (`not_found`, `method_not_allowed`, `unsupported_media_type`, `malformed_json`) e usar `detail` genérico no 404.

**Funcionou como esperado ✅:** validação de todos os limites (121/201/4001 caracteres, brief < 10, brief só com espaços,
`interests` > 5, chave > 255), tipos errados → 400, 415 e 405 corretos, honeypot aceito em silêncio, 10 requisições
**concorrentes** com a mesma chave → o mesmo id em todas, 5 escritas por IP/hora e a 6ª com 429 + `Retry-After: 720`, CORS de
`/api/hire` recusando outra origem (403), e assunto do e-mail sem CRLF. As páginas 404 respondem com status 404 de verdade.

---

## 2. Conteúdo

### 2.1 Site/API vs CV: fidelidade factual ✅
Comparei campo a campo `content/profile/resume.json`, `resume.pt.json`, as páginas, o `llms-full.txt`, o `resume.txt` e as
respostas do MCP com o `docs/Resume.pdf`. **Cargos, empresas, datas, métricas (2M → 200M+, 100x, 18.000 ATMs, 2M
transações/dia, "meses → minutos", 14+ métodos `eth_*`), formação e certificação batem.** Não há telefone em nenhuma
superfície pública ✅ (o `docs/Resume.pdf`, que tem o telefone, está no `.gitignore`). Os problemas abaixo são afirmações
**fora** do CV ou sem lastro no código.

| ID | Sev. | Local | Trecho atual | Problema | Versão recomendada |
|---|---|---|---|---|---|
| CON-01 | 🟠 | `content/profile/skills.json:168-169`, `content/work/{en,pt}/agent-ready-portfolio.md:31`, `ai.astro:15,20`, `web/src/lib/agents.ts:39` | "…listed in the official MCP Registry" | Publicar no Registry é um passo manual depois do deploy (README:87), e o deploy não aconteceu (FUN-01) | "…Spring AI MCP server at /api/mcp, with a manifest ready for the official MCP Registry." (PT: "…com manifesto pronto para o MCP Registry oficial.") Volte ao texto original depois de publicar |
| CON-02 | 🟠 | `web/src/components/fx/HeroTerminal.svelte:22-29` | `@McpTool(name = "ask_natan")` com `chatClient…advisors(QuestionAnswerAdvisor…)` e selo **live** | Essa ferramenta não existe. As ferramentas reais são `get_resume`, `get_services`, `check_availability` e `book_intro`, e o Ask Natan usa o SDK da Anthropic, não ChatClient | Mostrar a assinatura real de `book_intro` (`PortfolioMcp.java:78-89`) ou tirar o "live" |
| CON-03 | 🟡 | `web/src/pages/[...locale]/ai.astro:97` | `Spring AI · Redis · Astro` | A aplicação não usa Redis (o case diz "no database") | `Spring AI · AWS Lambda · Astro` |
| CON-04 | 🟡 | `ai.astro:28` | "MCP server, ChatClient, and advisors on Java 25" | Nada usa ChatClient nem advisors | "MCP server with @McpTool / @McpResource on Java 25" |
| CON-05 | 🟡 | `ai.astro:31` | "Calls per tool and distinct clients from clientInfo" | O código só registra `mcp_call tool=…`, sem clientInfo | "One structured log line per tool call (CloudWatch Logs Insights)" |
| CON-06 | 🟡 | `ai.astro:17,22` | "Retrieval pipelines … in Java with Spring AI and pgvector" | A mesma página lista RAG/pgvector como "studying", e no CV RAG é só disciplina da pós | "Retrieval pipelines with embeddings, chunking and evaluation — studying in my postgraduate program; pgvector next." |
| CON-07 | 🟡 | `content/profile/faq.json:8` | "works remotely with teams across the Americas and Europe" / "trabalha remotamente com times nas Américas e na Europa" | Todas as experiências são presenciais/híbridas em São Paulo, sem time no exterior no CV | EN: "is open to working remotely with teams across the Americas and Europe". PT: "está aberto a trabalhar remotamente com times nas Américas e na Europa" |
| CON-08 | 🟡 | `content/profile/resume.pt.json` → `links.cv` | `https://nimbos.solutions/cv.pdf` | O currículo PT (API, MCP `resume://pt`) aponta para o PDF em inglês | `https://nimbos.solutions/cv-pt.pdf` |
| CON-09 | 🟡 | `resume.json` `projects[*].url` e `content/work/*/nimbus.md`, `3d-portfolio.md`, `agent-ready-portfolio.md` (`repo:`) | `https://github.com/natanmacielc` | "repo ↗" e "Open source" apontam para o **perfil**, não para o repositório. Recrutador técnico clica e não acha o código | URLs reais dos repositórios (`…/natanmacielc/nimbus` etc.). Se algum for privado, troque o status para "Personal project" e remova o link |
| CON-10 | 🟡 | `content/profile/skills.json` (observability-pipeline), `work/*/itau-auto-debit.md:31`, blog `idempotency-in-settlement` | "Built at F1RST and Accenture with Elastic Stack and Grafana"; "keeping per-account ordering"; métrica `"0"` de dupla liquidação | Detalhes que não estão no CV (Grafana só aparece na F1RST; "0" parece medição) | "Elastic Stack and Grafana at F1RST, Elastic Stack pipelines at Accenture; Datadog and Athena forensics at Itaú." Mantenha "per-account ordering" e "0" só se puder defender em entrevista |
| CON-11 | 🔵 | `ai.astro:63`, `AiFirst.astro`, blog `portfolio-speaks-mcp` | "2 languages on every surface" / "Every page has a Markdown twin" | AGENTS.md, llms.txt, ai-index.json e resume.txt só existem em EN, e `/docs/api` e `/404` não têm `.md` | "Two languages across the site" / "Every content page has a Markdown twin" |
| CON-12 | 🔵 | `about.astro:37,43,64,66`, `Hero.astro:24`, `seo.ts:40` | "6" / "six years" / "18,000" / `worksFor: 'Itaú Unibanco'` fixos no código | Vão divergir do JSON na próxima atualização. O PT mostra "18,000" | Derivar de `r.years_experience` e `r.experience.find(e => !e.end).org`, e formatar com `toLocaleString(pt ? 'pt-BR' : 'en')` |

### 2.2 Pertinência para o mercado (dez/2026): pontos fracos e reescritas

| ID | Sev. | Trecho atual | Por que enfraquece | Recomendado |
|---|---|---|---|---|
| CON-13 | 🟠 | `role`: "AI-Enabled Backend Engineer · Java · AWS" (site, PDF, JSON-LD `jobTitle`, MCP) | O CV e o histórico dizem **Senior Software Engineer**. ATS e buscas de recrutador usam "Senior Backend/Software Engineer". "AI-Enabled" como título principal promete mais do que a experiência profissional mostra (IA aparece em projetos e estudo), e para bancos e fintechs o diferencial real é Kafka, idempotência e escala | `"role": "Senior Backend Engineer · Java · Kafka · AWS"` e `"headline": "Senior backend engineer for high-volume payments and banking platforms — now building agent-ready (MCP) services"`. PT: "Engenheiro Backend Sênior · Java · Kafka · AWS". Mantenha a IA como diferencial secundário |
| CON-14 | 🟡 | "6 years of experience" (Abr/2020 → Dez/2026 = 6 anos e 8 meses) | Subestima e diverge do LinkedIn ("around seven") | "6+ years" / "mais de 6 anos" no site **e** no LinkedIn. Ajustar `years_experience` para "6+" ou exibir "6+" na interface |
| CON-15 | 🟡 | `proof[4]`: "AWS Certified Cloud Practitioner" como destaque | É a certificação de entrada da AWS e, num perfil sênior, fraca como "prova" de topo | Trocar o destaque por "Built and operate a public MCP server (Spring AI, Java 25) on AWS Lambda at $0/month" e manter a certificação só na seção Certificações. Opcional: buscar AWS Developer ou Solutions Architect Associate |
| CON-16 | 🟡 | IBM, Tokio Marine, Accenture e Pontual sem nenhum número | Bullets de responsabilidade ("Developed…", "Built…") sem escala nem resultado | Usar o formato verbo + escopo + número **apenas com dados reais**. Exemplo IBM: "Developed cloud-native Java/Quarkus microservices for an international card-payment platform processing [N] transactions/day across [N] countries." Exemplo Accenture: "…automating audit data collection for [N] banking applications, replacing [X] hours/month of manual reporting." |
| CON-17 | 🟡 | Itaú: "Defined SLIs and SLOs…" | Falta o alvo e o resultado | "Defined SLIs/SLOs ([99.9x]% availability, p99 < [N] ms) for settlement services serving [N]M customers; Datadog tracing cut incident triage from [X] to [Y]." Só com números reais |
| CON-18 | 🟡 | Skills sem testes nem padrões de observabilidade e CI atuais | Vagas sênior de backend em 2026 pedem com frequência testes automatizados (JUnit 5, Testcontainers, contract testing), OpenTelemetry, CI/CD nomeado (GitHub Actions) e resiliência (Resilience4j). O próprio repositório usa JUnit, Playwright, GitHub Actions e CDK | **Se usou**, acrescentar em `skills.practices`/`cloud`: "JUnit 5 · Testcontainers", "OpenTelemetry", "GitHub Actions", "AWS CDK", "Resilience4j". Não inclua o que não usou |
| CON-19 | 🔵 | Idioma: "Portuguese (native), English", sem nível; campos de recrutador vazios (`english`, `work_authorization`, `notice`) | Para vagas remotas internacionais, o nível de inglês é o primeiro filtro | "English — professional working proficiency (C1)" (o nível real). Preencher também o aviso prévio |
| CON-20 | 🔵 | Projeto "3D Portfolio — Three.js / WebGPU" no CV principal | Para o posicionamento backend/pagamentos, dilui o foco | Deixar só no /portfolio do site e, no CV, priorizar o servidor MCP e o nimbus |
| CON-21 | 🔵 | E-mail pessoal (Gmail) em `resume.json`, `/api/resume.json` e MCP `get_resume` | É exposição intencional, mas fica coletável por bots | Usar um alias do domínio (por exemplo `hello@nimbos.solutions`, encaminhado) em `contact.email` |

### 2.3 LinkedIn vs CV (o CV prevalece): correções a fazer no LinkedIn

| # | LinkedIn hoje | Ajustar para (igual ao CV) |
|---|---|---|
| 1 | Resumo: "around seven years of experience" | "6+ years of experience" |
| 2 | Itaú: "scaled the pilot to over 2 million monthly automatic debit transactions" | "scaling from a 2M-transaction pilot to 200M+ monthly automatic debits (100x)". É a métrica mais forte do perfil e hoje está subdimensionada |
| 3 | F1RST: cargo "IT Developer III" | "Senior Software Engineer". Se o título contratual for IT Developer III, use "Senior Software Engineer (IT Developer III)" nos dois lugares, para que a checagem de referências bata |
| 4 | IBM: cargo "Senior Software Engineer" | "Software Engineer". Hoje o LinkedIn **infla** o cargo em relação ao CV, o que é um risco em background check |
| 5 | Fev–Jun/2022: empresa "go2Win" | "Tokio Marine". Se a go2Win foi a consultoria que alocou você na Tokio Marine, padronize como no caso Accenture: "go2Win (client: Tokio Marine)" no CV **e** no LinkedIn |
| 6 | Accenture: sem menção ao cliente; descreve "digital payment features… Angular and TypeScript" | Acrescentar "(client: Banco Votorantim)". O CV/site não citam as features de pagamento digital: se forem reais, incluir no CV também |
| 7 | Formação: falta a pós UNIPDS; lista ensino técnico | Adicionar "Centro Universitário Anhanguera (UNIPDS) — Postgraduate, Java Applied Engineering (in progress)" |
| 8 | Certificações: ausente | Adicionar "AWS Certified Cloud Practitioner" |
| 9 | Headline "Senior Software Engineer \| Java \| Python \| AWS \| Applied AI \| Cloud-Native Systems" | Alinhar à recomendação CON-13, por exemplo "Senior Backend Engineer \| Java · Kafka · AWS \| Payments & Banking at scale \| MCP / Applied AI" |

---

## 3. Servidor MCP (`/api/mcp`, `PortfolioMcp.java`)

**Inventário testado ✅:** `initialize` (protocolo 2025-06-18, instruções presentes), 4 tools (`get_resume`, `get_services`,
`check_availability`, `book_intro`) com `title` e annotations corretos (`readOnlyHint`/`idempotentHint`/`openWorldHint`),
2 resources (`resume://en`, `resume://pt`) e 1 prompt (`evaluate-fit`).

**Funcionou ✅:**
- `get_resume` é **idêntico** a `content/profile/resume.json` e `resume.pt.json` (o mesmo arquivo que gera o site, então não há drift). Tamanho de 8,8 KB (EN) e 9,4 KB (PT).
- Sem telefone, segredos ou tokens nas respostas.
- Tipos errados são recusados por JSON Schema (`/lang: integer found, string expected`), com `isError: true`.
- Argumentos obrigatórios ausentes em `book_intro` são recusados. Ferramenta inexistente → `-32602`, método inexistente → `-32601`, resource inexistente → `-32002`.
- `book_intro` repetido → mesmo id. A 6ª chamada por IP/hora → 429. Corpo > 64 KB → 413 problem+json.

| ID | Sev. | Problema | Reproduzir | Esperado | Obtido | Correção |
|---|---|---|---|---|---|---|
| MCP-01 | 🟠 | **Stack trace exposto** ✅ | `POST /api/mcp` com corpo `{"jsonrpc":"2.0",` (ou um array/batch) | `400` com um erro JSON-RPC `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}` | `400` com o objeto `McpError` serializado: `stackTrace` de **40 frames** (`WebMvcStatelessServerTransport.handlePost`, `DispatcherServlet…`, `VirtualThread.run`, `moduleVersion "25.0.5.1"`) | Um `@RestControllerAdvice`/`HandlerFilterFunction` na rota MCP que capture `McpError`/`HttpMessageNotReadableException` e escreva só `{jsonrpc, id:null, error:{code,message}}`, e `server.error.include-stacktrace=never` |
| MCP-02 | 🟠 | `book_intro` contorna a proteção CORS do formulário 📄 / ✅ | Preflight de `https://evil.example` → `/api/mcp` | Mesma política de `/api/hire` para chamadas que enviam e-mail | `200` com `access-control-allow-origin: https://evil.example`. Qualquer página de terceiros pode fazer os navegadores dos visitantes chamarem `book_intro`, espalhando a carga por IPs reais. `/api/hire` com a mesma origem dá 403 ✅ | Recusar `tools/call` de `book_intro` quando houver cabeçalho `Origin` fora da allowlist (clientes MCP nativos não enviam `Origin`). Em `RateLimitFilter`, já se faz parse do corpo para detectar `book_intro`, então dá para aproveitar esse ponto |
| MCP-03 | 🟡 | Chave idempotente ignora `budget`/`agent` e usa separador ambíguo 📄 | Chamar `book_intro` duas vezes em 24 h com o mesmo nome/contato/brief e `budget` diferente | Segundo envio tratado como novo **ou** resposta clara | Resend 409 → `ApiException 422` → o agente vê "This Idempotency-Key was already used…", uma chave que ele nunca enviou. `"a\|b","c"` colide com `"a","b\|c"` | `UUID.nameUUIDFromBytes(mapper.writeValueAsBytes(List.of(name, contact, brief, nz(budget), nz(agent))))` |
| MCP-04 | 🟡 | Truncamento silencioso e erro de validação marcado como sucesso ✅ | `book_intro` com nome de 500 e brief de 5000 caracteres; e brief de 9 caracteres | Erro (`isError: true`) informando o limite | O nome de 500 é truncado para 120 e o brief para 4000, e a resposta diz `"status":"sent"`. Com brief de 9: texto "Not sent: …" com **`isError: false`** | Validar com o mesmo `Validator` do `HireRequest` (`validator.validate(req)`) e lançar `McpError`/devolver `CallToolResult` com `isError(true)` |
| MCP-05 | 🟡 | `"status":"sent"` mesmo sem envio real 📄 | Ambiente sem `RESEND_API_KEY`/`OWNER_EMAIL` | Erro ou status honesto | `"sent"`, e o REST diz `"received"` (inconsistente) | Padronizar `"received"` nos dois e cobrir com FUN-10 (falhar o startup) |
| MCP-06 | 🟡 | `lang` inválido vira EN em silêncio; `ptxyz` vira PT ✅ | `get_resume {"lang":"fr"}` / `{"lang":"ptxyz"}` | Erro ou enum | `fr` → EN, `ptxyz` → PT, sem aviso | Declarar `enum: ["en","pt"]` no schema (`@McpToolParam` + `@Schema(allowableValues=…)` ou um `enum Lang` como tipo do parâmetro), e aceitar `pt-BR` por mapeamento explícito |
| MCP-07 | 🟡 | `evaluate-fit` sem o argumento obrigatório não dá erro ✅ | `prompts/get evaluate-fit {}` | `-32602 Missing required argument: description` | Sucesso, com a literal `null` inserida no prompt ("--- Role / project --- null") | `if (description == null \|\| description.isBlank()) throw new McpError(…INVALID_PARAMS…)` e limitar a ~8000 caracteres (hoje aceita 60 KB) |
| MCP-08 | 🔵 | `$schema` relativo exposto ✅ | `get_resume` | JSON sem metadados internos | `"$schema":"../schema/resume.schema.json"` (referência quebrada para o cliente) | Remover o campo antes de servir: `((ObjectNode) node.deepCopy()).remove("$schema")` |
| MCP-09 | 🔵 | `evaluate-fit` sempre em EN 📄 | — | Idioma conforme argumento | `skillsSummary(Lang.EN)` fixo | Adicionar o argumento opcional `lang` |
| MCP-10 | 🔵 | Sem `structuredContent`/`outputSchema` ✅ | `tools/list` | Saída estruturada (MCP 2025-06-18) facilita o uso por agentes | Só texto JSON serializado | Opcional: devolver `structuredContent` com o mesmo objeto |
| MCP-11 | 🔵 | Sem `Accept` → 400 com corpo vazio ✅ | `POST /api/mcp` sem `Accept` | Mensagem explicando o `Accept` exigido | `400`, `content-length: 0` | Corpo JSON-RPC `-32600` com a explicação |

**Coerência MCP × site × CV:** os dados são os mesmos de `content/` (✅). As divergências de conteúdo da seção 2 (CON-01 a
CON-13) também chegam aos agentes, porque `get_resume`/`get_services` servem o mesmo JSON. Corrigir o conteúdo corrige o MCP.

---

## 4. Mobile e experiência do usuário

Varredura ✅ de **52 rotas × 3 larguras** (360, 390 e 768 px) no Chrome com emulação mobile, medindo `scrollWidth`,
elementos que passam da borda, alvos de toque e fonte < 12 px.

### MOB-01 🟠 Home e /about (EN/PT) com 504 px de largura no celular ✅
- **Local:** `web/src/styles/global.css:209` (`.chip { white-space: nowrap }`) combinado com o chip "AWS (SQS, SNS, DynamoDB, Kinesis, Athena, ECS, EKS, RDS, S3)" (459 px) em `SkillsMatrix.astro:45`. Também afeta "Elastic Stack (Logstash, Elasticsearch, Kibana)" (364 px).
- **Reproduzir:** abrir `/` ou `/about` em um celular de 360–390 px.
- **Esperado:** layout em 360–390 px. **Obtido:** `innerWidth` = 504. O navegador amplia a viewport, a página aparece reduzida (texto ~22 % menor) ou rola na horizontal, e o seletor EN/PT e o botão de menu ficam em x ≈ 396–464, fora da área visível inicial.
- **Correção:**
  ```css
  /* global.css */
  .chip { white-space: normal; overflow-wrap: anywhere; max-width: 100%; }
  ```
  ou quebrar o chip AWS em vários chips (`SQS`, `SNS`, `DynamoDB`…), o que também ajuda a leitura e o ATS.

### MOB-02 🟡 Tabela e código inline estouram a largura nos posts ✅
- **Local:** `global.css:264-276` (`.prose`). Páginas `/blog/portfolio-speaks-mcp` (tabela, `scrollWidth` 412–449) e `/blog/mcp-server-spring-ai` (`spring.ai.mcp.server.protocol=STATELESS`, 418–421), em EN e PT.
- **Correção:**
  ```css
  .prose { overflow-wrap: break-word; }
  .prose :not(pre) > code { overflow-wrap: anywhere; }
  .prose table { display: block; overflow-x: auto; }
  ```

### MOB-03 🟡 Alvos de toque pequenos ✅
- **Obtido @390 px:** os links EN/PT têm **15×20 px** (abaixo do mínimo de 24 px da WCAG 2.5.8) em todas as 52 páginas. Vários links têm 24 px de altura. O "×" do painel de agente tem ~21 px, e os botões do player e de copiar, 26–30 px.
- **Correção:** `.header__lang a { padding: .5rem .4rem; }` (`Header.astro:163`) e `min-width: 44px; min-height: 44px` nos botões de ícone (`AudioPlayer.svelte:157,164`, `AgentView.svelte:145`, `CopyButton.svelte:12`).

### MOB-04 🟡 Texto abaixo de 12 px em todas as páginas ✅
- 52 de 52 páginas têm texto em 11,2–11,8 px (`.chip` 0,74 rem, `.aifirst__tag`, `.work-row__cat`, `.client-proof__sub`), e há usos de 0,6–0,68 rem em `HoloLogo`, `PortfolioFilter`, `SkillsFilter` e `work/[slug]`. Com `--muted` em ~4,5:1 de contraste, a leitura no celular fica no limite.
- **Correção:** piso de `0.75rem` (12 px) para texto informativo e `0.8125rem` para chips no mobile (`@media (max-width: 480px) { .chip { font-size: .8125rem } }`).

### MOB-05 🟡 Demos não funcionam por toque nem por teclado 📄
- **Local:** `web/src/components/demos/Demo.svelte:22-26,197`. Os demos de backpressure e circuit breaker são controlados só pela posição do ponteiro, e o canvas não tem `tabindex`. Com reduced motion, o loop roda com `dt=0` e não anima (`lib/fx/loop.ts:45`).
- **Correção:** controles reais (`<input type="range">` e `<button>`), `touch-action: none` no canvas, rótulos ≥ 12 px, e um passo lento sob demanda quando houver reduced motion.

### MOB-06 🟡 Foco perdido depois do envio do formulário ✅
- **Local:** `ContactForm.svelte:66-73`. Depois do sucesso, `document.activeElement` = `BODY`: o leitor de tela não anuncia nada e o teclado volta ao topo.
- **Correção:** `bind:this={sentEl}` com `tabindex="-1"` na caixa de sucesso e `await tick(); sentEl.focus();`. Em 400, focar o primeiro `[aria-invalid="true"]`.

### MOB-07 🟡 Página 404 parcialmente em inglês sob /pt 📄
- **Local:** `web/src/pages/404.astro`. Só os elementos com `data-pt` mudam. Header, rodapé, `<title>`, skip link e `aria-label` ficam em inglês, e os links do menu apontam para as rotas EN.
- **Correção:** gerar `pt/404.html` e configurar o CloudFront (Function) para servi-lo em `/pt/*`.

### MOB-08 🟡 Strings em inglês nas páginas PT 📄
- "NOW PLAYING/PAUSED" (`AudioPlayer.svelte:102`), "Stack:" (`resume.astro:53,64`), "Tech" (`work/[slug].astro:51`), "MCP endpoint" (`connect.astro:34`), "live/open source/proof" (`ai.astro:54,97-99`), "source/prompt" (`demos.astro:46-47`), "Auth/SLOs/API docs →" (`developers.astro:57-67`), título de `/pt/docs/api`, RSS do rodapé sempre `/rss.xml`, e `aria-label`s do header (`Header.astro:30,42,67,87`).
- **Correção:** mover tudo para `web/src/i18n/ui.ts` com as chaves EN/PT.

### MOB-09 🔵 Botões flutuantes sobre o menu aberto e rolagem de fundo 📄
- `Header.astro:177-190,212`: o player e o "View as an agent" (z-index 60) ficam acima do menu (z 50).
- **Correção:** `html.menu-open .deck-fab, html.menu-open .agent-fab { visibility: hidden } html.menu-open { overflow: hidden }`.

### MOB-10 🔵 Marquee sem pausa por toque e "press any key" no celular 📄
- O `MarqueeBand.astro:44` só pausa em hover/focus (WCAG 2.2.2) e adiciona uma parada de Tab em todas as páginas. O `BootIntro.svelte:11` pede "press any key" em telas de toque.
- **Correção:** um botão de pausa, ou `@media (pointer: coarse) { .band__track { animation: none } }`, e o texto "tap to skip" com `pointer: coarse`.

### MOB-11 🔵 `scroll-padding-top` ausente 📄
- Com reduced motion (âncoras nativas), o destino fica sob o header fixo (~94 px).
- **Correção:** `html { scroll-padding-top: calc(var(--header-h) + var(--band-h) + 1rem); }`.

**Funcionou ✅:** o menu mobile (foco preso, `inert`, Escape) é coberto pelo e2e; o skip link moveu o foco para o `main` no
Chrome (o achado estático X1 **não foi reproduzido**); duplo clique em "Enviar" gera 1 POST; não há `100vh`; os blocos `pre`
rolam.

---

## 5. Não funcional

### 5.1 Desempenho (Lighthouse mobile, servidor local) ✅

| Página | Perf. | A11y | Boas práticas | SEO | LCP | TBT | CLS | JS transferido |
|---|---|---|---|---|---|---|---|---|
| `/` | 76 | 96 | 100 | 92 | **4,5 s** | 80 ms | 0,008 | 253 KB |
| `/about` | 84 | 97 | **89** | **82** | 3,9 s | 0 | 0,011 | 245 KB |
| `/contact` | 80 | 100 | 100 | 92 | 4,1 s | 0 | 0 | 254 KB |
| `/pt/resume` | 82 | 100 | 100 | 92 | 3,8 s | 0 | 0 | 245 KB |

> O servidor local não comprime nem define cache, como o CloudFront faria. Desconsidere "uses-text-compression" e
> "uses-long-cache-ttl". O LCP, porém, é dominado pelo item abaixo e deve se repetir em produção.

- **NF-01 🟠 Conteúdo acima da dobra escondido até o JS carregar ✅.** O elemento de LCP é `p.lede[data-reveal]` (`opacity: 0` até o script `Base…js`, 50 KB gz com GSAP, ScrollTrigger, Lenis e WebMCP, carregado em todas as páginas). O fallback CSS só entra em 2,5 s (`global.css:282-286`). LCP de 3,8–4,5 s, contra a meta de ≤ 2,5 s.
  **Correção:** não esconder o hero.
  ```css
  /* global.css */
  .hero [data-reveal], .page-hero [data-reveal], .page-hero [data-split] { opacity: 1 !important; transform: none !important; }
  ```
  Reduzir o fallback para ~1 s e carregar o GSAP com `import()` só quando houver `[data-reveal]` abaixo da dobra.
- **NF-02 🟡 BootIntro cobre a página ~1,1 s depois do primeiro paint** (`Base.astro:85`, `client:load`). Isso causa um "flash" e esconde o LCP. 📄 **Correção:** remover, ou renderizar no HTML do servidor com um gate inline antes do paint.
- **NF-03 🟡 Fundo WebGL em tela cheia sempre ativo** (`MatrixField.svelte:149-158`, 30 fps, DPR até 1,5, sem tratar perda de contexto), o que pesa em bateria e temperatura no celular. 📄 **Correção:** renderizar em 0,5×, cair para ~10 fps depois de 5 s sem interação, desligar com `(pointer: coarse)` ou `saveData`, e tratar `webglcontextlost`.
- **NF-04 🔵** CSS de 42 KB bloqueando o render (economia estimada de 1,2 s), sem preload das fontes (`global.css:1-3`). **Correção:** `<link rel="preload" as="font" type="font/woff2" crossorigin>` para os arquivos latin do Space Grotesk e do Inter Tight.

### 5.2 Acessibilidade (axe-core 4 em 10 páginas) ✅
- **NF-05 🟡 `aria-prohibited-attr`** (3–8 ocorrências na home, /pt, /about, /ai): `aria-label` em `<span>`, `<dd>` e headings com o texto real em `aria-hidden` (`CardAscii.svelte:31`, `HeroStats.svelte:49`, `motion.ts:96-98`). Os leitores de tela podem ler títulos vazios.
  **Correção:** `<span class="sr-only">{text}</span><span aria-hidden="true">{shown}</span>` em vez de `aria-label`.
- **NF-06 🟡 `label-content-name-mismatch`** (WCAG 2.5.3) em todas as páginas: `aria-label="Natan Cavalcanti — home"` na marca, `aria-label="Itaú Unibanco: auto-debit · 200M+/mo (case study)"` nos logos e "View as an agent". Quem usa controle por voz diz o texto visível e não acha o controle.
  **Correção:** o nome acessível deve **começar** pelo texto visível (por exemplo, `aria-label="Natan Cavalcanti, home"`), ou basta remover o `aria-label` quando o texto visível já é suficiente.
- **NF-07 🔵** `region` (o marquee `role="marquee"` fica fora de qualquer landmark: mover para dentro do `<header>` ou usar `aria-hidden` e remover o `tabindex`) e `scrollable-region-focusable` em `/connect` (5 `<code>` com rolagem e sem foco: `tabindex="0"`). O axe não apontou falhas de contraste, mas `.ask__meta` (~3,3:1, `AskNatan.svelte:201`) falha quando o Ask está ativo 📄.

### 5.3 Segurança
- **NF-08 🟠 CSP ignorada em /about e /pt/about ✅.** `about.astro:27` contém `------` (o fim do frontmatter mais um `---` extra), e o HTML gerado começa com `<!DOCTYPE html>---<html …>`. O texto antes de `<html>` faz o parser abrir o `<body>`, e tudo o que era do `<head>` vai para o body. O Chrome registra: *"Content Security Policy … was delivered via a <meta> element outside the document's <head>, which is disallowed. The policy has been ignored."* O e2e `csp.spec.ts` não pega isso porque só procura violações. É também a causa de SEO 82 e "Boas práticas" 89 nessa página (NF-12).
  **Correção (1 linha):** em `web/src/pages/[...locale]/about.astro:27`, trocar `------` por `---`. Para evitar regressão, adicionar um teste: `expect((await (await request.get(url)).text()).startsWith('<!DOCTYPE html><html')).toBeTruthy()` para todas as páginas do sitemap.
- **NF-09 🟠** O WAF não está anexado (`infra/cdk.json` sem `webAclArn`), e o kill switch desliga a API após 1500 invocações em 5 minutos. Ou seja, um único cliente consegue tirar MCP e contato do ar até reativação manual 📄. **Correção:** associar o web ACL do plano Free antes do deploy e incluir `/openapi.json` e `/.well-known/oauth-*` na regra `api-rate` (`infra/scripts/waf-rules.mjs`).
- **NF-10 🟡** `errorResponses 403 → /404.html` vale para a distribuição inteira (`infra/lib/site-stack.ts:172`). Assim, 403 de CORS e do OriginGuard em `/api/*` viram uma página HTML 404 para os agentes 📄. **Correção:** responder 404 a chave inexistente com uma CloudFront Function/`ResponseHeadersPolicy` só no comportamento padrão do S3 (ou usar OAC com `s3:ListBucket`, que faz o S3 devolver 404 em vez de 403) e remover `errorResponses`.
- **NF-11 🔵** Outros pontos: o CORS restrito também libera `http://localhost:*` em produção (`WebConfig.java`); o cabeçalho `X-Frame-Options: SAMEORIGIN` contradiz `frame-ancestors 'none'` (inócuo); HSTS sem `includeSubDomains`; `/docs/api` libera `https://cdn.jsdelivr.net` inteiro e `'unsafe-inline'` em estilos (`docs/api.astro:8-11`), quando o certo é restringir ao caminho exato do Scalar com SRI ou hospedar o bundle; e logs com `e.toString()` de erros do Resend podem conter o e-mail do remetente (`HireService.java:42`). Positivo ✅: CSP por hash nas demais páginas, `noopener` em todos os `target=_blank`, renderização de Markdown escapada, e `X-Viewer-Address` sobrescrito na borda.

### 5.4 SEO
- **NF-12 🟠 /about sem head válido ✅** (mesma causa de NF-08). O Lighthouse reporta "No `<meta name="viewport">` tag found" e falha em meta description. Canonical, hreflang e OG da página também ficam no body.
- **NF-13 🟡 Meta descriptions longas ✅/📄:** /about e /resume usam o `summary` inteiro (573 caracteres em EN e 665 em PT) e a home tem 203/231. **Correção:** um campo `meta` de ~150 caracteres. Por exemplo, EN: "Senior backend engineer (Java, Kafka, AWS) scaling banking platforms to 200M+ monthly transactions. Resume, case studies and a public MCP server." PT: "Engenheiro backend sênior (Java, Kafka, AWS) que escala plataformas bancárias a 200M+ transações/mês. Currículo, cases e servidor MCP público."
- **NF-14 🔵** O `robots.txt` tem a diretiva `Content-Signal:` desconhecida (o Lighthouse marca erro). É inofensiva para o Google, mas reduz a nota; você pode mantê-la de propósito. Outros pontos: a 404 emite canonical `/404`, hreflang `/pt/404` e `og:image /og/404.png`, que não existem (`Base.astro:50-53`); não há `og:image:alt`; o JSON-LD `jobTitle` usa o slogan (ver CON-13) e `worksFor` está fixo no código; e os twins `.md` podem ser indexados sem canonical (enviar `Link: <html>; rel="canonical"` no `viewer-response.js`).

### 5.5 Consistência visual
- 🔵 O PDF do CV tem fundo/moldura preta e texto "Coursework" ilegível (FUN-04). O título do PDF ("AI-Enabled…") diverge do CV oficial (CON-13).
- 🔵 `site.webmanifest:16` usa `"purpose": "any maskable"` (melhor separar em dois ícones) e não tem `id`, `scope` nem `lang`.

---

## 6. Limitações (o que não pôde ser verificado)

- **Produção:** o site publicado é outro (FUN-01). Cabeçalhos reais do CloudFront (HSTS e `SECURITY_HEADERS`), compressão,
  WAF, kill switch e o comportamento 403→404 em `/api/*` foram avaliados **só no código**.
- **Resend, AWS e Anthropic:** sem credenciais. Idempotência via Resend (422/409 reais), `reply_to` inválido, o fluxo de
  confirmação da newsletter e o Ask Natan (desligado por padrão; `class:list` em `AskNatan.svelte:143` é um bug 📄
  confirmado no JS compilado pela auditoria estática) não foram exercitados de ponta a ponta.
- **WebKit/Safari:** o Playwright do projeto pede o WebKit 2388, e o instalado é o 2215. Não instalei nada fora do projeto. A
  varredura mobile foi feita no Chrome com emulação de dispositivo. Para cobrir iOS, rode `npx playwright install webkit`
  e repita.
- **Leitor de tela real** (VoiceOver/NVDA): não testado. Os achados de acessibilidade vêm do axe e da inspeção de foco.
- **Caixa (maiúsculas/minúsculas):** `/About` → 200 localmente porque o macOS não diferencia caixa. No S3 deve dar 404 (não verificado).

---

## 7. Correções priorizadas

| # | ID | Sev. | Esforço | Ação |
|---|---|---|---|---|
| 1 | FUN-01 | 🔴 | M | Primeiro commit e deploy. Até lá, tirar o link do site do CV e do LinkedIn |
| 2 | NF-08 / NF-12 | 🟠 | XS | `about.astro:27`: `------` → `---` |
| 3 | MOB-01 | 🟠 | XS | `.chip { white-space: normal; overflow-wrap: anywhere; }` ou quebrar o chip AWS |
| 4 | MCP-01 | 🟠 | S | Erro JSON-RPC limpo, sem stack trace |
| 5 | FUN-02 | 🟠 | XS | Logos só linkam estudos de caso existentes |
| 6 | FUN-03 / MCP-02 | 🟠 | S | Teto global consumido depois da validação; `book_intro` com `Origin` estranho recusado |
| 7 | FUN-04 | 🟠 | XS | Regenerar os PDFs no job `web` do CI e corrigir o CSS de impressão |
| 8 | NF-09 | 🟠 | S | Anexar o WAF antes do deploy |
| 9 | CON-01, 02, 13 | 🟠 | XS | Remover afirmações sem lastro e trocar o título para "Senior Backend Engineer" |
| 10 | NF-01 | 🟠 | S | Hero visível sem JS (LCP) |
| 11 | FUN-05, 06, 07; MOB-06 | 🟡 | S | Timeout e renovação de chave no formulário, mensagens i18n na newsletter, foco após o envio |
| 12 | MCP-03 a 07 | 🟡 | S | Validação e idempotência do `book_intro`, `lang` como enum, `evaluate-fit` exigindo `description` |
| 13 | MOB-02, 03, 04 | 🟡 | XS | Overflow nos posts, alvos de toque, fonte mínima |
| 14 | CON-03 a 10, 14 a 18 | 🟡 | XS | Ajustes de texto (tabela da seção 2) e LinkedIn (seção 2.3) |
| 15 | NF-05, 06, 13 | 🟡 | S | ARIA, nome acessível, meta descriptions |
| 16 | FUN-09, 10 | 🟡 | S | `reply_to` só para e-mail válido; falhar o startup sem segredos |
| 17 | Demais 🔵 | 🔵 | — | Ver as seções |

**Testes para evitar regressão** (não existem hoje):
1. Um verificador de links internos sobre `web/dist` (teria pegado FUN-02).
2. Todas as páginas do sitemap começando com `<!DOCTYPE html><html` (NF-08).
3. Projeto Playwright mobile (360/390 px), checando `document.documentElement.scrollWidth <= innerWidth` em todas as rotas (MOB-01/02).
4. `@axe-core/playwright` sem violações `serious` (NF-05/06).
5. Testes de API: JSON-RPC malformado sem `stackTrace` (MCP-01), `prompts/get` sem argumento → erro (MCP-07), e teto global não consumido por 400/403 (FUN-03).
6. Uma etapa do CI falhando quando `cv*.pdf` for mais antigo que `content/profile/*.json` (FUN-04).
7. Lighthouse em perfil mobile, incluindo `/pt` e `/contact`.

---

### Anexo — matriz de testes executados

| Área | Casos | Resultado |
|---|---|---|
| `POST /api/hire` | válido; replay; mesma chave e outro corpo; sem chave 2×; vazio; 121/201/4001 caracteres; brief 9 e só espaços; contato "!!!"; XSS + CRLF + SQL + `${jndi}`; JSON malformado; text/plain; DELETE; tipos errados; 6 interesses; `[null]`; chave de 256 caracteres; chave não-ASCII; honeypot; emoji/RTL/NUL; corpo de 1 MB; 10 concorrentes com a mesma chave; 7 do mesmo IP; teto global | ver FUN-03, 08, 11, 13 e 14; o restante passou |
| `/api/subscribe` | válido, e-mail inválido, vazio, token de confirmação inválido | 202 / 400 / 400 / 400 HTML ✅ |
| `/api/resume.json` | `lang` = en, pt, fr, ptxyz, PT | MCP-06 |
| CORS | `/api/hire` e `/api/mcp` com `Origin` de terceiro; localhost | FUN-03, MCP-02, NF-11 |
| MCP | initialize; tools/resources/prompts list; 4 tools com entradas válidas e inválidas; resource inexistente; prompt sem argumento e com 60 KB; tool e método inexistentes; JSON malformado; batch; sem Accept; GET; > 64 KB; rate limit de `book_intro`; comparação byte a byte com `content/`; busca por telefone e segredos | seção 3 |
| UI | 52 rotas × 3 larguras; duplo clique; rede caída; 503; 422; API travada; newsletter offline (PT); 404 EN/PT/`/work/*`; axe em 10 páginas; Lighthouse mobile em 4 páginas | seções 1, 4 e 5 |
| Edge (serve.mjs) | cabeçalhos de página e 404; `curl` em caminho inexistente | FUN-12, NF-11 |
| Produção | home, 404, `/api/*`, `/cv.pdf`, `/llms.txt`, `/.well-known/mcp/server.json`, sitemap, robots, `POST /api/mcp` | FUN-01 |

---

## 8. Status das correções (08/12/2026)

Implementadas no código local, **sem commit e sem deploy**. Verificação: schema ✓ · `astro check` 0 erros · build 53 páginas ·
e2e 39 ok / 1 pulado (Ask desligado) · API 41 testes, 0 falhas · infra 12/12 + typecheck.

**Corrigido**
- **API/MCP:** MCP-01 (stack trace → JSON-RPC enxuto); `book_intro` valida como `/api/hire`, sem truncar, chave cobre todos os campos e bloqueio de origem cruzada (MCP-02/03/04/05); `lang` como enum; `evaluate-fit` exige descrição; `$schema` fora do currículo servido; tetos globais consumidos só após validação/honeypot/origem (FUN-03); chave automática por conteúdo sem `Idempotency-Key` (FUN-08); `reply_to` só para e-mail válido e 4xx do Resend → 422 sem "tente de novo" (FUN-09); startup falha sem segredos em produção (FUN-10); controles/bidi removidos dos e-mails (FUN-11); `interests` sem nulos e chave ASCII (FUN-13); `code` em todos os erros do Spring (FUN-14); `Accept` errado no MCP explicado.
- **Infra:** terminais recebem o currículo só em `/`, `/pt`, `/resume` e a versão Markdown (ou 404) no resto (FUN-12); WAF cobre `/openapi.json` e `/.well-known/oauth-*` e bloqueia com 429 + `Retry-After` (não 403→404 HTML); `Link: rel=canonical` nos `.md`; CORS `*` nos arquivos para agentes.
- **CI:** PDFs do CV impressos no job de build a partir do conteúdo atual; detector de telefone ampliado. PDFs locais regenerados (FUN-04).
- **Web:** CSP em /about (NF-08); overflow mobile (chips, `.prose`) com teste e2e a 360/390 px (MOB-01/02); logos linkam só para cases existentes (FUN-02); ContactForm com timeout de 15 s, nova chave ao editar, retry em 409/422 e foco no sucesso/primeiro erro (FUN-05/06, MOB-06); newsletter traduzida, `role=status`, `maxlength` e timeout (FUN-07); alvos de toque ≥ 44 px e chips ≥ 12 px em telas de toque (MOB-03/04); i18n das strings fixas (MOB-08); botões flutuantes ocultos e rolagem travada com o menu aberto (MOB-09); marquee parado em toque, sem parada de Tab, e "toque para pular" (MOB-10); `scroll-padding-top` (MOB-11); hero visível sem esperar o JS e fallback de 1 s (NF-01); `MatrixField` a ~12 fps em toque/Save-Data/ocioso e com perda de contexto tratada (NF-03); preload das fontes (NF-04); `aria-label` em spans trocado por texto `sr-only`, nomes acessíveis começando pelo texto visível, `<code>` rolável focável (NF-05/06/07); canonical/hreflang/OG fora das páginas `noindex`; twin `.md` só anunciado quando existe; seletor de idioma da 404 aponta para a home; meta descriptions curtas (NF-13); impressão do currículo com cinza legível; manifest com `purpose` separado; `class:list` do AskNatan.
- **Conteúdo:** CON-01 a CON-15 (título "Senior Backend Engineer · Java · Kafka · AWS", headline, "6+", destaque do servidor MCP no lugar da certificação, URLs reais dos repositórios, `cv-pt.pdf`, MCP Registry como "manifesto pronto", HeroTerminal com `book_intro` real, página AI sem Redis/ChatClient/clientInfo/pgvector como prontos, FAQ, fatos derivados do JSON). Novos testes e2e: doctype de todas as páginas e verificador de links internos.

**Fora do alcance do código (ação manual)**
- FUN-01: publicar o site novo (produção ainda serve o app Angular antigo).
- NF-09: anexar o web ACL do WAF à distribuição (`cdk.json`/conta AWS).
- CON-21: alias de e-mail; LinkedIn: aplicar as correções da seção 3.
- CON-16/17/19: métricas que só o Natan pode confirmar (não inventadas).
- `SITE.repo` aponta para `natanmacielc/natanmacielc`, que só terá o código quando este repositório for publicado.

**Não feito (decisão de design ou esforço maior)**
- MOB-05: controles por toque/teclado nos demos.
- MOB-07: 404 totalmente em PT (precisa de `pt/404.html` + regra no CloudFront).
- NF-02: BootIntro ainda cobre a página no primeiro acesso (remover ou renderizar no servidor é decisão de design).
- Os SLOs em /developers ("99,5% / 30d", "p95 < 300 ms") não são medidos em lugar nenhum: confirmar ou remover.
