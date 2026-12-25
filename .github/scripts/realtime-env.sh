#!/usr/bin/env bash
# Where a stage's website follows the database's changes (docs/live-updates.md): finds the
# stage's Neon branch and prints `export` lines for NEON_REALTIME_URL, NEON_REALTIME_SECRET and
# NEON_REALTIME_DB, which infra/realtime.ts reads, and for NEON_REALTIME_ORIGINS and
# NEON_REALTIME_BRANCH, which check-realtime-origin.sh reads. deploy.sh evaluates them.
#
# Usage: realtime-env.sh <stage>
#
# Prints nothing, with a warning, while the stage has no database yet or Realtime is off there:
# the site still works, and its screens ask for changes every few seconds. Fails when Neon
# cannot be asked, rather than quietly turning live updates off.
#
# Needs NEON_API_KEY, curl and jq. The secret is masked in GitHub's log.
set -euo pipefail

readonly NEON_ORG_ID="org-lucky-mountain-97660665"
readonly API="https://console.neon.tech/api/v2"

stage="${1:?usage: realtime-env.sh <stage>}"
# infra/database.ts names the projects.
case "$stage" in
  prod) project_name="rl-one-db" ;;
  *) project_name="rl-one-db-$stage" ;;
esac

skip() {
  echo "::warning::Live updates will poll on $stage: $*" >&2
  exit 0
}

[[ -n "${NEON_API_KEY:-}" ]] || skip "NEON_API_KEY is not set"

neon() {
  curl --fail-with-body --silent --show-error --retry 3 \
    -H "Authorization: Bearer $NEON_API_KEY" -H "Accept: application/json" "$API$1"
}

project="$(neon "/projects?org_id=$NEON_ORG_ID&search=$project_name&limit=100" |
  jq -r --arg name "$project_name" '[.projects[] | select(.name == $name)] | if length == 1 then .[0].id else "" end')"
[[ -n "$project" ]] || skip "there is no Neon project named $project_name"

# Alchemy names the branch; see seed-staging.sh.
branch="$(neon "/projects/$project/branches?limit=100" |
  jq -r --arg re "^Orderline-Branch-$stage-[a-z2-7]{16}\$" '[.branches[] | select(.name | test($re))] | if length == 1 then .[0].id else "" end')"
[[ -n "$branch" ]] || skip "$project_name has no $stage branch"

realtime="$(neon "/projects/$project/branches/$branch/realtime")"
[[ "$(jq -r .enabled <<<"$realtime")" == true ]] || skip "Neon Realtime is off on $project_name"
url="$(jq -r '.invocation_url // ""' <<<"$realtime")"
[[ "$url" == https://* ]] || skip "Neon gave no Realtime address for $project_name"
# Separated by spaces; empty when Neon lists none, which allows every origin.
origins="$(jq -r '[.allowed_origins[]? | strings] | join(" ")' <<<"$realtime")"

database="$(neon "/projects/$project/branches/$branch/databases" |
  jq -r 'if (.databases | length) == 1 then .databases[0].name else "" end')"
[[ -n "$database" ]] || skip "$project_name does not have exactly one database"

secret="$(neon "/projects/$project/branches/$branch/realtime/secret" | jq -r '.secret // ""')"
[[ -n "$secret" ]] || skip "Neon gave no Realtime secret for $project_name"
[[ "${GITHUB_ACTIONS:-}" != true ]] || echo "::add-mask::$secret" >&2

printf 'export NEON_REALTIME_URL=%q\n' "wss://${url#https://}"
printf 'export NEON_REALTIME_SECRET=%q\n' "$secret"
printf 'export NEON_REALTIME_DB=%q\n' "$database"
printf 'export NEON_REALTIME_ORIGINS=%q\n' "$origins"
printf 'export NEON_REALTIME_BRANCH=%q\n' "$project_name, branch $branch"
echo "Found Neon Realtime for $stage on $project_name ($branch). The deploy checks afterwards that it accepts the site's address." >&2
