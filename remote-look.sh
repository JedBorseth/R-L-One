#!/usr/bin/env bash
# What the runner does for `remote.sh look`: boots the code before the trim (was/) and yours (yours/) on one
# database, opens the pages that match in both, and prints what draws or calls differently (see look.sh).
set -uo pipefail
here="$(pwd -P)"; harness="$here/yours/.trim/harness"; home="$here/.home"; mkdir -p "$home"
only="$(cat "$here/yours/.trim/only")"
ln -s "$harness" "$home/harness"
printf 'BASE=%s\nDB=%s\nSLOTS=1\nHEAVY=2\n' "$here/was" "$DATABASE_URL" >"$home/env"
export MIN_MB=500 WORKERS="${WORKERS:-5}"
# Both builds at once, then both sites: four cores and 16 GB are enough for the two.
build() { (cd "$1/apps/web" && NODE_OPTIONS=--max-old-space-size=5000 pnpm exec vite build -c ../../tools/vite.e2e.config.ts --logLevel warn $([[ -s "$here/yours/.trim/names" ]] && echo --minify false)) >"$here/$2.log" 2>&1 || { echo "the build failed:"; tail -60 "$here/$2.log"; exit 1; }; }
say() { echo "$(date +%T) $*"; }
if [[ -n "${SEED:-}" ]]; then
  # One order at a time, so both number everything alike; the old code twice, to know what differs by itself.
  sed -i -E 's/(ORDER_CONCURRENCY = )[0-9]+/\11/' "$here"/{was,yours}/apps/server/src/seed/load.ts
  # Nor the month-end supplies beside the orders, nor statistics gathered at a moment of Postgres's own choosing: a query
  # with no order then answers in the same one each time.
  perl -0pi -e 's/\n    \],\n    \{ concurrency: "unbounded", discard: true \},\n  \);/\n    ],\n    { discard: true },\n  );/' "$here"/{was,yours}/apps/server/src/seed/load.ts
  psql "$DATABASE_URL" -qc "ALTER SYSTEM SET autovacuum = off" -c "SELECT pg_reload_conf()" >/dev/null
  seed() { local db="${DATABASE_URL%/*}/seed_$2"; psql "$DATABASE_URL" -qc "CREATE DATABASE seed_$2" && (cd "$here/$1" && export DATABASE_URL="$db" && pnpm db:migrate && pnpm db:seed) >"$here/seed-$2.log" 2>&1 && (cd "$here/$1" && node "$harness/dump-db.mjs" "$db" "$here/$2.json") || { echo "the demo data did not load ($2):"; tail -60 "$here/seed-$2.log"; return 1; }; }
  say "loading the demo data three times"; seed was was1 & a=$!; seed was was2 & b=$!; seed yours yours & c=$!; wait $a || exit 1; wait $b || exit 1; wait $c || exit 1; say comparing
  echo "=====LOOK====="; node "$harness/dump-db.mjs" --diff "$here/was1.json" "$here/yours.json" --same "$here/was2.json" && echo "Nothing differs."; echo "=====END====="; exit 0
fi
say building
build "$here/was" build-was & a=$!; build "$here/yours" build-yours & b=$!; wait $a || exit 1; wait $b || exit 1
if [[ -n "${SIZE:-}" ]]; then
  echo "=====LOOK====="; node "$harness/sizes.mjs" "$here/was/apps/web/dist/client/assets" "$here/yours/apps/web/dist/client/assets"; echo "=====END====="; exit 0
fi
say booting
up() { SKIP_BUILD=1 bash "$harness/stack.sh" "$1" "$DATABASE_URL" "$2" >"$2.log" 2>&1 || { echo "the app did not start:"; tail -60 "$2.log"; return 1; }; }
mkdir -p "$here/s-was" "$here/s-yours"; up "$here/was" "$here/s-was" || exit 1; up "$here/yours" "$here/s-yours" || exit 1
roles="$(cat "$here/yours/.trim/roles" 2>/dev/null || echo admin)"; say "signed in as $roles"
crawl() { node "$harness/crawl.mjs" --checkout "$here/was" --routes-from "$here/was" --db "$DATABASE_URL" --workers "$WORKERS" --roles "$roles" "$@"; }
compare() { node "$harness/diff.mjs" "$@" --checkout "$here/was" --max "${MAX:-25}" --width 220; }
W="$(cat "$here/s-was/url")"; Y="$(cat "$here/s-yours/url")"
if [[ -n "${START:-}" ]]; then
  say "opening pages from nothing, turn about"
  echo "=====LOOK====="; node "$harness/start.mjs" --checkout "$here/was" --was "$W" --yours "$Y" --routes "$only" $([[ -s "$here/yours/.trim/names" ]] && echo --functions "$(cat "$here/yours/.trim/names")" --runs 9); echo "=====END====="; exit 0
fi
if [[ -n "${TRIPS:-}" ]]; then
  say "writing down what each page asks for"
  node "$harness/waves.mjs" --checkout "$here/was" --db "$DATABASE_URL" --only "$only" --url "$Y" --out "$here/calls.json" | tail -1
  echo "=====CALLS====="; gzip -9c "$here/calls.json" | base64 -w 180; echo "=====CALLSEND====="
  say "counting trips to the database"; cp "$harness/trips.ts" "$here/yours/apps/server/.trips.ts"
  echo "=====LOOK====="; (cd "$here/yours/apps/server" && node --no-warnings .trips.ts "$here/calls.json" --chains 3) 2>&1; echo "=====END====="; exit 0
fi
if [[ -n "${WAVES:-}" ]]; then
  say "counting round trips"
  node "$harness/waves.mjs" --checkout "$here/was" --db "$DATABASE_URL" --only "$only" --url "$W" --out "$here/w-was.json" | tail -1
  node "$harness/waves.mjs" --checkout "$here/was" --db "$DATABASE_URL" --only "$only" --url "$Y" --out "$here/w-yours.json" | tail -1
  echo "=====LOOK====="; node "$harness/waves-diff.mjs" "$here/w-was.json" "$here/w-yours.json"; echo "=====END====="; exit 0
fi
say "opening the pages in both"
crawl --url "$W" --out "$here/p-was" --only "$only" --shard "${SHARD:-1/1}" | tail -2; crawl --url "$Y" --out "$here/p-yours" --only "$only" --shard "${SHARD:-1/1}" --answers "$here/p-was" | tail -2
say comparing
compare "$here/p-was" "$here/p-yours" --differs "$here/differs.json" >"$here/first.txt"
echo "=====LOOK====="
if [[ "$(cat "$here/differs.json")" == "[]" ]]; then tail -1 "$here/first.txt"; echo "Nothing differs."; echo "=====END====="; exit 0; fi
echo "Opened again in both, as they differed: $(head -c 600 "$here/differs.json")"
# What differs the second time as well; without the time for that, what differed the first time.
left=$(( ${MINUTES:-50} * 60 - SECONDS )); half=$(( left > 120 ? left / 2 : 60 ))
again() { timeout -k 5 "$half" node "$harness/crawl.mjs" --checkout "$here/was" --routes-from "$here/was" --db "$DATABASE_URL" --workers "$WORKERS" --roles "$roles" --pages "$here/differs.json" "$@" >/dev/null; }
if again --url "$W" --out "$here/p-was2" && again --url "$Y" --out "$here/p-yours2" --answers "$here/p-was2"; then compare "$here/p-was2" "$here/p-yours2"
else echo "There was no time to open them again: this is from the one time, noise included."; cat "$here/first.txt"; fi
echo "=====END====="
