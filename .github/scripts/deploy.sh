#!/usr/bin/env bash
# Deploy a stage with Alchemy and wait until its website answers.
# Usage: deploy.sh <stage>. Prints the URL; in GitHub Actions it is also
# written to the step output `url`.
set -euo pipefail

stage="${1:?usage: deploy.sh <stage>}"
log="$(mktemp)"

# Assigned first: `eval "$(...)"` would hide a failure.
realtime="$("$(dirname "$0")/realtime-env.sh" "$stage")"
eval "$realtime"

# ALCHEMY_STAGE as well as --stage: infra/names.ts reads it to name the backend worker.
ALCHEMY_STAGE="$stage" pnpm exec alchemy deploy --no-input --yes --stage "$stage" 2>&1 | tee "$log"

url="$(grep -oE "websiteUrl: 'https://[^']+" "$log" | tail -1 | sed "s/websiteUrl: '//")"
if [[ -z "$url" ]]; then
  echo "The deploy did not report a website URL." >&2
  exit 1
fi

# A new hostname (workers.dev or custom domain) can take a few minutes to resolve and get its certificate.
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "$url/"; then
    echo "Deployed $stage: $url"
    if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
      echo "url=$url" >>"$GITHUB_OUTPUT"
    fi
    exit 0
  fi
  sleep 5
done

echo "$url did not answer within 5 minutes." >&2
exit 1
