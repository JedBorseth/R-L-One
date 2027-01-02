#!/usr/bin/env bash
# heavy.sh <command...>: runs something heavy (a typecheck, a test run, a build) when it is its turn, so the
# agents on one machine don't starve it or each other. HEAVY in ../env says how many at once (1). On a machine
# where other threads queue on /tmp/rl-one-heavy.lock it holds that lock too while the command runs; a heavy.sh
# inside another doesn't queue again. Runs at low priority, and waits for MIN_MB of free memory.
set -uo pipefail
home="$(cd "$(dirname "$0")/.." && pwd -P)"; n=1; [[ -f "$home/env" ]] && source "$home/env"; n="${HEAVY:-$n}"
shared=/tmp/rl-one-heavy.lock
mkdir -p "$home/locks"; said=; slot=
run=(nice -n 10 "$@")
# The budget every agent's builds share on a machine set up for it (see devbox-run).
command -v devbox-run >/dev/null && run=(systemd-run --user --scope --quiet --slice=app-t3code-agents.slice -p MemoryHigh=8G -p MemoryMax=12G -p MemorySwapMax=2G -p CPUWeight=25 -p IOWeight=25 nice -n 10 "$@")
[[ -n "${HEAVY_HELD:-}" ]] && exec "${run[@]}"
free_slot() { rm -f "$1/pid"; rmdir "$1" 2>/dev/null; }
# Git Bash's /proc/meminfo has no MemAvailable, only MemFree. Under 24 GB in all, 4 GB free will do.
enough_memory() { [[ ! -r /proc/meminfo ]] || awk -v min="${MIN_MB:-0}" '/^MemTotal/{t=$2} /^MemFree/{f=$2} /^MemAvailable/{a=$2} END{if(!min)min=t>25e6?7000:4000; exit !((a?a:f)/1024>min)}' /proc/meminfo; }
waiting() { [[ -n $said ]] || { echo "heavy: waiting for a turn" >&2; said=1; }; sleep 1; }
# First come, first served: a ticket each, the oldest with a program behind it goes next.
queue="$home/locks/queue"; mkdir -p "$queue"; ticket="$queue/$(date +%s%N).$$"; : >"$ticket"
trap 'rm -f "$ticket"; [[ -z $slot ]] || free_slot "$slot"' EXIT
first() { local t; for t in "$queue"/*; do [[ "$t" == "$ticket" || ! -e "$ticket" ]] && return 0; kill -0 "${t##*.}" 2>/dev/null && return 1; rm -f "$t"; done; }
while [[ -z $slot ]]; do
  first && for i in $(seq 1 "$n"); do
    s="$home/locks/turn.$i"
    if mkdir "$s" 2>/dev/null; then echo $$ >"$s/pid"; slot="$s"; rm -f "$ticket"; break; fi
    holder="$(cat "$s/pid" 2>/dev/null)"; [[ -n "$holder" ]] && ! kill -0 "$holder" 2>/dev/null && free_slot "$s"
  done
  [[ -n $slot ]] || waiting
done
export HEAVY_HELD=1
while :; do
  if [[ -e $shared ]] && command -v flock >/dev/null; then exec 9<"$shared"; flock -n 9 || { echo "heavy: waiting for another thread's turn" >&2; flock 9; }; fi
  # The lock is this script's alone: a program the command leaves running must not keep it.
  if enough_memory; then "${run[@]}" 9<&-; exit $?; fi
  exec 9<&-; waiting
done
