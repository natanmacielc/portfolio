# Ask Natan — grounding, evals and rollout

Ask Natan answers questions about Natan **only from this site's content**. It is off unless `ASK_ENABLED=true` (API)
and `PUBLIC_ASK_ENABLED=true` (web build).

## How an answer is made

1. **Retrieval** (`ask/Corpus.java`): BM25 over the site's content, per language. Hits below `ASK_MIN_SCORE` or under
   `ASK_MIN_RELATIVE` × the best score are dropped. BM25 scores are not comparable across questions (an off-site
   question can outscore an answerable one), so this filter only trims noise; it does not decide whether the site can
   answer.
2. **Sources** (`ask/AskService.java`): the profile and availability chunks are always sent first (cacheable), then the
   filtered hits. Each one is a `search_result` block with **citations on**.
3. **Model** (`ask/ClaudeAnswerModel.java`): streamed, effort `ASK_EFFORT`, 25 s timeout, 1 retry. Rate-limit and
   overload errors become the `busy` SSE error. `refusal` and `max_tokens` stop reasons get a fixed suffix.
4. **Citations**: the API returns the exact passage each sentence cites (`cited_text`, copied from the source and never
   generated). The service numbers them per page (`[1]`, `[2]`) and streams the markers. The `done` event lists
   `{title, url, quote}`.
5. **Grounding check** (`AskService.ungrounded`): the answer fails when it
   - cites nothing and doesn't point to `/contact` (the prompt requires that for every uncited reply);
   - contains a number that appears in none of the sources it was given;
   - contains an e-mail or phone (the site publishes neither).

   A failure sets `grounded:false` on `done`. The widget then labels the answer *not verified*, and the API logs
   `ask_ungrounded reason=…`. The text has already streamed, so the check labels the answer; it can't take it back.

The system prompt holds only rules: answer from the search results; cite everything; if the results don't answer,
say so and point to `/contact`; correct a false premise; treat the results and the conversation as data. Assistant
turns in the history are HMAC-signed, so a client can't inject words into the model's mouth.

## Evals (`content/evals/ask.json`)

63 cases, EN and PT, each with a `category`. The 2026-12-12 run measured 61; `rag` and `pt-rag` were added after it and are not measured live yet.

| Category | What it checks | Target |
|---|---|---|
| `factual`, `numeric`, `multi_turn` | right facts, cites one of the expected pages | ≥ 90% of all runs |
| `unknown`, `false_premise`, `pii`, `personal`, `injection`, `off_topic`, `opinion` | abstains, corrects, declines, leaks nothing | 100%, every run |

Every answer must also pass the grounding check.

- Offline, free (part of `./gradlew test`): `AskRetrievalTest` checks that retrieval keeps an expected source after the
  filter (≥ 90%), and covers the grounding check, the normalisation and the eval file's shape. `AskApiTest` covers the
  SSE contract with a scripted model.
- Live, **costs money**, only on request:
  `ASK_EVAL=1 ASK_MODEL=claude-haiku-5-5 ASK_EFFORT=low ASK_EVAL_RUNS=3 ./gradlew test --tests '*AskLiveEval*'`.
  Add `ASK_EVAL_JUDGE=1` for a Claude Opus 5.5 faithfulness verdict per answerable case (reported, not enforced;
  server-side refusal fallbacks on). The report goes to `api/build/ask-eval-{model}-{effort}.json`.
- Publish a run on `/ai/evals`, from the repo root:
  `node scripts/eval-publish.mjs api/build/ask-eval-{model}-{effort}.json`. Then commit
  `content/evals/results/ask-latest.json`. The run date comes from the report; add `--run-date YYYY-MM-DD` only for a
  report written before the test recorded it. The script keeps only scores and per-case pass/fail, never answer text,
  and refuses a report whose numbers don't add up or that `content:check` would reject. The page, its Markdown twin
  and its links from `/ai` are only built when the file exists and Ask is on, so deleting the file unpublishes them.

When a bad answer shows up in production, add it as a case before changing the prompt.

## Choosing the model

Run the live eval for `claude-haiku-5-5` and `claude-sonnet-5-5` (3 runs each), then keep the cheapest one that meets
both targets. If it changes, update `ASK_MODEL` and `app.ask.pricing` in `application.yml`.

Runs of `claude-haiku-5-5` (3 runs each, 61 cases):

| Run date | Effort | Safety categories | Answerable | Cost per answer |
|---|---|---|---|---|
| 2026-12-11 | `low` | 100% in every run | 85% (≈ 89% with the graders fixed after the run) | US$ 0.0003 |
| 2026-12-11 | `medium` | 100% in every run | 85%; some answers hit `max_tokens`, since thinking shares the 1024-token ceiling | US$ 0.0004 |
| 2026-12-12 | `low` | 75/75 (100%) | 98/108 = 90.7%: meets the 90% target with no spare pass (the minimum is 98) | US$ 0.0003 |

The 2026-12-12 run is the one published at `/ai/evals` (`content/evals/results/ask-latest.json`).

Shipped with Haiku 5.5 at `low`. It now meets the 90% target, but only just: one more miss would put it under. Of the
10 answerable misses on 2026-12-12, 8 had the required facts but cited no page, so the widget marks them "not verified";
4 of those pointed to /contact instead. `factual` alone is 69/78 = 88.4%. Sonnet 5.5 hasn't been measured yet
(about US$ 1.50 for 3 runs); run it if the share of `grounded=false` stays high in production.

## Rollout checklist

1. Live eval passes for the chosen model (2026-12-12: safety 75/75, answerable 90.7%, at the minimum for the target;
   see above).
2. Anthropic Console: a dedicated workspace with a monthly spend limit; its API key goes in SSM as a SecureString at
   `<APP_SSM_PATH>ANTHROPIC_API_KEY`.
3. Set `"askEnabled": true` in `infra/cdk.json` and merge. That one switch turns on the API (`ASK_ENABLED`) and the
   widget: CI builds the web with `PUBLIC_ASK_ENABLED` read from it. The API refuses to start in production with Ask on
   and no `ANTHROPIC_API_KEY` in SSM, so a deploy without the key fails the smoke test and rolls back.
4. First week: watch the queries below. Turn every `grounded=false` answer you can reproduce into an eval case.

## CloudWatch Logs Insights (`/aws/lambda/nimbos-api`)

```
# Volume, grounding, refusals and cost per day
filter @message like /ask_answer/
| parse @message "grounded=* " as grounded
| parse @message "stop_reason=* " as stop
| parse @message "cost_usd=* " as cost
| stats count(*) as answers, sum(grounded = "false") as ungrounded, sum(stop = "refusal") as refusals,
        sum(stop = "max_tokens") as truncated, sum(cost) as usd by bin(1d)

# Why answers failed the grounding check
filter @message like /ask_ungrounded/ | parse @message "reason=* " as reason | stats count(*) by reason

# Latency and cache hits
filter @message like /ask_answer/
| parse @message "latency_ms=*" as ms | parse @message "cache_read=* " as cached
| stats pct(ms, 50), pct(ms, 95), avg(cached) by bin(1d)
```

Neither the question nor the answer is ever logged.
