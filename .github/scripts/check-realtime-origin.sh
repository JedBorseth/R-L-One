#!/usr/bin/env bash
# Warns when browsers on a stage's website may not follow the database over Neon Realtime,
# because the site's address is not one of the Neon branch's allowed origins. Neon then answers
# them 403 and every open tab quietly asks /api/live every ten seconds (docs/live-updates.md).
#
# Usage: check-realtime-origin.sh <stage> <website URL>, with the NEON_REALTIME_ORIGINS and
# NEON_REALTIME_BRANCH that realtime-env.sh exports. deploy.sh runs it after each deploy.
#
# Only warns: it changes nothing in Neon. Says nothing when the address is allowed, or when
# Realtime was not looked up (realtime-env.sh has said why).
set -euo pipefail

stage="${1:?usage: check-realtime-origin.sh <stage> <website URL>}"
url="${2:?usage: check-realtime-origin.sh <stage> <website URL>}"

# origin_allowed <origin> <allowed origins, separated by spaces>
# An empty list and "*" both allow every origin. Origins hold no spaces, so matching one with a
# space on each side compares whole origins.
origin_allowed() {
  [[ -z "$2" || " $2 " == *" * "* || " $2 " == *" $1 "* ]]
}

# Browsers send only the scheme, host and port.
[[ "$url" =~ ^https?://[^/?#]+ ]] || {
  echo "::warning::Cannot check Neon Realtime's allowed origins on $stage: $url is not a web address" >&2
  exit 0
}
origin="${BASH_REMATCH[0]}"

origin_allowed "$origin" "${NEON_REALTIME_ORIGINS:-}" && exit 0

message="Live updates will poll on $stage: Neon Realtime refuses browsers on $origin. Add exactly $origin to the allowed origins in the Neon console: project ${NEON_REALTIME_BRANCH:-of this stage}, Postgres database > Realtime. No new deploy is needed."
echo "::warning::$message" >&2
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '⚠️ %s\n' "$message" >>"$GITHUB_STEP_SUMMARY"
fi
