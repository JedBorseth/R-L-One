#!/usr/bin/env bash
# Copy a stage's data from its Postgres 17 Neon project to the Postgres 18 one that replaced it.
#
# Usage: copy-database.sh <staging|prod> [--dry-run]
#   --dry-run  find both databases, run the checks, print them, and change nothing.
#
# Needs NEON_API_KEY, docker, curl and jq. Run by .github/workflows/copy-database.yml
# (docs/ci.md, "Changing the Postgres version").
#
# The old database is only read. The new one is replaced in a single transaction, and only
# when it holds no customers yet and both have had exactly the same migrations, so a second
# run, or one after people have started using it, stops instead of overwriting their work.
set -euo pipefail

readonly NEON_ORG_ID="org-lucky-mountain-97660665"
readonly API="https://console.neon.tech/api/v2"
readonly IMAGE="postgres:18"

fail() {
  echo "::error::$*" >&2
  exit 1
}

stage="${1:-}"
case "$stage" in
  staging) source_project="rl-one-staging" target_project="rl-one-db-staging" ;;
  prod) source_project="rl-one" target_project="rl-one-db" ;;
  *) fail "usage: copy-database.sh <staging|prod> [--dry-run]" ;;
esac
dry_run=false
case "${2:-}" in
  "") ;;
  --dry-run) dry_run=true ;;
  *) fail "Unknown argument: $2" ;;
esac
[[ -n "${NEON_API_KEY:-}" ]] || fail "NEON_API_KEY is not set"

neon() {
  curl --fail-with-body --silent --show-error --retry 3 \
    -H "Authorization: Bearer $NEON_API_KEY" -H "Accept: application/json" "$API$1"
}

# find_database <project name> <Postgres version>: sets $uri to the app's database there.
find_database() {
  local name="$1" version="$2" project branch database role password
  project="$(neon "/projects?org_id=$NEON_ORG_ID&search=$name&limit=100" |
    jq -c --arg name "$name" '[.projects[] | select(.name == $name)]')"
  [[ "$(jq length <<<"$project")" == 1 ]] || fail "Expected exactly one Neon project named $name"
  [[ "$(jq -r '.[0].pg_version' <<<"$project")" == "$version" ]] ||
    fail "Project $name is not on Postgres $version"
  project="$(jq -r '.[0].id' <<<"$project")"

  branch="$(neon "/projects/$project/branches?limit=100" |
    jq -c --arg re "^Orderline-Branch-$stage-[a-z2-7]{16}\$" '[.branches[] | select(.name | test($re))]')"
  [[ "$(jq length <<<"$branch")" == 1 ]] || fail "Expected exactly one $stage branch in $name"
  branch="$(jq -r '.[0].id' <<<"$branch")"

  database="$(neon "/projects/$project/branches/$branch/databases")"
  [[ "$(jq '.databases | length' <<<"$database")" == 1 ]] || fail "Expected exactly one database in $name"
  role="$(jq -r '.databases[0].owner_name' <<<"$database")"
  database="$(jq -r '.databases[0].name' <<<"$database")"

  uri="$(neon "/projects/$project/connection_uri?branch_id=$branch&database_name=$database&role_name=$role&pooled=false" | jq -r .uri)"
  [[ "$uri" == postgres*://* ]] || fail "Neon returned no connection string for $name"
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    password="${uri#*://}"
    password="${password%%@*}"
    echo "::add-mask::$uri"
    echo "::add-mask::${password#*:}"
  fi
  echo "$name: project $project, branch $branch, database $database"
}

find_database "$source_project" 17
SOURCE_URL="$uri"
find_database "$target_project" 18
TARGET_URL="$uri"
export SOURCE_URL TARGET_URL

# Runs a Postgres 18 client (pg_dump must be at least as new as the server it restores to).
# The connection strings go in through the environment, never on a command line.
client() {
  docker run --rm -i -e SOURCE_URL -e TARGET_URL "$IMAGE" bash -euo pipefail -c "$1"
}
from_source() { client 'psql "$SOURCE_URL" -XAtq -v ON_ERROR_STOP=1' <<<"$1"; }
from_target() { client 'psql "$TARGET_URL" -XAtq -v ON_ERROR_STOP=1' <<<"$1"; }

readonly MIGRATIONS='SELECT to_jsonb(m) - ARRAY['"'applied_at', 'created_at', 'id'"'] FROM __alchemy_migrations m ORDER BY 1'
readonly COUNTS="SELECT format('%I.%I', schemaname, relname) || ' ' ||
    (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', schemaname, relname), false, true, '')))[1]::text
  FROM pg_stat_user_tables ORDER BY 1"

docker pull --quiet "$IMAGE" >/dev/null

# ---- checks ------------------------------------------------------------------------------

source_migrations="$(from_source "$MIGRATIONS")"
target_migrations="$(from_target "$MIGRATIONS")"
if ! diff <(echo "$source_migrations") <(echo "$target_migrations"); then
  fail "The two databases have had different migrations (above); see docs/ci.md"
fi
[[ "$(from_target 'SELECT count(*) FROM customers')" == 0 ]] ||
  fail "$target_project already has customers in it; refusing to replace its data"
before="$(from_source "$COUNTS")"
echo "Same migrations on both, and $target_project has no customers yet."

if [[ "$dry_run" == true ]]; then
  echo "Dry run: nothing copied."
  exit 0
fi

# ---- copy --------------------------------------------------------------------------------

dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
client 'pg_dump "$SOURCE_URL" --format=custom --schema=public --extension=pg_trgm --no-owner --no-privileges' >"$dir/dump"
{
  echo 'SET client_min_messages = warning;'
  echo 'DROP SCHEMA public CASCADE;'
  client 'pg_restore --no-owner --no-privileges --file=-' <"$dir/dump"
  echo 'GRANT USAGE ON SCHEMA public TO PUBLIC;' # the default, lost with the dropped schema
} >"$dir/restore.sql"
client 'psql "$TARGET_URL" -Xq -v ON_ERROR_STOP=1 --single-transaction --output=/dev/null' <"$dir/restore.sql"
from_target 'ANALYZE'

after="$(from_target "$COUNTS")"
if ! diff <(echo "$before") <(echo "$after"); then
  fail "Row counts differ (above): the old database changed during the copy, or rows are missing"
fi
echo "Copied $(wc -l <<<"$after") tables; every row count matches."
