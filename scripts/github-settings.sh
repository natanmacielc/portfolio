#!/usr/bin/env bash
# Applies the repository settings the pipeline relies on, which the code itself can't set. Idempotent: run it again
# after changing something here. Needs the GitHub CLI logged in as a repository admin.
#
#   scripts/github-settings.sh [owner/repo]          # apply
#   scripts/github-settings.sh [owner/repo] --check  # only show the current state
#
# What and why (docs/ci-cd-review.md has the full reasoning):
# - Actions: read-only GITHUB_TOKEN by default, workflows can't approve pull requests, only GitHub's own actions and
#   a short allowlist may run, always pinned to a full commit SHA, and outside contributors' runs wait for approval.
# - Security: secret scanning with push protection, Dependabot alerts and security updates, private vulnerability
#   reporting.
# - Environment `production`: the owner approves every deploy, and only main can deploy (the AWS role trusts this
#   environment, so this branch rule is what keeps other branches away from AWS credentials).
# - Ruleset on main: pull requests only (squash), linear and signed history, no force push or deletion, every CI
#   and CodeQL check green and up to date, no new high CodeQL alert. Zero required approvals: GitHub doesn't let an
#   owner approve their own pull request; the deploy approval above is the human gate. With a second maintainer,
#   set required_approving_review_count to 1 and require_code_owner_review to true.
# - Emergency (a check stuck by a GitHub outage): disable the ruleset in Settings → Rules, merge, enable it again.
#   That leaves an audit trail; there is deliberately no permanent bypass.
set -euo pipefail

repo="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
[[ "$repo" == */* ]] || { echo "usage: $0 [owner/repo] [--check]" >&2; exit 2; }
mode="${2:-apply}"
api() { gh api -H 'X-GitHub-Api-Version: 2022-11-28' "$@"; }

if [[ "$mode" == "--check" ]]; then
  echo "== $repo"
  api "repos/$repo" --jq '{squash: .allow_squash_merge, merge_commit: .allow_merge_commit, rebase: .allow_rebase_merge,
    delete_branch_on_merge, security: .security_and_analysis}'
  api "repos/$repo/actions/permissions"
  api "repos/$repo/actions/permissions/selected-actions" 2>/dev/null || true
  api "repos/$repo/actions/permissions/workflow"
  api "repos/$repo/environments/production" --jq '{protection_rules, deployment_branch_policy, can_admins_bypass}' 2>/dev/null \
    || echo "environment production: missing"
  api "repos/$repo/environments/production/deployment-branch-policies" --jq '[.branch_policies[].name]' 2>/dev/null || true
  api "repos/$repo/rulesets" --jq '.[] | {id, name, enforcement}'
  exit 0
fi

echo "== repository: squash merges only, branches deleted after merge"
api -X PATCH "repos/$repo" --silent \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -F allow_auto_merge=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY

echo "== security: alerts, security updates, private reporting, secret scanning + push protection"
api -X PUT "repos/$repo/vulnerability-alerts" --silent
api -X PUT "repos/$repo/automated-security-fixes" --silent
api -X PUT "repos/$repo/private-vulnerability-reporting" --silent
api -X PATCH "repos/$repo" --silent --input - <<'JSON'
{ "security_and_analysis": {
    "secret_scanning": { "status": "enabled" },
    "secret_scanning_push_protection": { "status": "enabled" } } }
JSON

echo "== actions: allowlist, SHA pins, read-only token, approval for outside contributors"
api -X PUT "repos/$repo/actions/permissions" --silent --input - <<'JSON'
{ "enabled": true, "allowed_actions": "selected", "sha_pinning_required": true }
JSON
api -X PUT "repos/$repo/actions/permissions/selected-actions" --silent --input - <<'JSON'
{ "github_owned_allowed": true, "verified_allowed": false,
  "patterns_allowed": ["aws-actions/configure-aws-credentials@*", "gradle/actions/*",
                       "treosh/lighthouse-ci-action@*", "anchore/scan-action@*"] }
JSON
api -X PUT "repos/$repo/actions/permissions/workflow" --silent --input - <<'JSON'
{ "default_workflow_permissions": "read", "can_approve_pull_request_reviews": false }
JSON
api -X PUT "repos/$repo/actions/permissions/fork-pr-contributor-approval" --silent --input - <<'JSON'
{ "approval_policy": "all_external_contributors" }
JSON

echo "== environment production: owner approves every deploy, main only"
owner_id="$(api user --jq .id)"
api -X PUT "repos/$repo/environments/production" --silent --input - <<JSON
{ "wait_timer": 0, "prevent_self_review": false, "can_admins_bypass": false,
  "reviewers": [ { "type": "User", "id": $owner_id } ],
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
JSON
policies="$(api "repos/$repo/environments/production/deployment-branch-policies" --jq '[.branch_policies[].name] | join(",")')"
if [[ ",$policies," != *",main,"* ]]; then
  api -X POST "repos/$repo/environments/production/deployment-branch-policies" --silent -f name=main -f type=branch
fi
for other in ${policies//,/ }; do
  [[ "$other" == "main" ]] && continue
  echo "!! production also allows '$other': remove it in Settings → Environments unless intended" >&2
done

echo "== ruleset main"
ruleset="$(cat <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "required_signatures" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0, "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false, "require_last_push_approval": false,
        "required_review_thread_resolution": true, "allowed_merge_methods": ["squash"] } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true, "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "content", "integration_id": 15368 },
          { "context": "security", "integration_id": 15368 },
          { "context": "dependency-review", "integration_id": 15368 },
          { "context": "web", "integration_id": 15368 },
          { "context": "lighthouse", "integration_id": 15368 },
          { "context": "api", "integration_id": 15368 },
          { "context": "infra", "integration_id": 15368 },
          { "context": "analyze (java-kotlin)", "integration_id": 15368 },
          { "context": "analyze (javascript-typescript)", "integration_id": 15368 },
          { "context": "analyze (actions)", "integration_id": 15368 } ] } },
    { "type": "code_scanning", "parameters": { "code_scanning_tools": [
        { "tool": "CodeQL", "security_alerts_threshold": "high_or_higher", "alerts_threshold": "errors" } ] } }
  ]
}
JSON
)"
id="$(api "repos/$repo/rulesets" --jq '.[] | select(.name == "main") | .id')"
if [[ -n "$id" ]]; then
  api -X PUT "repos/$repo/rulesets/$id" --silent --input - <<<"$ruleset"
else
  api -X POST "repos/$repo/rulesets" --silent --input - <<<"$ruleset"
fi

echo "== done. Still yours to set (values this script must not see):"
echo "   gh secret set ALERT_EMAIL                     # alert address for the kill switch, errors and budget"
echo "   gh variable set AWS_DEPLOY_ROLE_ARN --body …  # output of Nimbos-GithubDeploy (infra/README.md)"
echo "   gh variable set RESEND_DKIM --body 'p=…'      # once Resend shows it"
echo "   gh variable set SMOKE_SCHEDULED --body true   # after the first deploy"
