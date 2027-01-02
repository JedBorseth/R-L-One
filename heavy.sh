#!/usr/bin/env bash
# heavy.sh <command...>: runs something heavy (a typecheck, a test run, a build) when it is its turn, so the
# agents on one machine don't starve it or each other. One long job at a time (HEAVY in ../env for more) and,
# beside it, one quick one (LANE=quick, which tc.sh uses). Runs at low priority, and waits for free memory.
set -uo pipefail
home="$(cd "$(dirname "$0")/.." && pwd -P)"; n=1; [[ -f "$home/env" ]] && source "$home/env"; n="${HEAVY:-$n}"
lane="${LANE:-long}"; [[ "$lane" == quick ]] && n=1
mkdir -p "$home/locks"; said=
free_slot() { rm -f "$1/pid"; rmdir "$1" 2>/dev/null; }
enough_memory() { [[ ! -r /proc/meminfo ]] || (( $(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo) > ${MIN_MB:-4500} )); }
run=(nice -n 10 "$@")
# The budget every agent's builds share on a machine set up for it (see devbox-run).
command -v devbox-run >/dev/null && run=(systemd-run --user --scope --quiet --slice=app-t3code-agents.slice -p MemoryHigh=8G -p MemoryMax=12G -p MemorySwapMax=2G -p CPUWeight=25 -p IOWeight=25 nice -n 10 "$@")
while :; do
  for i in $(seq 1 "$n"); do
    slot="$home/locks/$lane.$i"
    if enough_memory && mkdir "$slot" 2>/dev/null; then echo $$ >"$slot/pid"; trap 'free_slot "$slot"' EXIT; "${run[@]}"; exit $?; fi
    holder="$(cat "$slot/pid" 2>/dev/null)"; [[ -n "$holder" ]] && ! kill -0 "$holder" 2>/dev/null && free_slot "$slot"
  done
  [[ -n $said ]] || { echo "heavy: waiting for a turn" >&2; said=1; }; sleep 2
done
