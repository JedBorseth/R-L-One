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
build() { (cd "$1/apps/web" && NODE_OPTIONS=--max-old-space-size=5000 pnpm exec vite build -c ../../tools/vite.e2e.config.ts --logLevel warn) >"$here/$2.log" 2>&1 || { echo "the build failed:"; tail -60 "$here/$2.log"; exit 1; }; }
build "$here/was" build-was & a=$!; build "$here/yours" build-yours & b=$!; wait $a || exit 1; wait $b || exit 1
up() { SKIP_BUILD=1 bash "$harness/stack.sh" "$1" "$DATABASE_URL" "$2" >"$2.log" 2>&1 || { echo "the app did not start:"; tail -60 "$2.log"; return 1; }; }
mkdir -p "$here/s-was" "$here/s-yours"; up "$here/was" "$here/s-was" || exit 1; up "$here/yours" "$here/s-yours" || exit 1
crawl() { node "$harness/crawl.mjs" --checkout "$here/was" --routes-from "$here/was" --db "$DATABASE_URL" --workers "$WORKERS" "$@"; }
compare() { node "$harness/diff.mjs" "$@" --checkout "$here/was" --max "${MAX:-25}" --width 220; }
W="$(cat "$here/s-was/url")"; Y="$(cat "$here/s-yours/url")"
crawl --url "$W" --out "$here/p-was" --only "$only" | tail -2; crawl --url "$Y" --out "$here/p-yours" --only "$only" | tail -2
compare "$here/p-was" "$here/p-yours" --differs "$here/differs.json" >"$here/first.txt"
echo "=====LOOK====="
if [[ "$(cat "$here/differs.json")" == "[]" ]]; then tail -1 "$here/first.txt"; echo "Nothing differs."; echo "=====END====="; exit 0; fi
echo "Opened again in both, as they differed: $(head -c 600 "$here/differs.json")"
crawl --url "$W" --out "$here/p-was2" --pages "$here/differs.json" >/dev/null; crawl --url "$Y" --out "$here/p-yours2" --pages "$here/differs.json" >/dev/null
compare "$here/p-was2" "$here/p-yours2"
echo "=====END====="
