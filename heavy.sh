#!/usr/bin/env bash
# heavy.sh <command...>: runs something heavy (a typecheck, a test run, a build) when a slot is free, so
# the agents on one machine don't starve it. Uses devbox-run where that exists, otherwise its own slots.
set -uo pipefail
command -v devbox-run >/dev/null && exec devbox-run -- "$@"
home="$(cd "$(dirname "$0")/.." && pwd -P)"; n=2; [[ -f "$home/env" ]] && source "$home/env"; n="${HEAVY:-$n}"
mkdir -p "$home/locks"; said=
free_slot() { rm -f "$1/pid"; rmdir "$1" 2>/dev/null; }
while :; do
  for i in $(seq 1 "$n"); do
    slot="$home/locks/heavy.$i"
    if mkdir "$slot" 2>/dev/null; then echo $$ >"$slot/pid"; trap 'free_slot "$slot"' EXIT; "$@"; exit $?; fi
    holder="$(cat "$slot/pid" 2>/dev/null)"; [[ -n "$holder" ]] && ! kill -0 "$holder" 2>/dev/null && free_slot "$slot"
  done
  [[ -n $said ]] || { echo "heavy: every slot is busy, queued" >&2; said=1; }; sleep 3
done
