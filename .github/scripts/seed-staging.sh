#!/usr/bin/env bash
# Load the made-up ZZ demo data (`pnpm db:seed`) into the STAGING database on Neon.
#
# Usage: seed-staging.sh [--dry-run] [--reset]
#   --dry-run  find the project, branch and database it would seed, print them, and stop.
#              No connection string is fetched.
#   --reset    pass --reset to the seed: delete what an earlier seed made, then load again.
#
# Needs NEON_API_KEY, curl and jq. Run by .github/workflows/seed-staging.yml (docs/ci.md).
#
# It can only ever seed staging: the project name is fixed below and checked against what
# Neon returns, there is no stage argument, and it stops unless it finds exactly one project
# and exactly one staging branch.
set -euo pipefail

# Staging's Neon project (infra/database.ts names it `rl-one-db-<stage>`; production is `rl-one-db`).
readonly PROJECT_NAME="rl-one-db-staging"
readonly NEON_ORG_ID="org-lucky-mountain-97660665"
readonly NEON_REGION="aws-us-east-2"
# The branch the staging app uses. Alchemy creates it as `Neon.Branch("Branch", ...)` in the
# `Orderline` stack and, with no name given, names it `<stack>-<id>-<stage>-<suffix>`: the
# suffix is 16 lowercase base32 characters (alchemy/src/PhysicalName.ts). The project also
# holds Neon's default branch and one branch per pull-request preview
# (`Orderline-Branch-pr-<n>-...`), which this pattern leaves out.
readonly BRANCH_PATTERN='^Orderline-Branch-staging-[a-z2-7]{16}$'
readonly API="https://console.neon.tech/api/v2"

dry_run=false
reset=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=true ;;
    --reset) reset=true ;;
    *)
      echo "Unknown argument: $arg (usage: seed-staging.sh [--dry-run] [--reset])" >&2
      exit 2
      ;;
  esac
done

fail() {
  echo "::error::$*" >&2
  exit 1
}

[[ -n "${NEON_API_KEY:-}" ]] || fail "NEON_API_KEY is not set"
command -v jq >/dev/null || fail "jq is not installed"

# GET a Neon API path; prints the JSON body. Fails on any HTTP error.
neon() {
  curl --fail-with-body --silent --show-error --retry 3 \
    -H "Authorization: Bearer $NEON_API_KEY" -H "Accept: application/json" \
    "$API$1"
}

# ---- the project -------------------------------------------------------------------------

projects="$(neon "/projects?org_id=$NEON_ORG_ID&search=$PROJECT_NAME&limit=100")"
matches="$(jq -c --arg name "$PROJECT_NAME" '[.projects[] | select(.name == $name)]' <<<"$projects")"
count="$(jq length <<<"$matches")"
[[ "$count" == 1 ]] || fail "Expected exactly one Neon project named $PROJECT_NAME, found $count"
project_id="$(jq -r '.[0].id' <<<"$matches")"
project_name="$(jq -r '.[0].name' <<<"$matches")"
project_region="$(jq -r '.[0].region_id' <<<"$matches")"
# Checked again on what Neon returned, so a change to the filter above cannot widen it.
[[ "$project_name" == "$PROJECT_NAME" ]] || fail "Refusing to seed project $project_name"
[[ "$project_region" == "$NEON_REGION" ]] ||
  fail "Project $project_id is in $project_region, expected $NEON_REGION"

# ---- the branch --------------------------------------------------------------------------

branches="[]"
cursor=""
for _ in $(seq 1 50); do
  page="$(neon "/projects/$project_id/branches?limit=100${cursor:+&cursor=$cursor}")"
  branches="$(jq -c --argjson acc "$branches" '$acc + .branches' <<<"$page")"
  cursor="$(jq -r '.pagination.next // empty' <<<"$page")"
  [[ -n "$cursor" && "$(jq '.branches | length' <<<"$page")" -gt 0 ]] || break
done
staging="$(jq -c --arg re "$BRANCH_PATTERN" '[.[] | select(.name | test($re))]' <<<"$branches")"
count="$(jq length <<<"$staging")"
if [[ "$count" != 1 ]]; then
  echo "Branches in $project_name ($project_id):" >&2
  jq -r '.[] | "  \(.name) (\(.id))\(if .default then ", default" else "" end)"' <<<"$branches" >&2
  fail "Expected exactly one branch matching $BRANCH_PATTERN, found $count"
fi
branch_id="$(jq -r '.[0].id' <<<"$staging")"
branch_name="$(jq -r '.[0].name' <<<"$staging")"

# ---- the database ------------------------------------------------------------------------

databases="$(neon "/projects/$project_id/branches/$branch_id/databases")"
count="$(jq '.databases | length' <<<"$databases")"
[[ "$count" == 1 ]] ||
  fail "Expected exactly one database on branch $branch_name, found $count: $(jq -r '[.databases[].name] | join(", ")' <<<"$databases")"
database="$(jq -r '.databases[0].name' <<<"$databases")"
role="$(jq -r '.databases[0].owner_name' <<<"$databases")"

echo "Project:  $project_name ($project_id, $project_region)"
echo "Branch:   $branch_name ($branch_id)"
echo "Database: $database (role $role)"
echo "Reset:    $reset"

if [[ "$dry_run" == true ]]; then
  echo "Dry run: nothing seeded."
  exit 0
fi

# ---- seed --------------------------------------------------------------------------------

# Read into a variable and masked before anything else runs, so no later step (or a seed
# error that quotes it) can print it. Never echoed.
uri="$(neon "/projects/$project_id/connection_uri?branch_id=$branch_id&database_name=$database&role_name=$role&pooled=false" | jq -r '.uri')"
[[ "$uri" == postgres*://* ]] || fail "Neon returned no connection string"
password="${uri#*://}"
password="${password%%@*}"
password="${password#*:}"
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  echo "::add-mask::$uri"
  echo "::add-mask::$password"
fi

args=()
[[ "$reset" == true ]] && args+=(--reset)
DATABASE_URL="$uri" pnpm db:seed "${args[@]}"
