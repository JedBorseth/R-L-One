#!/usr/bin/env bash
# tc.sh web|server|domain|e2e: the package's typecheck, remembering what hasn't changed (the first run takes
# a minute, later ones seconds) and in less memory. Same checker and settings as `pnpm typecheck`.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"; root="$(git rev-parse --show-toplevel)"
case "${1:?web, server, domain or e2e}" in web|server|e2e) dir="apps/$1" ;; domain) dir=packages/domain ;; esac
cd "$root/$dir"; info="$here/../tc/$(printf %s "$root" | sha1sum | cut -c1-8)-$1.tsbuildinfo"; mkdir -p "$here/../tc"
GOMAXPROCS="${GOMAXPROCS:-4}" GOMEMLIMIT="${GOMEMLIMIT:-5GiB}" LANE=quick bash "$here/heavy.sh" pnpm exec effect-tsgo tsc --noEmit --incremental --tsBuildInfoFile "$info" >"$info.log" 2>&1; code=$?
grep -E "error TS|error:" "$info.log" | cut -c1-400 | head -60; n="$(grep -c "error TS" "$info.log")"
echo "$1: $n type errors (exit $code)"; exit "$code"
