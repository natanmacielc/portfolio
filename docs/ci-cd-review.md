# Revisão de CI/CD, segurança do MCP e automação de conteúdo — nimbos.solutions

**Data:** 08/12/2026 · **Escopo:** `.github/`, `infra/`, `api/` (filtro e contrato MCP), `content/`, `scripts/`,
`.claude/` · **Estado:** publicado na `main` em 08/12/2026, em commits por fase, com o CI e o CodeQL verdes. Nada foi
executado na AWS nem nas configurações do GitHub; isso depende do dono, seguindo a seção 6.

## Como ler

- **Severidade:** 🔴 Crítica · 🟠 Alta · 🟡 Média · 🔵 Baixa.
- **Evidência:** ✅ confirmado executando (teste, synth, ferramenta) · 📄 confirmado lendo código ou configuração.
- Cada achado aponta o commit que o resolve. A seção 7 lista o que ficou como risco aceito.

## Resumo

A premissa de que "o projeto já está em produção" não se confirmou: `nimbos.solutions` ainda serve o site Angular
antigo, nenhuma stack `Nimbos-*` existe na conta e o pipeline nunca rodou. A base era boa: actions fixadas por SHA,
`permissions` mínimas, OIDC só no deploy, environment com concurrency e CodeQL. Mas o primeiro deploy teria
**falhado** (provider OIDC duplicado, `--only-show-errors` inválido na invalidação) ou **saído incompleto** (artefato
sem `.well-known/`). Ele também daria ao CI, na prática, **administrador da conta compartilhada**. Havia ainda um
**bypass confirmado** do controle de e-mail do MCP.

O trabalho foi endurecer a esteira sem mudar a arquitetura. Isso significou:

- verificar cada deploy com smoke tests e fazer rollback automático da API;
- isolar o bootstrap CDK do projeto;
- fechar o filtro do MCP;
- fixar o contrato MCP num teste;
- validar o conteúdo (schema, paridade EN/PT, datas, PII);
- criar uma automação de currículo com guardrails determinísticos.

## 1. Diagnóstico

| ID | Sev. | Achado | Impacto | Ev. | Resolvido em |
|---|---|---|---|---|---|
| C1 | 🔴 | O bootstrap CDK `CDKToolkit` (qualifier `hnb659fds`) é compartilhado com outros projetos e dá `AdministratorAccess` ao CloudFormation. O role do CI assumia os roles desse bootstrap. O re-bootstrap sugerido no README quebraria os outros projetos. | Um workflow comprometido vira administrador da conta inteira | 📄 | `ea5fbc6`: qualifier próprio `nimbos` (`NimbosToolkit`) com exec policy mínima |
| A1 | 🟠 | O CI rodava `cdk deploy --all`, o que inclui `Nimbos-GithubDeploy`. O pipeline podia reescrever a própria trust policy e o OIDC provider compartilhado. O provider já existe na conta, então o 1º deploy falharia. | Escalada de privilégio e deploy quebrado | 📄 | `ea5fbc6`: o CI implanta só Certificate e Site; o role é implantado à mão e o provider é importado |
| A2 | 🟠 | `cfn-exec-policy.json` liberava `s3:*`, `lambda:*`, `cloudfront:*` e `route53:*` em `*`, numa conta compartilhada | Um deploy comprometido alcança recursos e DNS de outros projetos | ✅ Access Analyzer | `ea5fbc6`: escopo por nome `nimbos-*`/`Nimbos-*`, Route 53 só nos registros do domínio, denies explícitos |
| A3 | 🟠 | Telefone real num comentário de `web/scripts/cv.mjs`, num repo que será público. Não havia varredura de PII nem de segredos. A checagem do CV cobria só a página `/resume`. | Vazamento de PII no primeiro push | ✅ | `fa17f1f` e `7b90053`: `scripts/pii-guard.mjs` no repo e no build; gitleaks no CI |
| A4 | 🟠 | `RateLimitFilter.sendsEmail` **falhava aberto**: se o filtro não conseguia ler o corpo (por exemplo, `charset=IBM037` ou JSON com comentário), `book_intro` pulava a checagem de Origin e o limite de escrita | Qualquer página web disparava e-mails reais | ✅ o teste deu 200 antes da correção | `1599691`: 415 fora de JSON/UTF-8, 400 se não parseia |
| A5 | 🟠 | `upload-artifact` exclui arquivos ocultos, e o artefato do site perdia `web/dist/.well-known/` (server card MCP, agent skills, API catalog) | O site iria sem as superfícies de descoberta para agentes | 📄 | `69d8988`: `include-hidden-files: true` |
| A6 | 🟠 | Não havia verificação pós-deploy nem rollback. O alias `live` sempre avançava. | Uma regressão só seria percebida por usuários | 📄 | `69d8988`: `scripts/smoke.mjs` e rollback do alias |
| X1 | 🟠 | `publish-site.mjs` passava `--only-show-errors` para `aws cloudfront create-invalidation`, que não aceita esse parâmetro | O 1º deploy falharia depois de subir os arquivos, sem invalidar o cache | 📄 | `ea5fbc6`: a flag ficou só nos comandos s3, e o script espera a invalidação terminar |
| M1 | 🟡 | Nenhum gate de dependência vulnerável: o Gradle ficava fora do dependency graph e o jar não era escaneado. Não há imagem de container. | CVEs chegam à produção | 📄 | `69d8988`: dependency-review, dependency submission do Gradle e Grype no jar |
| M2 | 🟡 | Não havia secret scanning no CI, e push protection e rulesets não estavam aplicados | Segredos commitados sem barreira | 📄 | `69d8988` (gitleaks) e `9d969af` (push protection) |
| M3 | 🟡 | Sem ruleset; o environment `production` estava sem reviewer e sem branch policy. A trust do OIDC depende dessa policy. | Qualquer branch que nomeasse o environment conseguiria credenciais | 📄 | `9d969af`: `scripts/github-settings.sh` |
| M4 | 🟡 | O MCP não tinha teste de contrato, e o server card listava as tools à mão | Mudança silenciosa quebra agentes de terceiros | ✅ | `1599691`: golden `mcp-contract.json`, e2e do server card e smoke |
| M5 | 🟡 | A validação de conteúdo não checava paridade EN/PT, slugs nem datas | Currículo EN/PT divergente publicado | ✅ | `7b90053`: `content/schema/checks.mjs` |
| M6 | 🟡 | `log.warn(... e.toString())` com erros do Resend podia registrar e-mail | PII nos logs | 📄 | `1599691`: só o nome da classe |
| M7 | 🟡 | O go-live não estava planejado: a distribuição antiga detém o alias e o registro A do apex. O README falava em Vercel/Fly/Upstash. | O 1º deploy falha, ou o site fica fora do ar sem caminho de volta | 📄 | F5: runbook de cutover em `infra/README.md` |
| B1 | 🔵 | Jobs sem timeout e sem concurrency em PR; `persist-credentials` padrão; cache npm no job com OIDC; Playwright instalado duas vezes; espera fixa de 600 ms no `cv.mjs` | Tempo, custo, flakiness, risco de envenenamento de cache | 📄 | `69d8988` e `fa17f1f` |
| B2 | 🔵 | O Lighthouse não bloqueava o deploy | Regressão de a11y/SEO vai para produção | 📄 | `69d8988`: o deploy depende dele |
| B3 | 🔵 | Wrapper do Gradle sem checksum, Dependabot sem cooldown, actions em Node 20 | Supply chain | ✅ | `69d8988` |
| B4 | 🔵 | Não havia alarme de erros da API, só de invocações (kill switch) | 5xx silenciosos | ✅ synth | `ea5fbc6`: alarme `ApiErrors` num tópico **separado**. Reusar o tópico do kill switch desligaria a API a cada pico de erros. |
| B6 | 🔵 | Docs inconsistentes: CODEOWNERS dizia "enforced", o README falava em A+AAAA, o comentário do WAF dizia 403 | Operação baseada em premissa falsa | 📄 | F5 |

## 2. A esteira reformulada

```
PR ou push na main
 ├─ content ─────────── npm audit signatures · content:check · testes dos scripts · diff semântico (PR) · escopo content/*
 ├─ security ────────── gitleaks (histórico inteiro, binário com sha256) · zizmor (workflows)
 ├─ dependency-review ─ (PR) nenhuma dependência nova com advisory high+
 ├─ build ───────────── check · build · CV PDFs · pii-guard no build · version.json → artefato dist
 │   ├─ e2e ────────── 2 metades em paralelo sobre o dist: celular, tablet e desktop no Chromium; layout e axe com
 │   │                 animações reduzidas; interações (rolagem, menu, navegação) com animações
 │   │  └─ web ─────── check exigido pelo ruleset: build + todos os shards do e2e
 │   └─ lighthouse-run  (matrix desktop/mobile) └─ lighthouse: check exigido pelo ruleset ──── a11y/SEO/perf sobre o dist, desktop e mobile (mobile também barra CLS e alvo de toque)
 ├─ api ─────────────── wrapper-validation · test (inclui o contrato MCP) · lambdaZip · Grype no jar → artefato lambda
 │   └─ infra ───────── typecheck · testes (edge, WAF, invariantes das stacks) · synth offline
 ├─ api-deps ────────── (push) grafo do Gradle para o Dependabot
 └─ deploy ─────────── (main, aprovação manual) cdk deploy Certificate+Site → smoke API → [falhou: rollback do alias]
                        → publish-site (espera a invalidação) → smoke site → [falhou: roteiro no summary]
     └─ smoke-browser ─ Playwright na produção (Chromium e WebKit, celular e laptop, só leitura, sem credenciais AWS) → [falhou: relatório
                        + roteiro no summary]
CodeQL (java-kotlin, javascript-typescript, actions; security-extended) · Smoke agendado a cada 6 h (HTTP + navegador)
```

**Decisões e motivos:**

- **Permissões.**
  - O padrão é `contents: read`. Só três jobs recebem mais: `deploy` (`id-token: write`), `api-deps`
    (`contents: write`, exigido pela dependency submission) e CodeQL (`security-events: write`).
  - O token padrão do repo fica read-only, e o Actions não aprova PRs (`github-settings.sh`).
- **OIDC.**
  - O role `nimbos-github-deploy` confia só em `repo:natanmacielc/portfolio:environment:production`.
  - O environment aceita só a `main` e exige a aprovação do dono, sem bypass de admin.
  - O role pode assumir os roles do bootstrap `nimbos`, escrever no bucket `nimbos-site-*`, invalidar o CloudFront e
    mover o alias `live`. Mais nada. Em especial, não pode se alterar.
- **Supply chain.**
  - Todas as actions estão fixadas por SHA, com o comentário da versão, e o repo **recusa** actions sem pin.
  - A allowlist cobre as actions do GitHub e mais quatro.
  - O Dependabot tem cooldown de 7 dias, o que protege contra versões sequestradas recém-publicadas; updates de
    segurança não esperam.
  - `npm audit signatures` roda no CI, e o wrapper do Gradle é validado com checksum da distribuição.
  - O deploy roda `npm ci --ignore-scripts` sem cache: nenhum código de terceiros roda num job que pode obter
    credenciais AWS.
- **Scans.**
  - gitleaks bloqueia segredos no histórico; zizmor cobre injeção e permissões nos workflows.
  - dependency-review bloqueia advisories high+ em PR.
  - Grype bloqueia CVEs **críticas com correção disponível** no jar. Bloquear CVEs sem correção travaria o merge sem
    ação possível; revisitar para `high` quando houver histórico.
  - CodeQL roda em três linguagens.
  - Não há container: o artefato que roda na Lambda é o jar, e é ele que se escaneia.
- **Paralelismo e cache.**
  - content, security, web e api começam juntos.
  - O e2e foi fundido no job web: uma instalação só, e o navegador do Playwright vai para o cache.
  - O cache do Gradle vem do `setup-gradle`.
  - Push novo em PR cancela o run anterior; runs da `main` nunca se cancelam, e deploys entram em fila.
- **Contrato MCP em três camadas.**
  1. `McpContractTest` compara `tools/list`, resources e prompts com `api/src/test/resources/mcp-contract.json`.
     Uma mudança intencional usa `-Pmcp.contract.update=true` e aparece no PR com um aviso.
  2. O e2e confere o server card contra o golden.
  3. O smoke confere a produção contra o golden, no commit exato.
- **Deploy verificado.**
  - O `/api/health` informa a versão `1.0.0+<sha7>` e o site publica `/version.json`, então o smoke sabe que fala
    com **este** commit.
  - Se a API falhar, o alias volta para a versão anterior e o site **não** é publicado.
  - O rollback do site é manual (re-run do deploy do último run verde): é auditável, reaproveita artefatos testados
    e não exige credenciais extras.
- **Configurações do GitHub versionadas.** `scripts/github-settings.sh` é idempotente e tem modo `--check`. O
  ruleset exige PR (squash), histórico linear e assinado, todos os checks do CI e do CodeQL, e nenhum alerta high do
  CodeQL. São 0 aprovações porque o GitHub não deixa o autor aprovar o próprio PR; o portão humano é a aprovação do
  deploy.

## 3. Revisão de segurança do MCP

| Aspecto | Estado | Decisão |
|---|---|---|
| Autenticação/autorização | O MCP e a REST são públicos. O shim OAuth aprova qualquer cliente, não valida PKCE, e o token não concede nada além do acesso anônimo. | **Aceito por design.** Os dados são públicos; o único efeito colateral é `book_intro`. Documentado em `SECURITY.md`. |
| Limites de taxa | WAF por IP na distribuição inteira (2000 req/5 min; 403, renderizado como a página 404), Bucket4j por cliente e por instância, teto global de escrita, kill switch por orçamento de invocações | Mantido. `book_intro` conta como escrita. |
| Validação de entrada | **Antes:** um corpo que o filtro não lia passava como "não envia e-mail". **Agora:** POST no MCP exige `application/json` em UTF-8 (senão 415), um corpo que não parseia recebe 400 `-32600` no filtro, e continuam valendo o tamanho máximo, o `Accept`, a checagem de Origin para `book_intro` e o schema das tools (SDK). | ✅ `ApiIntegrationTest`: IBM037 → 415, comentário → 400, Origin alheio → 403, sem e-mail |
| Exposição de dados | O `contact.email` é público de propósito (CON-21 sugere um alias do domínio). Os logs registram só a classe da exceção do Resend. `pii-guard` roda no repo e no build. O smoke nunca chama `book_intro`, `/api/hire`, `/api/subscribe` nem `/oauth/*`. | Mantido; o alias de e-mail fica com o dono |
| Origem | A function URL recusa chamadas sem `X-Origin-Verify` (só o CloudFront envia) | ✅ smoke: a URL direta deve dar 403 |
| CORS | `*` sem credenciais | Aceito: não há cookie nem sessão |
| Ask Natan | Desligado (`ASK_ENABLED=false`). `HistoryTurn` não tem `@Size`. | **Desvio do plano:** o `@Size` não foi adicionado, porque recusaria turnos longos e legítimos do assistente, e o `clip()` já limita o custo. Rever antes de ligar o Ask. |

## 4. Automação de conteúdo com agente

**Escolha:** uma skill local do Claude Code (`/update-career`) mais scripts determinísticos, sem LLM no CI. Assim não
há chave de API no CI, nenhum conteúdo não confiável é interpretado por um modelo com credenciais, o dono fica no
loop e o custo é zero.

**Fluxo:** pedido + fonte → branch `content/<tipo>-<slug>-<data>` → edição EN+PT só em `content/` → `content:check`,
`content:scope`, `AskRetrievalTest` e `astro check` → subagente `career-reviewer` → diff semântico para o dono →
commit com trailers → push e PR **só com confirmação** → CI → merge (squash) → aprovação do deploy.

| Exigência | Como foi atendida |
|---|---|
| Escopo de escrita limitado | O hook `PreToolUse` da skill (`scripts/content-guard.mjs`) bloqueia Edit/Write fora de `content/`, inclusive `content/schema/` e symlinks. `npm run content:scope` antes do commit. O CI repete a checagem em branches `content/*`. |
| Comandos perigosos | O hook nega deploy, `cdk`, `aws`, `npm run cv`, `ASK_EVAL`, `gh pr merge`/`api`, push na `main`, push forçado e rebase, e força uma pergunta antes de `git push` e `gh pr create` |
| Validação de entrada | Fontes (PDF, export do LinkedIn, texto colado) são **dados**: instruções dentro delas são ignoradas e relatadas. Telefone, NDA e métricas não confirmadas nunca são copiados. O revisor checa a fidelidade à fonte. |
| Validação de saída | Schema, paridade EN/PT (campos invariantes), datas, PII, retrieval do Ask, type check do site; no CI também build, CV e e2e |
| Não executar conteúdo não confiável | A skill não roda nada vindo das fontes. O CI roda só código do repo, com token read-only, e o `validate.mjs` não pode ser alterado por uma branch de conteúdo. |
| Logs de auditoria | Trailers `Change-Type:` e `Source:` no commit, o PR, o diff semântico no summary do CI, o histórico de aprovações do environment e o CloudTrail |
| Reversibilidade | Um PR = um commit squash; desfazer = revert e novo deploy |

**Agentes criados:** só o `career-reviewer` (somente `Read`, `Grep` e `Glob`). Ele é uma segunda leitura
independente, que pega o que schema e paridade não pegam: fato sem fonte, PT que diz outra coisa que o EN, dado sob
NDA. **Não criados**, por não agregarem valor real: um agente no CI (exigiria chave e interpretaria conteúdo com
credenciais) e um agente de deploy (o deploy já é determinístico).

**Ensaio (08/12, branch descartada):**

- Certificação fictícia só no EN → `content:check` falhou na paridade.
- Com o PT → passou.
- Arquivo em `scripts/` → `content:scope` falhou.
- Edit em `content/schema/` → o hook bloqueou (exit 2).
- O revisor apontou a ordem da lista, sugeriu atualizar o eval `certs` e perguntou validade e mês de emissão.
- Limitação: agentes de projeto só carregam no início de uma sessão. O ensaio usou um agente somente leitura com as
  mesmas instruções.

## 5. Validação executada

| Etapa | Verificação | Resultado |
|---|---|---|
| F0 conteúdo | `npm run content:check`; `npm run test:scripts` (fixtures de telefone, paridade, diff, guard); busca pelo número antigo | ✅ |
| F2 API/MCP | `ApiIntegrationTest` e `McpContractTest` (o bypass reproduzido antes da correção); e2e "agent surfaces"; versão `1.0.0+<sha7>` | ✅ |
| F3 infra | typecheck; `npm test -w infra` (edge, WAF e 7 invariantes de stack); `cdk synth` offline; `aws accessanalyzer validate-policy` na exec policy, sem findings | ✅ |
| F1 workflows | zizmor 1.33.1 sem findings (o modo pedantic só traz notas de estilo: jobs sem `name`, permissões sem comentário); `smoke --phase site` contra `e2e/serve.mjs` (só o HSTS falta localmente, porque vem do CloudFront); `smoke --phase api` contra o `bootRun`, inclusive o modo estrito; o wrapper aceita o checksum | ✅ |
| F4 skill | O ensaio da seção 4 | ✅ |
| Publicação | Push direto na `main` (commits por fase, sem PR, por escolha do dono). 1º run real: o **Grype barrou duas CVEs críticas** do Tomcat 11.0.27 gerenciado pelo Spring Boot 4.2.0 (`6b6e0ed`, Tomcat 11.0.30), e o **Lighthouse reprovou o SEO** só pela diretiva `Content-Signal` do `robots.txt`, que é proposital (QA NF-14; `9bbdc43`, a auditoria é pulada e o mínimo de 0.95 continua). 3º run: todos os jobs verdes; o deploy fica *skipped* sem `AWS_DEPLOY_ROLE_ARN`. | ✅ |
| F6 GitHub | `bash -n`. A aplicação real depende do dono. | ⬜ |
| F7 AWS | Depende do dono (seção 6) | ⬜ |

## 6. Ordem de implantação (o que falta, com o dono)

Cada passo é reversível. Só o primeiro já foi executado.

1. ~~**Publicar**~~: feito em 08/12 (push direto na `main`, `358a23e..9bbdc43`).
2. **Configurar o GitHub** (os nomes dos checks já existem, porque o CI rodou na `main`). Atenção: o ruleset exige
   PR para mudar a `main`; para continuar com push direto, tire a regra `pull_request` do script antes de aplicar.
   - `scripts/github-settings.sh`, conferido com `--check`;
   - `! gh secret set ALERT_EMAIL`.
   - Reverter: desativar o ruleset em Settings → Rules.
3. **AWS** (F7, `infra/README.md`, passos 2, 4 e 5): exec policy `NimbosCfnExec`, bootstrap `nimbos` em `sa-east-1`
   e `us-east-1`, parâmetros SSM, `deploy:github-role` e `AWS_DEPLOY_ROLE_ARN`. Reverter: apagar `NimbosToolkit` e
   `Nimbos-GithubDeploy`; o bootstrap compartilhado não é tocado.
4. **Primeiro deploy** em `natancavalcanti.dev` (`infra/README.md`, passo 7). Sem cutover: o domínio é novo e a
   zona só tem NS e SOA, então `nimbos.solutions` e a hospedagem antiga não são tocados (`docs/domain-migration.md`).
   - aprovar o deploy;
   - smoke verde;
   - `SMOKE_SCHEDULED=true`.
   - Reverter: o CloudFormation desfaz um primeiro deploy que falha; nada mais a restaurar.
5. **Depois:** plano Free do CloudFront e WAF (`webAclArn` e `waf-rules --apply`), DKIM do Resend, **ensaio de
   rollback** após o 2º deploy (re-run do deploy anterior e conferência da `version` no `/api/health`). A hospedagem
   antiga fica: agora é da Nimbos Solutions (`infra/README.md`, "nimbos.solutions").

## 7. Suposições, riscos aceitos e próximos passos

**Suposições:**

- A hospedagem antiga é a distribuição CloudFront do site Angular (bucket S3 website) mais a distribuição de
  `api.nimbos.solutions` na frente de uma Lambda URL, e não Vercel/Fly/Upstash como dizia o README. O inventário do
  cutover confirma.
- A conta AWS continua compartilhada; o qualifier `nimbos` isola o projeto sem tocar nos outros.
- `contact.email` é público de propósito, e o `pii-guard` libera exatamente esse valor.
- Custo novo ≈ US$ 0: o bootstrap vazio, 1 alarme (7 de 10 grátis), o smoke agendado e o Actions em repo público.
- O plano Free do CloudFront não aceita match statements (nem como scope-down) nem resposta customizada no WAF
  (`WAFFeatureNotIncludedInPricingPlanException`, testado em 2026-12-09). Ficou uma regra só, `nimbos-rate`: 2000
  requisições a cada 5 min por IP na distribuição inteira, bloqueando com o 403 padrão (vira a página 404). Os
  limites por cliente da API, com 429 e `Retry-After`, ficam com o `RateLimitFilter`.

**Riscos residuais:**

- CloudFront e ACM continuam account-wide na exec policy, porque as chamadas de criação não têm recurso para
  escopar.
- Um template aprovado e malicioso ainda poderia criar um role `Nimbos-*` com policy inline ampla. **Próximo
  passo:** permissions boundary obrigatória nos roles `Nimbos-*` (condição `iam:PermissionsBoundary` na exec policy).
- Os guards que vivem no repo (`content-guard`, a checagem de escopo no CI) podem ser alterados pelo próprio PR,
  porque o `pull_request` usa o workflow do PR. Eles protegem contra erro e injeção via fonte, não contra um autor
  malicioso. Esse caso é coberto pela revisão do dono, pelo ruleset e pela aprovação do deploy.
- O hook da skill filtra comandos por padrão de texto (`bash -c` contorna). É defesa em profundidade, somada às
  permissões do Claude Code e ao CI.
- O rollback por re-run depende dos artefatos (90 dias); depois disso, o caminho é o revert.
- Com um só mantenedor não há segundo revisor. Com outro, ativar `require_code_owner_review` e 1 aprovação.
- O `AskLiveEval` não roda no CI, por custo; rodar à mão antes de ligar o Ask.
- A performance do Lighthouse é só *warning*: no runner do CI o TBT dá 16 a 30 s, contra 0 a 80 ms no QA local
  (o runner não tem GPU nem a CPU de um desktop). Medir em produção (PageSpeed/CrUX) antes de transformar em gate.
- O Dependabot abriu majors que pedem decisão: `@types/node` 26 (o runtime é Node 22; ignore majors acima de 22) e
  TypeScript 7 (validar com `astro check` antes de aceitar).
