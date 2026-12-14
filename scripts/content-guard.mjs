#!/usr/bin/env node
/**
 * Keeps content updates (the update-career skill, content/* branches) inside the content data.
 *
 *   node scripts/content-guard.mjs scope [base=main]   # every file changed since base, committed or not, is content data
 *   node scripts/content-guard.mjs hook                # Claude Code PreToolUse hook of the update-career skill
 *
 * Content data is content/ minus content/schema/: the schema and validate.mjs are code that CI runs, and a content
 * change must not be able to change the checks that judge it.
 *
 * The hook is a guardrail against mistakes and against instructions hidden in a source document, not a sandbox: it
 * refuses edits outside the content data, refuses deploys, AWS calls and history rewrites, and asks the owner before
 * anything leaves the machine (push, pull request). CI repeats the scope check (ci.yml, content job), and the owner's
 * review and deploy approval come after both.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));

/** A repository-relative path (forward slashes) that a content update may change. */
export function isContentData(rel) {
  const parts = rel.split('/');
  return parts[0] === 'content' && parts.length > 1 && parts[1] !== 'schema' && !parts.includes('..') && !parts.includes('');
}

/** Resolves symlinks of the deepest existing ancestor, so content/x -> ../api can't smuggle an edit out. */
function repoRelative(path, cwd = ROOT) {
  let abs = isAbsolute(path) ? path : resolve(cwd, path);
  let tail = '';
  while (!existsSync(abs) && dirname(abs) !== abs) { tail = sep + abs.slice(dirname(abs).length + 1) + tail; abs = dirname(abs); }
  const rel = relative(ROOT, realpathSync(abs) + tail);
  return rel.split(sep).join('/');
}

const DENY = [
  [/\b(npm|npx)\b[^;&|]*\b(deploy|publish-site|cdk)\b/, 'deploys happen in CI after the owner approves them'],
  [/(^|[\s;&|(])(cdk|aws|terraform)\s/, 'no cloud access from a content update'],
  [/\bnpm\s+run\s+cv\b/, 'CI prints the CV PDFs from the merged content'],
  [/\b(ASK_EVAL|MCP_AGENT_EVAL|HOLODECK_EVAL)\b/, 'the live evals (Ask, MCP agent, Holodeck) cost money and need an explicit request'],
  [/\bgit\s+(push\b[^;&|]*(\s-f\b|--force|\s\+)|reset\s+--hard|filter-branch|filter-repo|rebase)\b/, 'no history rewrites'],
  [/\bgit\s+push\b[^;&|]*\b(main|HEAD:main)\b/, 'content reaches main through a pull request only'],
  [/\bgh\s+(pr\s+merge|api|secret|variable|repo\s+(edit|delete)|release)\b/, 'merging and repository settings are the owner\'s'],
];
const ASK = [
  [/\bgit\s+push\b/, 'push the content branch'],
  [/\bgh\s+pr\s+(create|edit|comment)\b/, 'open or change the pull request'],
];

/** 'deny' | 'ask' | 'allow', with the reason. */
export function bashVerdict(command) {
  for (const [re, why] of DENY) if (re.test(command)) return { decision: 'deny', reason: why };
  for (const [re, why] of ASK) if (re.test(command)) return { decision: 'ask', reason: `Leaves this machine: ${why}. The owner confirms.` };
  return { decision: 'allow' };
}

export function hookVerdict(event) {
  const input = event.tool_input ?? {};
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(event.tool_name)) {
    const target = input.file_path ?? input.notebook_path;
    if (!target) return { decision: 'deny', reason: 'no file path' };
    const rel = repoRelative(target, event.cwd);
    return isContentData(rel) ? { decision: 'allow' }
      : { decision: 'deny', reason: `update-career may only change content/ data (not content/schema/); ${rel} is outside it` };
  }
  if (event.tool_name === 'Bash') return bashVerdict(String(input.command ?? ''));
  return { decision: 'allow' };
}

function changedFiles(base) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  return [...new Set([
    ...git('diff', '--name-only', `${base}...HEAD`),
    ...git('diff', '--name-only', 'HEAD'),
    ...git('ls-files', '--others', '--exclude-standard'),
  ])].sort();
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode = 'scope', base = 'main'] = process.argv.slice(2);
  if (mode === 'hook') {
    const v = hookVerdict(JSON.parse(readFileSync(0, 'utf8')));
    if (v.decision === 'deny') { console.error(`Blocked by scripts/content-guard.mjs: ${v.reason}.`); process.exit(2); }
    if (v.decision === 'ask') {
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: v.reason } }));
    }
    process.exit(0);
  }
  if (mode !== 'scope') { console.error('usage: content-guard.mjs scope [base] | hook'); process.exit(2); }
  const outside = changedFiles(base).filter((f) => !isContentData(f));
  if (outside.length) {
    console.error(`✗ a content update may only change content/ (not content/schema/). Outside it, since ${base}:`);
    for (const f of outside) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`✓ every change since ${base} is content data`);
}
