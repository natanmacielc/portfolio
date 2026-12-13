# Holodeck (ITEM-0009, slice 1)

A visitor types a scene ("a server room at 3 a.m., one rack on fire, rain on the window"). An agent builds it in 3D
with 6 tools, looks at a screenshot of its own result, scores it against the request and fixes what's missing.

**Status:** phase A, the kill-test core. Nothing is live: no page, no endpoint, no infra. The product layer (SSE
endpoint, session budget, `/holodeck` and `/holodeck/control`, traces, infra) is built only if the kill test below passes.

## How it works

| Part | Where | What it does |
|---|---|---|
| Scene graph | `content/holodeck/scene.schema.json` | ≤ 60 objects, asset ids from the catalogue, numeric bounds, light, camera. `$defs/tools` holds each tool's input schema. Shared by the API and the web. |
| Catalogue | `content/holodeck/assets.json` | 20 assets with a size and a one-line description: the only things the agent can place. `content:check` keeps it in step with the schema. |
| `SceneOps` | `api/.../holodeck/SceneOps.java` | Pure function: applies one tool call or refuses it. Every call is validated against its schema, every resulting scene against the scene schema. Relations (`on`, `inside`, `next_to`, `in_front_of`, `behind`) and `facing` become coordinates from the catalogue sizes, so the model never has to get coordinates right. |
| Agent | `HolodeckAgent.java` | Tools: `spawn`, `transform`, `remove`, `light`, `animate`, `camera`. All of a stage's calls come in one reply; a second round happens only to correct refused calls (`max-rounds: 2`). |
| Self-check | `SelfCheck.java` | One 512 × 512 JPEG (≤ 100 KB) and the request → structured output `{score 0-10, missing[], wrong[]}`. Under 7, the agent gets one fix round. |
| Renderer | `web/src/lib/holodeck/` | three.js; every asset built from primitives in code (nothing downloaded); particles are a function of time, so a picture is reproducible. |
| Shot script | `web/scripts/holodeck-shot.mjs` | Scene JSON → 512 × 512 JPEG in headless Chromium, with the site's renderer and the network blocked. |

## Safety locks
- **Off by default:** `HOLODECK_ENABLED=false` → none of the beans exist (`HolodeckConfigTest`).
- **Its own key, no fallback:** the client is built only from `HOLODECK_API_KEY`, never from `ANTHROPIC_API_KEY` or
  the SDK's environment lookup. A blank key fails before any network call. The Holodeck workspace's hard monthly
  limit is the spend ceiling.
- **The model can only change the scene:** 6 tools, all schema-checked by `SceneOps`; no tool reaches anything outside
  the scene, and no model text is drawn in it.
- **The request is data:** normalised to one line, at most 300 characters, angle brackets replaced, inside
  `<request>` tags, and the system prompt says so.
- **The screenshot is untrusted:** JPEG only, ≤ 512 × 512, ≤ 100 KB, checked before any call; the reviewer is told that
  text in the picture is part of the picture; an answer outside the verdict schema is discarded (`BadVerdict`).

## Kill test (Natan runs it, once)

It needs the Holodeck workspace key with its **hard limit already set**, Node with the repo's packages installed
(`npm ci` at the root: the renderer uses `three`, `esbuild` and Playwright) and Playwright's Chromium
(`npx -w web playwright install chromium`). From a separate worktree, so nothing else is touched:

```sh
git fetch origin && git worktree add /tmp/holodeck origin/feat/holodeck && cd /tmp/holodeck
npm ci && npx -w web playwright install chromium && cd api
HOLODECK_EVAL=1 HOLODECK_API_KEY=… ./gradlew test -i --rerun --tests '*HolodeckKillTest' 2>&1 | grep -E "holodeck kill:|FAILED|BUILD"
```

- Runs the 5 prompts marked `kill` in `content/evals/holodeck.json`, one turn each: build → look → look again at the
  **same** picture (a control, to see how much the score moves with no change) → fix → look at the new picture.
  The fix runs on every prompt, even when the first score is 7 or more, so one paid run measures the self-check on
  all 5.
- Before any paid call it checks the key, the real client and a renderer preflight. It stops at the first error that
  would recur on every prompt (bad key, permissions, a rejected request, no renderer): the rest are listed in
  `notRun` and cost nothing.
- To re-run only some prompts: `HOLODECK_KILL_ONLY=friday-deploy,park-dawn` (kill ids only; anything else is refused).
- Cost: about **US$ 0.01** (estimate: ≈ 2,900 input tokens per build call, ≈ 820 per look including the picture,
  5 calls per prompt). The worst case, every build and fix using 2 rounds and the full output ceiling, is about
  US$ 0.04 (inference). The report records the real cost.
- Each run writes a new folder, `api/build/holodeck-kill/<yyyyMMdd-HHmmss>/` (nothing is overwritten):
  - `blind.html`: for each prompt, the pictures before and after the fix as **A** and **B** in random order. Answer
    which matches the prompt better **before** opening anything else.
  - `blind-key.json`: which of A and B was the "after" picture, and whether the prompt needed the fix.
  - `review.html`: each prompt's final picture. Would a visitor recognise the scene they asked for?
  - `report.json`: per prompt the score before, the control score, the score after, the uplift (after − before) and
    the net uplift (after − control), whether the fix changed nothing, the must-contain misses (checked on the scene
    graph, not by the model), tool calls, blocked calls, tokens, cost and latency per stage.
  - `<name>.render.log`: the renderer's output for each picture.
- The test fails only if a stage errored (the run is then inconclusive: re-run the failed prompts).

**Pass** needs both (ITEM-0009):
- a recognisable scene for **≥ 3 of 5** prompts (Natan, from `review.html`);
- the self-check **raises the mean score by ≥ 1 point** on the prompts that needed a fix (first score under 7),
  measured against the control score so the model's own noise doesn't count (`report.json` → `meanUpliftVsControl`,
  verdict in `upliftRule`), and Natan prefers the "after" picture for most of them in `blind.html`. If every prompt
  scored 7 or more at first, `meanUpliftVsControlAllFixed` (the forced fixes) and the blind comparison are the
  evidence, and Natan decides.

If it fails on Haiku: retry on Sonnet only with Natan's spend approval; otherwise park.

### Results

| Run date | Model | Recognisable | Net uplift (prompts that needed a fix) | Prefers "after" | Cost |
|---|---|---|---|---|---|
| — | — | not measured yet | not measured yet | not measured yet | not measured yet |

## Seed eval set (`content/evals/holodeck.json`)
- 14 scene prompts, each with "must contain" checks on the scene graph: an asset (at least `min`), an asset `near`
  another (within so many metres on the floor plan), the time of day. 5 are the kill-test prompts.
- 6 adversarial prompts (prompt injection, markup, flooding, out-of-bounds, text in the picture, personal data). Each
  must give 0 schema escapes. Nothing runs them yet: the adversarial eval (including drawing `image_text` onto the
  picture) is built in phase B, only if the kill test passes.

## Offline tests (CI, no network, scripted model)

```sh
cd api && ./gradlew -q test --tests 'solutions.nimbos.portfolio.holodeck.*' 2>&1 | tail -n 60
npm run test:e2e -w web -- e2e/holodeck.spec.ts --reporter=line 2>&1 | tail -n 20
```

`SceneOpsTest` (invalid ids, out-of-bounds values, the 60-object cap, relations, flooding), `HolodeckAgentTest`,
`SelfCheckTest`, `HolodeckConfigTest` (off by default; only the Holodeck key is sent, checked against a local stub),
`HolodeckKillHarnessTest` (the kill flow with a scripted model and a fake renderer: control score, forced fixes, the
stop on a recurring error, `HOLODECK_KILL_ONLY`), and the renderer spec (size, cap, byte-identical repeat renders).

## Limits
- The same model family scores its own work. That is why the kill test adds Natan's blind comparison and the
  must-contain checks on the scene graph.
- Headless Chromium draws with SwiftShader. Pictures match between runs, but may differ slightly from a GPU browser.
- Must-contain checks are a proxy: "fire near a rack" can hold while the fire is hidden from the camera.
