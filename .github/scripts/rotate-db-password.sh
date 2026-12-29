#!/usr/bin/env bash
# Give a stage's database a new password, and the deployed site with it (docs/ci.md, "Changing
# the database password"). The password is never printed: not here, not by Neon, not in a log.
#
# Usage: rotate-db-password.sh <staging|prod>
#
# 1. Finds the stage's Neon branch and its Hyperdrive connection, and stops, with nothing
#    changed, unless the two are the same database.
# 2. Neon makes a new password. The site cannot reach its database from here...
# 3. ...to here: Hyperdrive gets the new password, some seconds later.
# 4. Alchemy reads the new password into its state. Without this a later deploy that changes
#    Hyperdrive could put the old one back.
#
# Safe to run again: if it stops after step 2, a second run mends the site.
#
# Needs NEON_API_KEY, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, and what deploy.sh needs.
set -euo pipefail

readonly NEON_ORG_ID="org-lucky-mountain-97660665"
readonly NEON="https://console.neon.tech/api/v2"
readonly CLOUDFLARE="https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID:?}/hyperdrive/configs"

stage="${1:?usage: rotate-db-password.sh <staging|prod>}"
# infra/database.ts and infra/names.ts name these.
case "$stage" in
  prod) project_name="rl-one-db" config_name="rl-one" ;;
  staging) project_name="rl-one-db-staging" config_name="rl-one-staging" ;;
  *) echo "Unknown stage: $stage" >&2 && exit 2 ;;
esac

fail() {
  echo "::error::$*" >&2
  exit 1
}

neon() {
  curl --fail --silent --show-error --max-time 30 \
    -H "Authorization: Bearer ${NEON_API_KEY:?}" -H "Accept: application/json" "$@"
}

cloudflare() {
  curl --fail --silent --show-error --max-time 30 \
    -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:?}" -H "Content-Type: application/json" "$@"
}

# The one match in a JSON list, or nothing.
only='if length == 1 then .[0] else empty end'

# ---- 1. find both ends, change nothing ---------------------------------------------------

project="$(neon --retry 3 "$NEON/projects?org_id=$NEON_ORG_ID&search=$project_name&limit=100" |
  jq -r --arg name "$project_name" "[.projects[] | select(.name == \$name) | .id] | $only")"
[[ -n "$project" ]] || fail "Expected one Neon project named $project_name"
# Alchemy names the branch; see seed-staging.sh.
branch="$(neon --retry 3 "$NEON/projects/$project/branches?limit=100" |
  jq -r --arg re "^Orderline-Branch-$stage-[a-z2-7]{16}\$" "[.branches[] | select(.name | test(\$re)) | .id] | $only")"
[[ -n "$branch" ]] || fail "Expected one $stage branch in $project_name"
database="$(neon --retry 3 "$NEON/projects/$project/branches/$branch/databases" | jq -c "[.databases[]] | $only")"
[[ -n "$database" ]] || fail "Expected one database in $project_name"
role="$(jq -r .owner_name <<<"$database")"
host="$(neon --retry 3 "$NEON/projects/$project/branches/$branch/endpoints" |
  jq -r "[.endpoints[] | select(.type == \"read_write\") | .host] | $only")"
[[ -n "$host" ]] || fail "Expected one read-write compute in $project_name"

config="$(cloudflare --retry 3 "$CLOUDFLARE" |
  jq -c --arg name "$config_name" "[.result[] | select(.name == \$name)] | $only")"
[[ -n "$config" ]] || fail "Expected one Hyperdrive connection named $config_name"
config_id="$(jq -r .id <<<"$config")"
jq -e --arg host "$host" --arg user "$role" --arg db "$(jq -r .name <<<"$database")" \
  '.origin.host == $host and .origin.user == $user and .origin.database == $db' <<<"$config" >/dev/null ||
  fail "Hyperdrive $config_name does not connect to $project_name as $role: nothing was changed"

echo "Database: $project_name ($branch), role $role"
echo "Site:     Hyperdrive $config_name"

# ---- 2. a new password -------------------------------------------------------------------

started=$SECONDS
password="$(neon --request POST "$NEON/projects/$project/branches/$branch/roles/$role/reset_password" |
  jq -r '.role.password // empty')"
[[ -n "$password" ]] || fail "Neon gave no new password. Run this again."
[[ "${GITHUB_ACTIONS:-}" != true ]] || echo "::add-mask::$password"
echo "Neon has set a new password."

# ---- 3. the site gets it -----------------------------------------------------------------

# Cloudflare signs in to the database before it saves, so this fails until Neon has applied the
# password, and passing means the site can connect. Never an argument: those show in `ps`.
connected=false
for _ in $(seq 1 60); do
  if NEW_PASSWORD="$password" jq -c \
    '{origin: ((.origin | {scheme, host, port, database, user}) + {password: env.NEW_PASSWORD})}' <<<"$config" |
    cloudflare --request PATCH --data @- "$CLOUDFLARE/$config_id" >/dev/null; then
    connected=true
    break
  fi
  sleep 1
done
[[ "$connected" == true ]] || echo "::warning::Hyperdrive did not take the password; the deploy below tries again" >&2
[[ "$connected" != true ]] || echo "The site has the new password, $((SECONDS - started)) seconds after it changed."

# ---- 4. Alchemy's state ------------------------------------------------------------------

# Assigned first: `eval "$(...)"` would hide a failure.
realtime="$("$(dirname "$0")/realtime-env.sh" "$stage")"
eval "$realtime"
# --force: nothing about the branch changed as far as Alchemy knows, so it would skip it.
# --include: the database and its connection only. No code is deployed, but a migration this
# checkout has and the database lacks is applied, as in any deploy.
ALCHEMY_STAGE="$stage" pnpm exec alchemy deploy --no-input --yes --stage "$stage" --force --include Hyperdrive

echo "Done: $stage has a new database password."
