#!/usr/bin/env bash
# stack.sh <checkout> <database url> <state dir>: build the site and boot the stack detached.
# Writes <state dir>/url when it answers, <state dir>/pid for stop.sh.
set -euo pipefail
harness="$(cd "$(dirname "$0")" && pwd -P)"
checkout="$(cd "$1" && pwd -P)"; db="$2"; mkdir -p "$3"; state="$(cd "$3" && pwd -P)"; rm -f "$state/url"
cd "$checkout"
id="$(printf %s "$checkout" | sha1sum | cut -c1-6)"
bash "$harness/stop.sh" "$state"   # one that no longer answers
if [[ -z "${SKIP_BUILD:-}" ]]; then
  (cd apps/web && bash "$harness/heavy.sh" pnpm exec vite build -c ../../tools/vite.e2e.config.ts --logLevel warn) >"$state/build.log" 2>&1
fi
DATABASE_URL="$db" E2E_BUILT_SITE=1 ALCHEMY_STATE=local ALCHEMY_STAGE="trim-$id" \
  setsid nohup pnpm exec alchemy dev --no-input --stage "trim-$id" >"$state/stack.log" 2>&1 </dev/null 7>&- 8>&- 9>&- &
echo $! >"$state/pid"
for _ in $(seq 1 55); do
  url="$(grep -oE "websiteUrl: 'http://localhost:[0-9]+" "$state/stack.log" | grep -oE 'http://.*' | head -1 || true)"
  [[ -n "$url" ]] && { echo "$url" | tee "$state/url"; exit 0; }
  kill -0 "$(cat "$state/pid")" 2>/dev/null || { echo "stack died"; tail -30 "$state/stack.log"; exit 1; }
  sleep 2
done
echo "stack not up in time"; tail -30 "$state/stack.log"; exit 1
