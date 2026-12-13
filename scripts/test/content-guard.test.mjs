import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bashVerdict, hookVerdict, isContentData } from '../content-guard.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const edit = (file_path) => ({ tool_name: 'Edit', cwd: ROOT, tool_input: { file_path } });

test('content data is content/ without the schema and without escapes', () => {
  for (const ok of ['content/profile/resume.json', 'content/work/pt/x.md', 'content/evals/ask.json']) assert.ok(isContentData(ok), ok);
  for (const no of ['content/schema/validate.mjs', 'content', 'content/../api/x', 'api/build.gradle.kts', '.github/workflows/ci.yml', 'scripts/content-guard.mjs'])
    assert.ok(!isContentData(no), no);
});

test('the hook allows edits to content data only, relative or absolute', () => {
  assert.equal(hookVerdict(edit(`${ROOT}content/profile/resume.json`)).decision, 'allow');
  assert.equal(hookVerdict(edit('content/blog/en/new-post.mdx')).decision, 'allow'); // a new file in a new place
  for (const path of [`${ROOT}content/schema/checks.mjs`, `${ROOT}content/../.github/workflows/ci.yml`, '/etc/hosts', `${ROOT}CLAUDE.md`])
    assert.equal(hookVerdict(edit(path)).decision, 'deny', path);
  assert.equal(hookVerdict({ tool_name: 'Write', cwd: ROOT, tool_input: { file_path: 'web/src/x.ts' } }).decision, 'deny');
});

test('shell commands: no deploys, cloud, CV or history rewrites; pushing asks', () => {
  for (const c of ['npm run deploy -w infra', 'npx cdk deploy', 'aws s3 ls', 'npm run cv -w web', 'ASK_EVAL=1 ./gradlew test',
    'MCP_AGENT_EVAL=1 ./gradlew test --tests McpAgentLiveEval', 'HOLODECK_EVAL=1 ./gradlew test --tests HolodeckKillTest', 'git push --force origin content/x', 'git push origin main', 'git reset --hard HEAD~1', 'gh pr merge 3', 'gh api -X PUT repos/x'])
    assert.equal(bashVerdict(c).decision, 'deny', c);
  for (const c of ['git push -u origin content/cert-2026-12-08', 'gh pr create --fill']) assert.equal(bashVerdict(c).decision, 'ask', c);
  for (const c of ['npm run content:check', 'git diff --stat', 'git switch -c content/x', 'git commit -m "content: x"'])
    assert.equal(bashVerdict(c).decision, 'allow', c);
});

test('as a hook process: exit 2 blocks, an ask is JSON, an allow is silent', () => {
  const run = (event) => spawnSync(process.execPath, ['scripts/content-guard.mjs', 'hook'], { cwd: ROOT, input: JSON.stringify(event), encoding: 'utf8' });
  const blocked = run(edit('api/build.gradle.kts'));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /outside it/);
  const ask = run({ tool_name: 'Bash', tool_input: { command: 'git push -u origin content/x' } });
  assert.equal(ask.status, 0);
  assert.equal(JSON.parse(ask.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const ok = run(edit('content/faq.json'));
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '');
});
