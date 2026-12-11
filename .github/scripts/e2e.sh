#!/usr/bin/env bash
# Boot the whole stack with `alchemy dev` (both workers in workerd, Hyperdrive
# emulated against the local Postgres), then run the Playwright tests against
# it. Needs a migrated database on localhost:5432. Extra arguments go to
# `playwright test` (e.g. a file name or --headed).
set -euo pipefail

log="$(mktemp)"
stage="${ALCHEMY_STAGE:-e2e}"

ALCHEMY_STATE=local ALCHEMY_STAGE="$stage" pnpm exec alchemy dev --no-input --stage "$stage" >"$log" 2>&1 &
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
