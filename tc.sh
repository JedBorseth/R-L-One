#!/usr/bin/env bash
# tc.sh web|server|domain|e2e: the package's typecheck, remembering what hasn't changed (first run about
# 30 s, later ones a few seconds) and within less memory. Same checker and settings as `pnpm typecheck`.
set -uo pipefail
root="$(git rev-parse --show-toplevel)"
case "${1:?web, server, domain or e2e}" in web|server|e2e) dir="apps/$1" ;; domain) dir=packages/domain ;; esac
cd "$root/$dir"; info="$HOME/.cache/rl-one-trim/tc/$(printf %s "$root" | sha1sum | cut -c1-8)-$1.tsbuildinfo"; mkdir -p "$(dirname "$info")"
run=(pnpm exec effect-tsgo tsc --noEmit --incremental --tsBuildInfoFile "$info")
command -v devbox-run >/dev/null && run=(devbox-run -- "${run[@]}")
GOMEMLIMIT="${GOMEMLIMIT:-3GiB}" "${run[@]}" >"$info.log" 2>&1; code=$?
grep -E "error TS|error:" "$info.log" | cut -c1-400 | head -60; n="$(grep -c "error TS" "$info.log")"
echo "$1: $n type errors (exit $code)"; exit "$code"
