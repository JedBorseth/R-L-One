#!/usr/bin/env bash
# stop.sh <state dir>: stop a stack stack.sh started (its whole process group).
set -uo pipefail
pid="$(cat "$1/pid" 2>/dev/null)" || exit 0
kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
rm -f "$1/url" "$1/pid"
