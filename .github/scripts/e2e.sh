#!/usr/bin/env bash
# Boot the whole stack with `alchemy dev` (both workers in workerd, Hyperdrive
# emulated against the local Postgres), then run the Playwright tests against
# it. Needs a migrated database on localhost:5432. Extra arguments go to
# `playwright test` (e.g. a file name or --headed).
#
# Every worktree on a machine boots its own stack, and each takes several GB of
# memory. At most E2E_MAX_RUNS (default 2) run at once; the rest wait their turn.
set -euo pipefail

lock_fd=""
acquire_slot() {
  if ! command -v flock >/dev/null; then
    exec {lock_fd}>/dev/null
    return 0
  fi
  local dir="${XDG_RUNTIME_DIR:-/tmp}" max="${E2E_MAX_RUNS:-2}" said=""
  while true; do
    for i in $(seq 1 "$max"); do
      exec {lock_fd}>"$dir/rl-one-e2e-$i.lock"
      flock -n "$lock_fd" && return 0
      exec {lock_fd}>&-
    done
    if [[ -z "$said" ]]; then
      echo "Waiting: $max browser test runs are already going on this machine (E2E_MAX_RUNS)." >&2
      said=1
    fi
    sleep 5
  done
}
acquire_slot

log="$(mktemp)"
# Each checkout gets its own stage. Local workers find each other by name across every
# `alchemy dev` on the machine, so two worktrees on one stage name had one's website calling
# the other's backend (and database).
checkout_id="$(pwd -P | sha1sum | cut -c1-6)"
stage="${ALCHEMY_STAGE:-e2e-$checkout_id}"

# The browser tests run against a production build of the website, not Vite's dev server
# (alchemy.run.ts, `BuiltWebsite`). E2E_DEV_SERVER=1 goes back to the dev server, to debug.
if [[ -z "${E2E_DEV_SERVER:-}" ]]; then
  pnpm --filter @rl-one/web exec vite build -c ../../tools/vite.e2e.config.ts --logLevel warn
  export E2E_BUILT_SITE=1
fi

# The stack must not inherit the slot's lock, or a stray worker would hold it.
ALCHEMY_STATE=local ALCHEMY_STAGE="$stage" pnpm exec alchemy dev --no-input --stage "$stage" >"$log" 2>&1 {lock_fd}>&- &
pid=$!
cleanup() {
  pkill -P "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
}
trap cleanup EXIT

url=""
for _ in $(seq 1 90); do
  url="$(grep -oE "websiteUrl: 'http://localhost:[0-9]+" "$log" | grep -oE 'http://.*' || true)"
  [[ -n "$url" ]] && break
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "alchemy dev exited early:" >&2
    cat "$log" >&2
    exit 1
  fi
  sleep 2
done

if [[ -z "$url" ]]; then
  echo "alchemy dev did not report a website URL in time:" >&2
  cat "$log" >&2
  exit 1
fi

echo "Stack is up at $url"
if ! BASE_URL="$url" pnpm --filter @rl-one/e2e exec playwright test "$@"; then
  echo "--- alchemy dev log ---" >&2
  cat "$log" >&2
  exit 1
fi
