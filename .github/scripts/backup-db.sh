#!/usr/bin/env bash
# Copy production's database out of Neon, into a private Cloudflare R2 bucket (docs/ci.md,
# "Backups"). Production is only read.
#
# 1. Dumps the database, and counts and hashes every table's rows as of the same moment.
# 2. Encrypts the dump to .github/backup-cert.pem. Its private key is the owner's, kept off
#    GitHub and Cloudflare, so nobody can open a backup with what either of them holds.
# 3. Decrypts that file (to a key made for this run and thrown away), restores it into an empty
#    Postgres here, and compares every table with step 1.
# 4. Uploads it, downloads it again and compares the two.
# 5. Only then deletes backups older than KEEP_DAYS. Never on a schedule of the bucket's own:
#    if Neon were lost these runs would fail, and the last good backups have to stay.
#
# The log is public: it says how many tables matched, never what is in them.
#
# Needs NEON_API_KEY, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, docker, curl, jq, openssl.
set -euo pipefail

readonly NEON_ORG_ID="org-lucky-mountain-97660665"
readonly NEON="https://console.neon.tech/api/v2"
readonly PROJECT_NAME="rl-one-db"
# Alchemy names the branch; see seed-staging.sh.
readonly BRANCH_PATTERN='^Orderline-Branch-prod-[a-z2-7]{16}$'
readonly BUCKET="rl-one-db-backups"
readonly R2="https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID:?}/r2/buckets"
readonly IMAGE="postgres:18"
readonly KEEP_DAYS=7
cert="$(cd "$(dirname "$0")/.." && pwd)/backup-cert.pem"
readonly cert

fail() {
  echo "::error::$*" >&2
  exit 1
}

neon() {
  curl --fail --silent --show-error --retry 3 --max-time 30 \
    -H "Authorization: Bearer ${NEON_API_KEY:?}" -H "Accept: application/json" "$NEON$1"
}

r2() {
  curl --fail --silent --show-error --retry 3 --max-time 300 \
    -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:?}" "$@"
}

work="$(mktemp -d)"
container="backup-db-$$"
cleanup() {
  docker rm --force --volumes "$container" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# The one match in a JSON list, or nothing.
only='if length == 1 then .[0] else empty end'

# ---- production's database ---------------------------------------------------------------

project="$(neon "/projects?org_id=$NEON_ORG_ID&search=$PROJECT_NAME&limit=100" |
  jq -r --arg name "$PROJECT_NAME" "[.projects[] | select(.name == \$name) | .id] | $only")"
[[ -n "$project" ]] || fail "Expected one Neon project named $PROJECT_NAME"
branch="$(neon "/projects/$project/branches?limit=100" |
  jq -r --arg re "$BRANCH_PATTERN" "[.branches[] | select(.name | test(\$re)) | .id] | $only")"
[[ -n "$branch" ]] || fail "Expected one production branch in $PROJECT_NAME"
database="$(neon "/projects/$project/branches/$branch/databases" | jq -c "[.databases[]] | $only")"
[[ -n "$database" ]] || fail "Expected one database in $PROJECT_NAME"

PGDATABASE="$(jq -r .name <<<"$database")"
PGUSER="$(jq -r .owner_name <<<"$database")"
PGHOST="$(neon "/projects/$project/branches/$branch/endpoints" |
  jq -r "[.endpoints[] | select(.type == \"read_write\") | .host] | $only")"
[[ -n "$PGHOST" ]] || fail "Expected one read-write compute in $PROJECT_NAME"
PGPASSWORD="$(neon "/projects/$project/branches/$branch/roles/$PGUSER/reveal_password" | jq -r '.password // empty')"
[[ -n "$PGPASSWORD" ]] || fail "Neon gave no password for $PROJECT_NAME"
[[ "${GITHUB_ACTIONS:-}" != true ]] || echo "::add-mask::$PGPASSWORD"
PGSSLMODE=require
export PGDATABASE PGUSER PGHOST PGPASSWORD PGSSLMODE

# ---- 1. dump -----------------------------------------------------------------------------

# One container for all of it: the right pg_dump, and an empty server to restore into.
docker run --detach --name "$container" -e POSTGRES_PASSWORD=throwaway "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  # Over TCP: while the image is still setting itself up, its server answers on the socket only.
  docker exec "$container" pg_isready --quiet --host 127.0.0.1 && break
  sleep 1
done
docker exec "$container" pg_isready --quiet --host 127.0.0.1 || fail "The throwaway Postgres did not start"

# One line per table: its name, how many rows, and the sum of the rows' hashes.
cat >"$work/tables.sql" <<'SQL'
SET timezone = 'UTC';
SELECT format(
  'SELECT %L, count(*), coalesce(sum(hashtextextended(whole_row::text, 0)::numeric), 0) FROM %I.%I AS whole_row',
  schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables
WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
ORDER BY schemaname, tablename
\gexec
SQL
# The dump runs inside the transaction that reads the tables, on its snapshot, so work saved
# meanwhile is in neither.
cat >"$work/dump.sql" <<'SQL'
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump --snapshot="$SNAPSHOT" --format=custom --no-owner --no-acl --file=/tmp/db.dump && touch /tmp/dumped
\o /tmp/source.txt
\i /tmp/tables.sql
\o
COMMIT;
SQL
docker cp --quiet "$work/tables.sql" "$container:/tmp/tables.sql"
docker cp --quiet "$work/dump.sql" "$container:/tmp/dump.sql"
docker exec -e PGHOST -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE "$container" \
  psql --no-psqlrc --quiet --tuples-only --no-align --file=/tmp/dump.sql
docker exec "$container" test -e /tmp/dumped || fail "pg_dump failed"
unset PGPASSWORD
docker cp --quiet "$container:/tmp/db.dump" "$work/db.dump"
docker cp --quiet "$container:/tmp/source.txt" "$work/source.txt"
tables="$(wc -l <"$work/source.txt")"
((tables > 0)) || fail "Production has no tables?"
echo "Dumped $tables tables."

# ---- 2. encrypt --------------------------------------------------------------------------

name="rl-one-$(date -u +%Y-%m-%dT%H%MZ).dump.cms"
openssl req -x509 -newkey rsa:3072 -noenc -days 2 -subj "/CN=this run" \
  -keyout "$work/run.key" -out "$work/run.pem" 2>/dev/null
openssl cms -encrypt -binary -stream -aes-256-gcm -outform DER -in "$work/db.dump" -out "$work/$name" \
  -recip "$cert" -keyopt rsa_padding_mode:oaep -recip "$work/run.pem" -keyopt rsa_padding_mode:oaep
rm "$work/db.dump"

# ---- 3. restore it here and compare ------------------------------------------------------

openssl cms -decrypt -binary -inform DER -in "$work/$name" -inkey "$work/run.key" -out "$work/restore.dump"
rm "$work/run.key"
docker cp --quiet "$work/restore.dump" "$container:/tmp/restore.dump"
docker exec -u postgres "$container" sh -c \
  'createdb restored && pg_restore --exit-on-error --no-owner --no-acl --dbname=restored /tmp/restore.dump'
docker exec -u postgres "$container" \
  psql --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --dbname=restored \
  --file=/tmp/tables.sql >"$work/restored.txt"
if ! cmp --silent "$work/source.txt" "$work/restored.txt"; then
  diff "$work/source.txt" "$work/restored.txt" | sed -n 's/^[<>] \([^|]*\)|.*/  \1/p' | sort -u >&2 || true
  fail "The restored copy differs from production in the tables above. Nothing was uploaded."
fi
echo "Restored it into an empty database: all $tables tables match production, row for row."

# ---- 4. upload ---------------------------------------------------------------------------

if ! r2 "$R2" | jq -e --arg name "$BUCKET" 'any(.result.buckets[]; .name == $name)' >/dev/null; then
  # Made here, not by Alchemy, so nothing done to the app's stack can reach the backups.
  r2 -H "Content-Type: application/json" --data "{\"name\":\"$BUCKET\",\"locationHint\":\"wnam\"}" "$R2" >/dev/null
  echo "Made the bucket $BUCKET."
fi
r2 --request PUT -H "Content-Type: application/octet-stream" --data-binary "@$work/$name" \
  "$R2/$BUCKET/objects/$name" >/dev/null
r2 --output "$work/downloaded" "$R2/$BUCKET/objects/$name"
if ! cmp --silent "$work/$name" "$work/downloaded"; then
  r2 --request DELETE "$R2/$BUCKET/objects/$name" >/dev/null || true
  fail "What came back from R2 is not what was sent; it was deleted again."
fi
echo "Saved $name ($(($(stat -c %s "$work/$name") / 1024)) KB) to $BUCKET."

# ---- 5. old ones -------------------------------------------------------------------------

oldest="rl-one-$(date -u -d "$KEEP_DAYS days ago" +%Y-%m-%dT%H%MZ)"
r2 "$R2/$BUCKET/objects?per_page=1000" |
  jq -r '.result[].key | select(test("^rl-one-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}Z[.]dump[.]cms$"))' |
  sort >"$work/kept.txt"
grep -qxF "$name" "$work/kept.txt" || fail "The new backup is not in the bucket's list; no old one was deleted"
while read -r key; do
  [[ "$key" < "$oldest" ]] || continue
  r2 --request DELETE "$R2/$BUCKET/objects/$key" >/dev/null
  echo "Deleted $key, older than $KEEP_DAYS days."
done <"$work/kept.txt"
echo "Backups in $BUCKET: $(awk -v oldest="$oldest" '$0 >= oldest' "$work/kept.txt" | wc -l)"
