#!/usr/bin/env bash
# look.sh '<route regex>': does your checkout draw the same as the code before the trim?
# Builds and boots your checkout, opens the pages that match (each tab, button, menu, select and
# dialog on them) and prints what differs from the recorded base. Takes a slot, so it may queue.
# Run it from your checkout. Routes look like /orders/12 or /stock/pallets: '^/(orders|returns)'.
set -uo pipefail
home="$(cd "$(dirname "$0")/.." && pwd -P)"; harness="$home/harness"
only="${1:?a route regex, such as ^/orders}"; checkout="$(git rev-parse --show-toplevel)"
source "$home/env"   # BASE (the base checkout), DB, SHOTS (the recorded base), SLOTS
id="$(printf %s "$checkout" | sha1sum | cut -c1-8)"; state="$home/agents/$id"; mkdir -p "$state"
runtime="${XDG_RUNTIME_DIR:-/tmp}"; said=
while :; do
  for i in $(seq 1 "${SLOTS:-1}"); do exec 8>"$runtime/rl-one-look.$i.lock"; flock -n 8 && break 2; exec 8>&-; done
  [[ -n $said ]] || { echo "look: every slot is busy, queued"; said=1; }; sleep 5
done
trap 'bash "$harness/stop.sh" "$state"' EXIT
bash "$harness/stack.sh" "$checkout" "$DB" "$state" >"$state/boot.log" 2>&1 || { echo "the app did not start:"; tail -40 "$state/boot.log" "$state/build.log"; exit 1; }
shots="$state/shots-$(date +%H%M%S)"
node "$harness/crawl.mjs" --checkout "$BASE" --url "$(cat "$state/url")" --db "$DB" --out "$shots" --workers "${WORKERS:-5}" --routes-from "$BASE" --only "$only"
node "$harness/diff.mjs" "$SHOTS" "$shots" --checkout "$BASE" --max 20 --width 220
echo; echo "Screenshots and DOM text: base $SHOTS, yours $shots"
