#!/usr/bin/env bash
# look.sh '<route regex>': does your checkout draw the same as the code before the trim?
# Builds and boots your checkout, opens the pages that match (each tab, button, menu, select and dialog on
# them) and prints what draws or calls differently from the code before the trim, which it opens first and
# remembers for the day. A page that differs is opened a second time in both, and only what differs again is
# printed. Takes a slot, so it may queue. Run it from your checkout, committed or not.
# Routes look like /orders/12 or /stock/pallets: look.sh '^/(orders|returns)'.
set -uo pipefail
home="$(cd "$(dirname "$0")/.." && pwd -P)"; harness="$home/harness"
only="${1:?a route regex, such as ^/orders}"; checkout="$(git rev-parse --show-toplevel)"
source "$home/env"   # BASE (the code before the trim), DB, SLOTS
mkdir -p "$home/shots" "$home/locks" "$home/agents"
said=
while :; do
  for i in $(seq 1 "${SLOTS:-1}"); do exec 8>"$home/locks/look.$i"; flock -n 8 && break 2; exec 8>&-; done
  [[ -n $said ]] || { echo "look: every slot is busy, queued"; said=1; }; sleep 5
done
state="$home/agents/$(printf %s "$checkout" | sha1sum | cut -c1-8)"; mkdir -p "$state"
trap 'bash "$harness/stop.sh" "$state"' EXIT
crawl() { node "$harness/crawl.mjs" --checkout "$BASE" --routes-from "$BASE" --db "$DB" --workers "${WORKERS:-5}" "$@"; }

was="$home/shots/$(git -C "$BASE" rev-parse --short=9 HEAD)-$(date +%m%d)-$(printf %s "$only" | sha1sum | cut -c1-8)"
base_up() {
  exec 7>"$home/locks/base"; flock 7
  url="$(cat "$home/run-base/url" 2>/dev/null)"; [[ -n "$url" ]] && curl -sf -o /dev/null "$url" || SKIP_BUILD=1 bash "$harness/stack.sh" "$BASE" "$DB" "$home/run-base" >"$home/run-base.log" 2>&1
  exec 7>&-; cat "$home/run-base/url"
}
exec 9>"$home/locks/$(basename "$was")"; flock 9
if [[ ! -f "$was/pages.json" ]]; then echo "look: opening the pages as they were"; crawl --url "$(base_up)" --out "$was" --only "$only" || exit 1; fi
exec 9>&-

bash "$harness/stack.sh" "$checkout" "$DB" "$state" >"$state/boot.log" 2>&1 || { echo "the app did not start:"; tail -40 "$state/boot.log" "$state/build.log"; exit 1; }
now="$state/shots-$(date +%H%M%S)"; echo "look: opening your pages"
crawl --url "$(cat "$state/url")" --out "$now" --only "$only" || exit 1
diff() { node "$harness/diff.mjs" "$@" --checkout "$BASE" --max "${MAX:-20}" --width 220; }
diff "$was" "$now" --differs "$now/differs.json" >"$now/first-look.txt"
if [[ "$(cat "$now/differs.json")" == "[]" ]]; then tail -1 "$now/first-look.txt"; echo "Nothing differs."; exit 0; fi
echo "look: opening again what differed: $(cat "$now/differs.json" | cut -c1-300)"
crawl --url "$(base_up)" --out "$now/was-again" --pages "$now/differs.json"
crawl --url "$(cat "$state/url")" --out "$now/now-again" --pages "$now/differs.json"
diff "$now/was-again" "$now/now-again"
echo; echo "As it was: $now/was-again   Yours: $now/now-again   (the first look at everything: $now/first-look.txt)"
